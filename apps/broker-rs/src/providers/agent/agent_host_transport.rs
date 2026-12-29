//! Access to the local VS Code Agent Host protocol.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::net::UnixStream;
use tokio::time::timeout;
use tokio_tungstenite::WebSocketStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::protocol::{Message, WebSocketConfig};
use uuid::Uuid;

use super::AgentError;

const AHP_ROOT: &str = "ahp-root://";
const SUPPORTED_PROTOCOL: &str = "1.2.0";
const IO_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_MESSAGE_BYTES: usize = 32 * 1024 * 1024;
const MAX_REGISTRY_ENTRY_BYTES: u64 = 16 * 1024;
const MAX_SESSION_PAGES: usize = 100;
const MAX_SESSIONS: usize = 10_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegistryEntry {
    schema_version: u32,
    #[serde(rename = "type")]
    kind: String,
    pid: u32,
    instance_id: String,
    connection_token: String,
    endpoint: RegistryEndpoint,
}

#[derive(Deserialize)]
struct RegistryEndpoint {
    #[serde(rename = "type")]
    kind: String,
    path: Option<PathBuf>,
}

pub(super) struct LocalHost {
    pub id: String,
    socket_path: PathBuf,
    token: String,
}

pub(super) struct AhpConnection {
    socket: WebSocketStream<UnixStream>,
    request_id: u64,
    client_id: String,
    client_seq: u64,
}

fn unavailable(message: &'static str) -> AgentError {
    AgentError::Unavailable(message.to_string())
}

#[cfg(unix)]
fn owner_only(meta: &std::fs::Metadata, uid: u32, directory: bool) -> bool {
    use std::os::unix::fs::MetadataExt;
    meta.uid() == uid
        && meta.mode() & 0o077 == 0
        && if directory {
            meta.file_type().is_dir()
        } else {
            meta.file_type().is_file()
        }
}

/// Read the documented per-instance registry without returning or logging its credentials.
pub(super) fn discover_hosts(user_data_dir: &Path) -> Result<Vec<LocalHost>, AgentError> {
    use std::io::Read;
    use std::os::unix::fs::{FileTypeExt, MetadataExt};

    let uid = rustix::process::geteuid().as_raw();
    let registry = user_data_dir.join("agent-host/local-endpoint/entries");
    let registry_metadata = std::fs::symlink_metadata(&registry)
        .map_err(|_| unavailable("VS Code Agent Host registry unavailable"))?;
    if !owner_only(&registry_metadata, uid, true) {
        return Err(unavailable("VS Code Agent Host registry is not private"));
    }

    let mut hosts = Vec::new();
    let entries = std::fs::read_dir(registry)
        .map_err(|_| unavailable("cannot read VS Code Agent Host registry"))?;
    for item in entries {
        let item = item.map_err(|_| unavailable("cannot read VS Code Agent Host registry"))?;
        let path = item.path();
        if path.extension().and_then(|v| v.to_str()) != Some("json") {
            continue;
        }
        let Ok(fd) = rustix::fs::open(
            &path,
            rustix::fs::OFlags::RDONLY
                | rustix::fs::OFlags::NOFOLLOW
                | rustix::fs::OFlags::CLOEXEC
                | rustix::fs::OFlags::NONBLOCK,
            rustix::fs::Mode::empty(),
        ) else {
            continue;
        };
        let mut file = std::fs::File::from(fd);
        let Ok(metadata) = file.metadata() else {
            continue;
        };
        if !owner_only(&metadata, uid, false) || metadata.len() > MAX_REGISTRY_ENTRY_BYTES {
            continue;
        }
        let mut content = Vec::new();
        if file
            .by_ref()
            .take(MAX_REGISTRY_ENTRY_BYTES + 1)
            .read_to_end(&mut content)
            .is_err()
            || content.len() > MAX_REGISTRY_ENTRY_BYTES as usize
        {
            continue;
        }
        let Ok(entry) = serde_json::from_slice::<RegistryEntry>(&content) else {
            continue;
        };
        if entry.schema_version != 2
            || !matches!(entry.kind.as_str(), "editor" | "standalone")
            || entry.endpoint.kind != "socket"
            || entry.pid == 0
            || entry.instance_id.is_empty()
            || entry.connection_token.is_empty()
            || !entry
                .connection_token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            continue;
        }
        let identity = format!("{}\0{}\0{}", entry.kind, entry.pid, entry.instance_id);
        let id = format!("{:x}", Sha256::digest(identity.as_bytes()));
        if path.file_stem().and_then(|v| v.to_str()) != Some(id.as_str()) {
            continue;
        }
        let Some(socket_path) = entry.endpoint.path else {
            continue;
        };
        let Ok(socket_meta) = std::fs::symlink_metadata(&socket_path) else {
            continue;
        };
        if !socket_path.is_absolute()
            || !socket_meta.file_type().is_socket()
            || socket_meta.uid() != uid
        {
            continue;
        }
        hosts.push(LocalHost {
            id,
            socket_path,
            token: entry.connection_token,
        });
    }
    if hosts.is_empty() {
        return Err(unavailable("no local VS Code Agent Host endpoint found"));
    }
    Ok(hosts)
}

impl AhpConnection {
    pub(super) async fn connect(host: &LocalHost) -> Result<Self, AgentError> {
        let stream = timeout(IO_TIMEOUT, UnixStream::connect(&host.socket_path))
            .await
            .map_err(|_| unavailable("Agent Host connection timed out"))?
            .map_err(|_| unavailable("Agent Host endpoint unavailable"))?;
        let uri = format!("ws://localhost/?tkn={}", host.token);
        let request = uri
            .into_client_request()
            .map_err(|_| unavailable("invalid Agent Host connection request"))?;
        let mut config = WebSocketConfig::default();
        config.max_message_size = Some(MAX_MESSAGE_BYTES);
        config.max_frame_size = Some(MAX_MESSAGE_BYTES);
        let (socket, _) = timeout(
            IO_TIMEOUT,
            tokio_tungstenite::client_async_with_config(request, stream, Some(config)),
        )
        .await
        .map_err(|_| unavailable("Agent Host handshake timed out"))?
        .map_err(|_| unavailable("Agent Host handshake failed"))?;

        let mut connection = Self {
            socket,
            request_id: 0,
            client_id: Uuid::new_v4().to_string(),
            client_seq: 0,
        };
        let client_id = connection.client_id.clone();
        let result = connection
            .request(
                "initialize",
                json!({
                    "channel": AHP_ROOT,
                    "protocolVersions": [SUPPORTED_PROTOCOL],
                    "clientId": client_id,
                    "clientInfo": {"name": "aipa", "version": "0.1.0"}
                }),
            )
            .await?;
        if result.get("protocolVersion").and_then(Value::as_str) != Some(SUPPORTED_PROTOCOL) {
            return Err(unavailable("unsupported Agent Host protocol version"));
        }

        Ok(connection)
    }

    async fn request(&mut self, method: &'static str, params: Value) -> Result<Value, AgentError> {
        self.request_id += 1;
        let id = self.request_id;
        let request = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params});
        timeout(
            IO_TIMEOUT,
            self.socket.send(Message::Text(request.to_string().into())),
        )
        .await
        .map_err(|_| unavailable("Agent Host request timed out"))?
        .map_err(|_| unavailable("Agent Host request failed"))?;

        timeout(IO_TIMEOUT, async {
            while let Some(message) = self.socket.next().await {
                let message = message.map_err(|_| unavailable("Agent Host connection failed"))?;
                let Message::Text(text) = message else {
                    if matches!(message, Message::Close(_)) {
                        return Err(unavailable("Agent Host connection closed"));
                    }
                    continue;
                };
                let value: Value = serde_json::from_str(&text)
                    .map_err(|_| unavailable("invalid Agent Host response"))?;
                if value.get("id").and_then(Value::as_u64) != Some(id) {
                    continue;
                }
                if value.get("error").is_some() {
                    return Err(unavailable("Agent Host rejected the request"));
                }
                return value
                    .get("result")
                    .cloned()
                    .ok_or_else(|| unavailable("invalid Agent Host response"));
            }
            Err(unavailable("Agent Host connection closed"))
        })
        .await
        .map_err(|_| unavailable("Agent Host request timed out"))?
    }

    pub(super) async fn list_sessions(&mut self) -> Result<Vec<Value>, AgentError> {
        let mut sessions = Vec::new();
        let mut cursor: Option<String> = None;
        let mut seen_cursors = HashSet::new();
        for _ in 0..MAX_SESSION_PAGES {
            let mut params = json!({"channel": AHP_ROOT, "limit": 100});
            if let Some(value) = cursor.take() {
                params["cursor"] = Value::String(value);
            }
            let result = self.request("listSessions", params).await?;
            let items = result
                .get("items")
                .and_then(Value::as_array)
                .ok_or_else(|| unavailable("invalid Agent Host session list"))?;
            if sessions.len().saturating_add(items.len()) > MAX_SESSIONS {
                return Err(unavailable("Agent Host session list exceeds size limit"));
            }
            sessions.extend(items.iter().cloned());
            match result.get("nextCursor").and_then(Value::as_str) {
                Some(next) if !next.is_empty() => {
                    if !seen_cursors.insert(next.to_string()) {
                        return Err(unavailable("Agent Host returned a repeated cursor"));
                    }
                    cursor = Some(next.to_string());
                }
                _ => return Ok(sessions),
            }
        }
        Err(unavailable("Agent Host session list exceeds page limit"))
    }

    pub(super) async fn subscribe(&mut self, channel: &str) -> Result<Value, AgentError> {
        let result = self
            .request("subscribe", json!({"channel": channel}))
            .await?;
        let snapshot = result
            .get("snapshot")
            .filter(|value| value.get("resource").and_then(Value::as_str) == Some(channel))
            .and_then(|value| value.get("state"))
            .cloned()
            .ok_or_else(|| unavailable("invalid Agent Host subscription"))?;
        Ok(snapshot)
    }

    /// Dispatch a client action on a subscribed channel and wait until the host
    /// echoes it back, so an unconfirmed or rejected action is never reported as sent.
    pub(super) async fn dispatch(
        &mut self,
        channel: &str,
        action: Value,
    ) -> Result<(), AgentError> {
        self.client_seq += 1;
        let seq = self.client_seq;
        let notification = json!({
            "jsonrpc": "2.0",
            "method": "dispatchAction",
            "params": {"channel": channel, "clientSeq": seq, "action": action}
        });
        let unconfirmed =
            || unavailable("Agent Host did not confirm; check the chat before sending again");
        timeout(IO_TIMEOUT, async {
            self.socket
                .send(Message::Text(notification.to_string().into()))
                .await
                .map_err(|_| unconfirmed())?;
            while let Some(message) = self.socket.next().await {
                let Message::Text(text) = message.map_err(|_| unconfirmed())? else {
                    continue;
                };
                let value: Value = serde_json::from_str(&text).map_err(|_| unconfirmed())?;
                if value.get("method").and_then(Value::as_str) != Some("action")
                    || value.pointer("/params/channel").and_then(Value::as_str) != Some(channel)
                    || value
                        .pointer("/params/origin/clientId")
                        .and_then(Value::as_str)
                        != Some(self.client_id.as_str())
                    || value
                        .pointer("/params/origin/clientSeq")
                        .and_then(Value::as_u64)
                        != Some(seq)
                {
                    continue;
                }
                if value
                    .pointer("/params/rejectionReason")
                    .is_some_and(|reason| !reason.is_null())
                {
                    return Err(AgentError::ProviderFailure(
                        "Agent Host rejected the action".to_string(),
                    ));
                }
                return Ok(());
            }
            Err(unconfirmed())
        })
        .await
        .map_err(|_| unconfirmed())?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::UnixListener;

    #[tokio::test]
    async fn dispatch_requires_the_host_to_accept_our_own_action() {
        let directory = tempfile::tempdir().unwrap();
        let socket_path = directory.path().join("host.sock");
        let listener = UnixListener::bind(&socket_path).unwrap();
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut socket = tokio_tungstenite::accept_async(stream).await.unwrap();
            let mut client_id = Value::Null;
            for reason in [None, None, Some("denied")] {
                let Message::Text(request) = socket.next().await.unwrap().unwrap() else {
                    panic!("expected request");
                };
                let request: Value = serde_json::from_str(&request).unwrap();
                let mut replies = Vec::new();
                if request["method"] == "initialize" {
                    client_id = request["params"]["clientId"].clone();
                    replies.push(json!({"jsonrpc": "2.0", "id": request["id"],
                        "result": {"protocolVersion": SUPPORTED_PROTOCOL}}));
                } else {
                    assert_eq!(request["method"], "dispatchAction");
                    assert!(request.get("id").is_none());
                    let params = &request["params"];
                    let echo = |client: &Value, reason: Option<&str>| {
                        json!({"jsonrpc": "2.0", "method": "action", "params": {
                            "channel": params["channel"],
                            "action": params["action"],
                            "origin": {"clientId": client, "clientSeq": params["clientSeq"]},
                            "rejectionReason": reason,
                        }})
                    };
                    // Another client's echo must not confirm our action.
                    replies.push(echo(&json!("someone-else"), Some("unrelated")));
                    replies.push(echo(&client_id, reason));
                }
                for reply in replies {
                    socket
                        .send(Message::Text(reply.to_string().into()))
                        .await
                        .unwrap();
                }
            }
        });
        let host = LocalHost {
            id: "host".to_string(),
            socket_path,
            token: "test-secret".to_string(),
        };
        let mut connection = AhpConnection::connect(&host).await.unwrap();
        let action = json!({"type": "chat/turnStarted"});
        connection
            .dispatch("ahp-chat:/one", action.clone())
            .await
            .unwrap();
        assert!(connection.dispatch("ahp-chat:/one", action).await.is_err());
        server.await.unwrap();
    }

    #[tokio::test]
    async fn repeated_cursor_fails_without_exposing_credentials() {
        let directory = tempfile::tempdir().unwrap();
        let socket_path = directory.path().join("host.sock");
        let listener = UnixListener::bind(&socket_path).unwrap();
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut socket = tokio_tungstenite::accept_hdr_async(
                stream,
                |request: &tokio_tungstenite::tungstenite::handshake::server::Request,
                 response: tokio_tungstenite::tungstenite::handshake::server::Response| {
                    assert_eq!(request.uri().query(), Some("tkn=test-secret"));
                    Ok(response)
                },
            )
            .await
            .unwrap();
            for index in 0..3 {
                let Message::Text(request) = socket.next().await.unwrap().unwrap() else {
                    panic!("expected request");
                };
                let request: Value = serde_json::from_str(&request).unwrap();
                let result = if index == 0 {
                    json!({"protocolVersion": SUPPORTED_PROTOCOL})
                } else {
                    json!({"items": [], "nextCursor": "repeated"})
                };
                socket
                    .send(Message::Text(
                        json!({"jsonrpc": "2.0", "id": request["id"], "result": result})
                            .to_string()
                            .into(),
                    ))
                    .await
                    .unwrap();
            }
        });
        let host = LocalHost {
            id: "host".to_string(),
            socket_path,
            token: "test-secret".to_string(),
        };
        let mut connection = AhpConnection::connect(&host).await.unwrap();
        let error = connection.list_sessions().await.unwrap_err().to_string();
        assert!(error.contains("repeated cursor"));
        assert!(!error.contains(&host.token));
        server.await.unwrap();
    }
}
