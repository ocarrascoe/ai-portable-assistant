use std::env;
use std::path::{Path, PathBuf};
use std::process::Output;
use std::sync::Arc;
use std::time::Duration;

use axum::extract::{DefaultBodyLimit, Multipart, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use serde::Serialize;
use tempfile::TempDir;
use tokio::fs;
use tokio::process::Command;
use tokio::time::timeout;

use crate::AppState;
use crate::routes::agents::{extract_device_id, record_audit};

const MAX_AUDIO_UPLOAD_BYTES: usize = 25 * 1024 * 1024;
const WHISPER_SETUP_HINT: &str = "Install whisper-cpp (brew install whisper-cpp) and set whisper_model to a local GGML model file (for example ggml-base.bin).";
const FFMPEG_SETUP_HINT: &str =
    "Install ffmpeg (brew install ffmpeg) so uploaded audio can be converted to 16kHz mono WAV.";

#[derive(Debug, Serialize)]
struct TranscribeResponse {
    text: String,
    language: String,
    engine: &'static str,
    offline: bool,
}

#[derive(Debug)]
struct UploadedAudio {
    bytes: Vec<u8>,
    extension: String,
    language: String,
    requested_engine: Option<String>,
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route(
        "/v1/audio/transcribe",
        post(transcribe_handler).layer(DefaultBodyLimit::max(MAX_AUDIO_UPLOAD_BYTES)),
    )
}

async fn transcribe_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    multipart: Multipart,
) -> Response {
    let device_id = extract_device_id(&headers);

    let upload = match read_multipart_audio(multipart).await {
        Ok(upload) => upload,
        Err(resp) => return resp,
    };

    if let Some(engine) = upload.requested_engine.as_deref()
        && !is_local_whisper_engine(engine)
    {
        if state.config.profile.is_enterprise_safe() {
            record_audit(&state, &device_id, "audio_transcribe", "blocked_cloud");
            return error_response(
                StatusCode::FORBIDDEN,
                "cloud_transcription_blocked",
                "external cloud transcription APIs are blocked under enterprise_safe; only local whisper-cli is permitted",
                None,
            );
        }
        return error_response(
            StatusCode::BAD_REQUEST,
            "unsupported_engine",
            "only local whisper-cli transcription is supported",
            None,
        );
    }

    let Some(whisper_bin) = resolve_executable(&state.config.whisper_bin) else {
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "whisper_unavailable",
            &format!(
                "whisper-cli binary not found at '{}'",
                state.config.whisper_bin.display()
            ),
            Some(WHISPER_SETUP_HINT),
        );
    };

    if !state.config.whisper_model.is_file() {
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "whisper_unavailable",
            &format!(
                "whisper model file not found at '{}'",
                state.config.whisper_model.display()
            ),
            Some(WHISPER_SETUP_HINT),
        );
    }

    let Some(ffmpeg_bin) = resolve_executable(&state.config.ffmpeg_bin) else {
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "ffmpeg_unavailable",
            &format!(
                "ffmpeg binary not found at '{}'",
                state.config.ffmpeg_bin.display()
            ),
            Some(FFMPEG_SETUP_HINT),
        );
    };

    let temp_dir = match TempDir::new() {
        Ok(dir) => dir,
        Err(err) => {
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "tempdir_error",
                &format!("failed to create temp audio directory: {err}"),
                None,
            );
        }
    };

    let input_path = temp_dir.path().join(format!("upload.{}", upload.extension));
    let wav_path = temp_dir.path().join("audio_16k.wav");

    if let Err(err) = fs::write(&input_path, &upload.bytes).await {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "audio_write_failed",
            &format!("failed to write uploaded audio: {err}"),
            None,
        );
    }

    let ffmpeg_timeout = Duration::from_millis(state.config.audio_ffmpeg_timeout_ms.max(1));
    if let Err(resp) = run_ffmpeg(&ffmpeg_bin, &input_path, &wav_path, ffmpeg_timeout).await {
        record_audit(&state, &device_id, "audio_transcribe", "conversion_error");
        return resp;
    }

    let whisper_timeout = Duration::from_millis(state.config.audio_whisper_timeout_ms.max(1));
    match run_whisper(
        &whisper_bin,
        &state.config.whisper_model,
        &wav_path,
        &upload.language,
        whisper_timeout,
    )
    .await
    {
        Ok(text) => {
            record_audit(&state, &device_id, "audio_transcribe", "ok");
            Json(TranscribeResponse {
                text,
                language: upload.language,
                engine: "whisper-cli",
                offline: true,
            })
            .into_response()
        }
        Err(resp) => {
            record_audit(&state, &device_id, "audio_transcribe", "error");
            resp
        }
    }
}

async fn read_multipart_audio(mut multipart: Multipart) -> Result<UploadedAudio, Response> {
    let mut file_bytes: Option<Vec<u8>> = None;
    let mut extension = "audio".to_string();
    let mut language = "auto".to_string();
    let mut requested_engine: Option<String> = None;

    while let Some(field) = multipart.next_field().await.map_err(|err| {
        error_response(
            StatusCode::BAD_REQUEST,
            "invalid_multipart",
            &format!("failed to read multipart upload: {err}"),
            None,
        )
    })? {
        let name = field.name().unwrap_or_default().to_string();
        match name.as_str() {
            "file" => {
                if let Some(ext) = field
                    .file_name()
                    .and_then(|fname| Path::new(fname).extension())
                    .and_then(|e| e.to_str())
                {
                    let sanitized = sanitize_token(ext, 8);
                    if !sanitized.is_empty() {
                        extension = sanitized;
                    }
                }
                let data = field.bytes().await.map_err(|err| {
                    error_response(
                        StatusCode::BAD_REQUEST,
                        "invalid_audio_file",
                        &format!("failed to read uploaded file bytes: {err}"),
                        None,
                    )
                })?;
                file_bytes = Some(data.to_vec());
            }
            "language" => {
                let raw = field.text().await.unwrap_or_default();
                let trimmed = raw.trim();
                if !trimmed.is_empty() {
                    let clean = sanitize_language(trimmed);
                    if clean.is_empty() {
                        return Err(error_response(
                            StatusCode::BAD_REQUEST,
                            "invalid_language",
                            "language must be an alphanumeric ISO code or 'auto'",
                            None,
                        ));
                    }
                    language = clean;
                }
            }
            "engine" | "provider" => {
                let raw = field.text().await.unwrap_or_default();
                let trimmed = raw.trim();
                if !trimmed.is_empty() {
                    requested_engine = Some(trimmed.to_string());
                }
            }
            _ => {}
        }
    }

    let Some(bytes) = file_bytes.filter(|b| !b.is_empty()) else {
        return Err(error_response(
            StatusCode::BAD_REQUEST,
            "missing_audio_file",
            "multipart field 'file' is required and cannot be empty",
            None,
        ));
    };

    Ok(UploadedAudio {
        bytes,
        extension,
        language,
        requested_engine,
    })
}

async fn run_command_with_timeout(
    mut cmd: Command,
    timeout_duration: Duration,
    unavailable_code: &str,
    setup_hint: Option<&str>,
    timeout_code: &str,
    label: &str,
) -> Result<Output, Response> {
    cmd.kill_on_drop(true);
    match timeout(timeout_duration, cmd.output()).await {
        Ok(Ok(output)) => Ok(output),
        Ok(Err(err)) => Err(error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            unavailable_code,
            &format!("failed to invoke {label}: {err}"),
            setup_hint,
        )),
        Err(_) => Err(error_response(
            StatusCode::GATEWAY_TIMEOUT,
            timeout_code,
            &format!("{label} timed out after {}ms", timeout_duration.as_millis()),
            None,
        )),
    }
}

async fn run_ffmpeg(
    ffmpeg_bin: &Path,
    input: &Path,
    output: &Path,
    timeout_duration: Duration,
) -> Result<(), Response> {
    let mut cmd = Command::new(ffmpeg_bin);
    cmd.arg("-y")
        .arg("-i")
        .arg(input)
        .arg("-ar")
        .arg("16000")
        .arg("-ac")
        .arg("1")
        .arg("-c:a")
        .arg("pcm_s16le")
        .arg(output);

    let output_res = run_command_with_timeout(
        cmd,
        timeout_duration,
        "ffmpeg_unavailable",
        Some(FFMPEG_SETUP_HINT),
        "audio_conversion_timeout",
        "ffmpeg",
    )
    .await?;

    if !output_res.status.success() {
        let stderr = String::from_utf8_lossy(&output_res.stderr);
        return Err(error_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            "audio_conversion_failed",
            &format!("ffmpeg conversion failed: {}", stderr.trim()),
            None,
        ));
    }
    Ok(())
}

async fn run_whisper(
    whisper_bin: &Path,
    model_path: &Path,
    wav_path: &Path,
    language: &str,
    timeout_duration: Duration,
) -> Result<String, Response> {
    let mut cmd = Command::new(whisper_bin);
    cmd.arg("-m")
        .arg(model_path)
        .arg("-f")
        .arg(wav_path)
        .arg("-np")
        .arg("-nt")
        .arg("-l")
        .arg(language);

    let output_res = run_command_with_timeout(
        cmd,
        timeout_duration,
        "whisper_unavailable",
        Some(WHISPER_SETUP_HINT),
        "transcription_timeout",
        "whisper-cli",
    )
    .await?;

    if !output_res.status.success() {
        let stderr = String::from_utf8_lossy(&output_res.stderr);
        return Err(error_response(
            StatusCode::BAD_GATEWAY,
            "transcription_failed",
            &format!(
                "whisper-cli exited with {}: {}",
                output_res.status,
                stderr.trim()
            ),
            None,
        ));
    }

    Ok(String::from_utf8_lossy(&output_res.stdout)
        .trim()
        .to_string())
}

fn resolve_executable(bin: &Path) -> Option<PathBuf> {
    if bin.as_os_str().is_empty() {
        return None;
    }
    if bin.components().count() > 1 || bin.is_absolute() {
        return bin.is_file().then(|| bin.to_path_buf());
    }
    let path_var = env::var_os("PATH")?;
    for dir in env::split_paths(&path_var) {
        let candidate = dir.join(bin);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn is_local_whisper_engine(raw: &str) -> bool {
    matches!(
        raw.trim().to_ascii_lowercase().as_str(),
        "whisper" | "whisper-cli" | "local"
    )
}

fn sanitize_token(raw: &str, max_len: usize) -> String {
    raw.chars()
        .filter(char::is_ascii_alphanumeric)
        .take(max_len)
        .collect::<String>()
        .to_ascii_lowercase()
}

fn sanitize_language(raw: &str) -> String {
    if raw.is_empty()
        || raw.len() > 16
        || !raw.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        || !raw.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return String::new();
    }
    raw.to_ascii_lowercase()
}

fn error_response(
    status: StatusCode,
    code: &str,
    message: &str,
    setup_hint: Option<&str>,
) -> Response {
    let mut body = serde_json::json!({
        "error": code,
        "message": message,
    });
    if let Some(hint) = setup_hint {
        body["setup_hint"] = serde_json::json!(hint);
    }
    (status, Json(body)).into_response()
}
