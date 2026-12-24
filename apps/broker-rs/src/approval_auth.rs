use std::collections::HashMap;
use std::fmt::Write as _;
use std::fs::{self, OpenOptions};
use std::io::Write as _;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use chrono::{DateTime, Duration, Utc};
use ring::rand::{SecureRandom as _, SystemRandom};
use ring::signature::{ED25519, UnparsedPublicKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use thiserror::Error;
use tokio::sync::RwLock;

use crate::providers::agent::{AgentSession, PendingInteraction};
use crate::security::verify_token_digest;

pub const CHALLENGE_TTL_SECONDS: i64 = 300;
const ED25519_PUBLIC_KEY_LEN: usize = 32;
const ED25519_SIGNATURE_LEN: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApprovalProof {
    pub device_id: String,
    pub nonce: String,
    pub signature: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApprovedDeviceRecord {
    pub device_id: String,
    pub public_key: String,
    pub registered_at: String,
}

#[derive(Debug, Clone)]
pub struct ApprovalChallenge {
    pub session_id: String,
    pub interaction_id: String,
    pub action_sha256: String,
    pub nonce: String,
    pub expires_at: DateTime<Utc>,
    pub expires_at_rfc3339: String,
}

#[derive(Debug, Error)]
pub enum ApprovalAuthError {
    #[error("cryptographic approval_proof is required to approve this interaction")]
    ProofRequired,
    #[error("device '{0}' is not registered with a public approval key")]
    UnknownDevice(String),
    #[error("no active approval challenge found for interaction '{0}'")]
    ChallengeNotFound(String),
    #[error("approval challenge expired; refresh the interaction and sign again")]
    ChallengeExpired,
    #[error("approval nonce mismatch")]
    NonceMismatch,
    #[error("invalid public key encoding: {0}")]
    InvalidPublicKey(String),
    #[error("device '{0}' already has a registered approval key; reset locally on host to replace")]
    DeviceAlreadyRegistered(String),
    #[error("device key enrollment is closed; generate a local one-time pairing code on the host")]
    EnrollmentClosed,
    #[error("invalid or expired one-time pairing code")]
    EnrollmentCodeInvalid,
    #[error("invalid signature encoding or verification failed")]
    InvalidSignature,
    #[error("failed to persist approved devices: {0}")]
    Io(#[from] std::io::Error),
}

impl IntoResponse for ApprovalAuthError {
    fn into_response(self) -> Response {
        let code = match self {
            Self::ProofRequired => "approval_proof_required",
            Self::ChallengeExpired => "approval_challenge_expired",
            Self::UnknownDevice(_) => "approval_device_unregistered",
            Self::DeviceAlreadyRegistered(_) => "approval_device_already_registered",
            Self::EnrollmentClosed => "pairing_enrollment_closed",
            Self::EnrollmentCodeInvalid => "pairing_code_invalid",
            _ => "approval_proof_invalid",
        };
        let status = match self {
            Self::InvalidPublicKey(_) => StatusCode::BAD_REQUEST,
            Self::DeviceAlreadyRegistered(_) => StatusCode::CONFLICT,
            _ => StatusCode::FORBIDDEN,
        };
        (
            status,
            Json(serde_json::json!({
                "error": code,
                "message": self.to_string(),
            })),
        )
            .into_response()
    }
}

/// Canonical SHA-256 hex digest binding the exact proposed interaction fields.
#[must_use]
pub fn compute_action_sha256(session_id: &str, interaction: &PendingInteraction) -> String {
    let payload = format!(
        "v1\n{}\n{}\n{}\n{}\n{}\n{}",
        session_id.trim(),
        interaction.id.trim(),
        interaction.kind.trim(),
        interaction.command.as_deref().unwrap_or(""),
        interaction.file_path.as_deref().unwrap_or(""),
        interaction.preview.as_deref().unwrap_or(""),
    );
    let digest = Sha256::digest(payload.as_bytes());
    hex_encode(&digest)
}

/// Canonical message signed by the client device's Ed25519 private key.
#[must_use]
pub fn canonical_approval_message(
    session_id: &str,
    interaction_id: &str,
    action_sha256: &str,
    nonce: &str,
    expires_at: &str,
) -> String {
    format!(
        "aipa-approve-v1\n{}\n{}\n{}\n{}\n{}",
        session_id.trim(),
        interaction_id.trim(),
        action_sha256.trim(),
        nonce.trim(),
        expires_at.trim(),
    )
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn generate_random_nonce() -> String {
    let rng = SystemRandom::new();
    let mut buf = [0u8; 32];
    if rng.fill(&mut buf).is_ok() {
        hex_encode(&buf)
    } else {
        format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        )
    }
}

fn decode_ed25519_public_key(b64: &str) -> Result<Vec<u8>, ApprovalAuthError> {
    let decoded = BASE64_STANDARD
        .decode(b64.trim())
        .map_err(|err| ApprovalAuthError::InvalidPublicKey(err.to_string()))?;
    if decoded.len() != ED25519_PUBLIC_KEY_LEN {
        return Err(ApprovalAuthError::InvalidPublicKey(format!(
            "expected {ED25519_PUBLIC_KEY_LEN}-byte Ed25519 public key, got {} bytes",
            decoded.len()
        )));
    }
    Ok(decoded)
}

#[derive(Debug, Clone)]
struct PairingWindow {
    code_hash: String,
    expires_at: Option<DateTime<Utc>>,
    consumed: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct ConsumedPairingState {
    consumed_hashes: Vec<String>,
}

pub struct ApprovalAuthority {
    devices_path: PathBuf,
    pairing_state_path: PathBuf,
    devices: RwLock<HashMap<String, ApprovedDeviceRecord>>,
    pairing_window: RwLock<Option<PairingWindow>>,
    challenges: RwLock<HashMap<(String, String), ApprovalChallenge>>,
}

impl ApprovalAuthority {
    #[must_use]
    pub fn new(state_dir: &Path) -> Self {
        Self::with_pairing_window(state_dir, None, None)
    }

    #[must_use]
    pub fn with_pairing_window(
        state_dir: &Path,
        pairing_code_hash: Option<&str>,
        pairing_code_expires_at: Option<&str>,
    ) -> Self {
        let devices_path = state_dir.join("approved_devices.json");
        let pairing_state_path = state_dir.join("pairing_state.json");
        let loaded = load_devices_from_disk(&devices_path);
        let consumed_state = load_consumed_pairing_state(&pairing_state_path);

        let window = pairing_code_hash
            .map(str::trim)
            .filter(|h| !h.is_empty())
            .map(|hash| {
                let normalized = hash.to_ascii_lowercase();
                let already_consumed = consumed_state
                    .consumed_hashes
                    .iter()
                    .any(|item| item.eq_ignore_ascii_case(&normalized));
                let expires_at = pairing_code_expires_at
                    .and_then(|raw| DateTime::parse_from_rfc3339(raw.trim()).ok())
                    .map(|dt| dt.with_timezone(&Utc));
                PairingWindow {
                    code_hash: normalized,
                    expires_at,
                    consumed: already_consumed,
                }
            });

        Self {
            devices_path,
            pairing_state_path,
            devices: RwLock::new(loaded),
            pairing_window: RwLock::new(window),
            challenges: RwLock::new(HashMap::new()),
        }
    }

    pub async fn register_device(
        &self,
        device_id: &str,
        public_key_b64: &str,
        pairing_code: Option<&str>,
        require_pairing_code: bool,
    ) -> Result<ApprovedDeviceRecord, ApprovalAuthError> {
        let clean_id = device_id.trim();
        let clean_pub = public_key_b64.trim();
        if clean_id.is_empty() || clean_id == "unknown-device" {
            return Err(ApprovalAuthError::InvalidPublicKey(
                "device_id must be a non-empty identifier".to_string(),
            ));
        }
        let _ = decode_ed25519_public_key(clean_pub)?;

        let mut guard = self.devices.write().await;
        if let Some(existing) = guard.get(clean_id) {
            if existing.public_key == clean_pub {
                return Ok(existing.clone());
            }
            return Err(ApprovalAuthError::DeviceAlreadyRegistered(
                clean_id.to_string(),
            ));
        }

        if require_pairing_code {
            let mut window_guard = self.pairing_window.write().await;
            let Some(window) = window_guard.as_mut() else {
                return Err(ApprovalAuthError::EnrollmentClosed);
            };
            if window.consumed {
                return Err(ApprovalAuthError::EnrollmentClosed);
            }
            if let Some(exp) = window.expires_at
                && Utc::now() > exp
            {
                window.consumed = true;
                return Err(ApprovalAuthError::EnrollmentCodeInvalid);
            }
            let Some(raw_code) = pairing_code.map(str::trim).filter(|c| !c.is_empty()) else {
                return Err(ApprovalAuthError::EnrollmentCodeInvalid);
            };
            if !verify_token_digest(raw_code, &window.code_hash) {
                return Err(ApprovalAuthError::EnrollmentCodeInvalid);
            }
            window.consumed = true;
            let _ = record_consumed_pairing_hash(&self.pairing_state_path, &window.code_hash);
        }

        let record = ApprovedDeviceRecord {
            device_id: clean_id.to_string(),
            public_key: clean_pub.to_string(),
            registered_at: Utc::now().to_rfc3339(),
        };
        guard.insert(clean_id.to_string(), record.clone());
        save_devices_to_disk(&self.devices_path, &guard)?;
        Ok(record)
    }

    pub async fn has_registered_devices(&self) -> bool {
        !self.devices.read().await.is_empty()
    }

    /// Issue or reuse an unexpired challenge for every pending interaction on `session`.
    pub async fn enrich_session_challenges(&self, session: &mut AgentSession) {
        if session.pending_interactions.is_empty() {
            return;
        }
        let now = Utc::now();
        let mut guard = self.challenges.write().await;
        guard.retain(|_, ch| ch.expires_at > now);

        for interaction in &mut session.pending_interactions {
            let action_sha256 = compute_action_sha256(&session.id, interaction);
            let key = (session.id.clone(), interaction.id.clone());

            let challenge = match guard.get(&key) {
                Some(existing)
                    if existing.expires_at > now && existing.action_sha256 == action_sha256 =>
                {
                    existing.clone()
                }
                _ => {
                    let expires_at = now + Duration::seconds(CHALLENGE_TTL_SECONDS);
                    let created = ApprovalChallenge {
                        session_id: session.id.clone(),
                        interaction_id: interaction.id.clone(),
                        action_sha256: action_sha256.clone(),
                        nonce: generate_random_nonce(),
                        expires_at,
                        expires_at_rfc3339: expires_at.to_rfc3339(),
                    };
                    guard.insert(key, created.clone());
                    created
                }
            };

            interaction.approval_nonce = Some(challenge.nonce);
            interaction.approval_expires_at = Some(challenge.expires_at_rfc3339);
            interaction.action_sha256 = Some(challenge.action_sha256);
        }
    }

    /// Verify an Ed25519 approval proof and atomically consume the single-use challenge.
    pub async fn verify_and_consume(
        &self,
        session_id: &str,
        interaction_id: &str,
        proof: &ApprovalProof,
    ) -> Result<String, ApprovalAuthError> {
        let device_id = proof.device_id.trim();
        let pubkey_b64 = {
            let devices = self.devices.read().await;
            devices
                .get(device_id)
                .map(|rec| rec.public_key.clone())
                .ok_or_else(|| ApprovalAuthError::UnknownDevice(device_id.to_string()))?
        };
        let pubkey_bytes = decode_ed25519_public_key(&pubkey_b64)?;

        let sig_bytes = BASE64_STANDARD
            .decode(proof.signature.trim())
            .map_err(|_| ApprovalAuthError::InvalidSignature)?;
        if sig_bytes.len() != ED25519_SIGNATURE_LEN {
            return Err(ApprovalAuthError::InvalidSignature);
        }

        let key = (session_id.to_string(), interaction_id.to_string());
        let mut challenges = self.challenges.write().await;
        let challenge = challenges
            .get(&key)
            .cloned()
            .ok_or_else(|| ApprovalAuthError::ChallengeNotFound(interaction_id.to_string()))?;

        if Utc::now() > challenge.expires_at {
            challenges.remove(&key);
            return Err(ApprovalAuthError::ChallengeExpired);
        }

        let nonce_ok = bool::from(
            proof
                .nonce
                .trim()
                .as_bytes()
                .ct_eq(challenge.nonce.as_bytes()),
        );
        if !nonce_ok {
            return Err(ApprovalAuthError::NonceMismatch);
        }

        let message = canonical_approval_message(
            &challenge.session_id,
            &challenge.interaction_id,
            &challenge.action_sha256,
            &challenge.nonce,
            &challenge.expires_at_rfc3339,
        );

        let verifier = UnparsedPublicKey::new(&ED25519, &pubkey_bytes);
        verifier
            .verify(message.as_bytes(), &sig_bytes)
            .map_err(|_| ApprovalAuthError::InvalidSignature)?;

        // Consume single-use challenge only after signature verification succeeds.
        challenges.remove(&key);
        Ok(device_id.to_string())
    }
}

/// Remove a registered device's Ed25519 approval key from `approved_devices.json`.
///
/// Returns `Ok(true)` if the device existed and was removed, `Ok(false)` if not found.
pub fn revoke_device_on_disk(state_dir: &Path, device_id: &str) -> Result<bool, ApprovalAuthError> {
    let clean_id = device_id.trim();
    if clean_id.is_empty() {
        return Err(ApprovalAuthError::InvalidPublicKey(
            "device_id cannot be empty".to_string(),
        ));
    }
    let devices_path = state_dir.join("approved_devices.json");
    let mut devices = load_devices_from_disk(&devices_path);
    let removed = devices.remove(clean_id).is_some();
    if removed {
        save_devices_to_disk(&devices_path, &devices)?;
    }
    Ok(removed)
}

pub fn lock_broker_state(state_dir: &Path) -> Result<std::fs::File, std::io::Error> {
    fs::create_dir_all(state_dir)?;
    let path = state_dir.join("broker.lock");
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)?;
    #[cfg(unix)]
    file.set_permissions(fs::Permissions::from_mode(0o600))?;
    file.try_lock().map_err(std::io::Error::other)?;
    Ok(file)
}

fn load_consumed_pairing_state(path: &Path) -> ConsumedPairingState {
    let Ok(raw) = fs::read_to_string(path) else {
        return ConsumedPairingState::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn record_consumed_pairing_hash(path: &Path, hash: &str) -> Result<(), std::io::Error> {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)?;
        #[cfg(unix)]
        let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
    }
    let mut state = load_consumed_pairing_state(path);
    if !state
        .consumed_hashes
        .iter()
        .any(|item| item.eq_ignore_ascii_case(hash))
    {
        state.consumed_hashes.push(hash.to_string());
    }
    let body = serde_json::to_string_pretty(&state).map_err(std::io::Error::other)?;
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(path)?;
    file.write_all(body.as_bytes())?;
    #[cfg(unix)]
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    Ok(())
}

fn load_devices_from_disk(path: &Path) -> HashMap<String, ApprovedDeviceRecord> {
    let Ok(raw) = fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_devices_to_disk(
    path: &Path,
    devices: &HashMap<String, ApprovedDeviceRecord>,
) -> Result<(), std::io::Error> {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)?;
        #[cfg(unix)]
        let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
    }
    let body = serde_json::to_string_pretty(devices).map_err(std::io::Error::other)?;
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(path)?;
    file.write_all(body.as_bytes())?;
    #[cfg(unix)]
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair as _};
    use tempfile::TempDir;

    #[test]
    fn broker_state_lock_prevents_concurrent_access() {
        let dir = TempDir::new().expect("tempdir");
        let lock = lock_broker_state(dir.path()).expect("first lock");
        assert!(lock_broker_state(dir.path()).is_err());
        drop(lock);
        assert!(lock_broker_state(dir.path()).is_ok());
    }

    #[tokio::test]
    async fn revoke_device_removes_persisted_key() {
        let dir = TempDir::new().expect("tempdir");
        let auth = ApprovalAuthority::new(dir.path());
        let rng = SystemRandom::new();
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).expect("keygen");
        let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).expect("parse");
        let pub_b64 = BASE64_STANDARD.encode(kp.public_key().as_ref());

        auth.register_device("work-iphone", &pub_b64, None, false)
            .await
            .expect("register");
        assert!(revoke_device_on_disk(dir.path(), "work-iphone").expect("revoke existing"));
        assert!(!revoke_device_on_disk(dir.path(), "work-iphone").expect("revoke missing"));
    }
}
