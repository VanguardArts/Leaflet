// Leaflet — local connection for the browser extension.
//
// A small HTTP server on 127.0.0.1 only. The library itself lives in the web
// UI, so authorised calls are forwarded there as `bridge-call` events and
// answered through the `bridge_reply` command.
//
// Who can talk to it:
//   * The Host header must be the loopback address (stops DNS rebinding).
//   * An Origin header, when present, must belong to a browser extension, so
//     ordinary web pages are refused.
//   * Everything except /status and /pair needs a token, which is handed out
//     only after the user approves the browser inside Leaflet.

use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

/// The extension tries the same ports, in the same order.
pub const PORTS: [u16; 3] = [47615, 47616, 47617];
const MAX_REQUEST: usize = 24 * 1024 * 1024;
const CALL_TIMEOUT: Duration = Duration::from_secs(30);
const PAIR_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Clone, Serialize, Deserialize)]
struct Connection {
    id: String,
    name: String,
    token: String,
    created: u64,
}

#[derive(Default)]
pub struct Bridge {
    connections: Mutex<Vec<Connection>>,
    waiting: Mutex<HashMap<u64, oneshot::Sender<Value>>>,
    next: AtomicU64,
    port: Mutex<Option<u16>>,
    task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
}

type Shared = Arc<Bridge>;

fn random_hex(bytes: usize) -> Result<String, String> {
    let mut buf = vec![0u8; bytes];
    getrandom::getrandom(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf.iter().map(|b| format!("{b:02x}")).collect())
}

fn store_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(crate::storage::data_path(app)?.join("connections.json"))
}

fn save_connections(app: &AppHandle, list: &[Connection]) -> Result<(), String> {
    let path = store_path(app)?;
    let text = serde_json::to_string(list).map_err(|e| e.to_string())?;
    crate::storage::atomic_write_private(&path, &text)
}

fn same_token(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

fn is_extension_origin(origin: &str) -> bool {
    [
        "chrome-extension://",
        "moz-extension://",
        "safari-web-extension://",
    ]
    .iter()
    .any(|p| origin.starts_with(p))
}

fn is_loopback_host(host: &str) -> bool {
    let name = host.rsplit_once(':').map_or(host, |(name, _)| name);
    name == "127.0.0.1" || name == "localhost"
}

fn request_allowed(headers: &HeaderMap) -> bool {
    let text = |name| {
        headers
            .get(name)
            .and_then(|v: &HeaderValue| v.to_str().ok())
    };
    let host_ok = text(header::HOST).is_some_and(is_loopback_host);
    let origin_ok = match headers.get(header::ORIGIN) {
        None => true,
        Some(v) => v.to_str().is_ok_and(is_extension_origin),
    };
    host_ok && origin_ok
}

async fn guard(request: Request, next: Next) -> Response {
    if !request_allowed(request.headers()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let origin = request.headers().get(header::ORIGIN).cloned();
    let mut response = if request.method() == Method::OPTIONS {
        StatusCode::NO_CONTENT.into_response()
    } else {
        next.run(request).await
    };
    if let Some(origin) = origin {
        let h = response.headers_mut();
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        h.insert(header::VARY, HeaderValue::from_static("Origin"));
        h.insert(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            HeaderValue::from_static("authorization, content-type"),
        );
        h.insert(
            header::ACCESS_CONTROL_ALLOW_METHODS,
            HeaderValue::from_static("GET, POST"),
        );
        h.insert(
            "access-control-allow-private-network",
            HeaderValue::from_static("true"),
        );
    }
    response
}

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

/// Ask the web UI and wait for its answer.
async fn ask_ui(
    app: &AppHandle,
    bridge: &Shared,
    method: &str,
    params: Value,
    timeout: Duration,
) -> Result<Value, &'static str> {
    let id = bridge.next.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = oneshot::channel();
    bridge.waiting.lock().unwrap().insert(id, tx);
    let sent = app.emit(
        "bridge-call",
        json!({ "id": id, "method": method, "params": params }),
    );
    let result = match sent {
        Err(_) => Err("Leaflet is not ready"),
        Ok(()) => match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(value)) => Ok(value),
            _ => Err("Leaflet did not answer in time"),
        },
    };
    bridge.waiting.lock().unwrap().remove(&id);
    result
}

#[derive(Clone)]
struct Ctx {
    app: AppHandle,
    bridge: Shared,
}

async fn status() -> Json<Value> {
    Json(json!({ "app": "Leaflet", "version": env!("CARGO_PKG_VERSION"), "api": 1 }))
}

#[derive(Deserialize)]
struct PairRequest {
    name: String,
    code: String,
}

async fn pair(State(ctx): State<Ctx>, Json(req): Json<PairRequest>) -> Response {
    let name: String = req
        .name
        .chars()
        .filter(|c| !c.is_control())
        .take(60)
        .collect();
    let code: String = req
        .code
        .chars()
        .filter(|c| c.is_ascii_digit())
        .take(6)
        .collect();
    if name.is_empty() || code.len() != 6 {
        return error(StatusCode::BAD_REQUEST, "invalid pairing request");
    }
    if let Some(w) = ctx.app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    let params = json!({ "name": name, "code": code });
    match ask_ui(&ctx.app, &ctx.bridge, "pair", params, PAIR_TIMEOUT).await {
        Ok(v) if v.get("result") == Some(&Value::Bool(true)) => {}
        Ok(_) => {
            return error(
                StatusCode::FORBIDDEN,
                "The connection was declined in Leaflet",
            )
        }
        Err(e) => return error(StatusCode::GATEWAY_TIMEOUT, e),
    }
    let made = random_hex(32).and_then(|token| {
        let connection = Connection {
            id: random_hex(8)?,
            name,
            token: token.clone(),
            created: crate::storage::now_secs(),
        };
        let mut list = ctx.bridge.connections.lock().unwrap();
        list.push(connection);
        save_connections(&ctx.app, &list)?;
        Ok(token)
    });
    match made {
        Ok(token) => Json(json!({ "token": token })).into_response(),
        Err(e) => error(StatusCode::INTERNAL_SERVER_ERROR, &e),
    }
}

#[derive(Deserialize)]
struct CallRequest {
    method: String,
    #[serde(default)]
    params: Value,
}

async fn call(
    State(ctx): State<Ctx>,
    headers: HeaderMap,
    Json(req): Json<CallRequest>,
) -> Response {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");
    let known = ctx
        .bridge
        .connections
        .lock()
        .unwrap()
        .iter()
        .any(|c| same_token(&c.token, token));
    if !known {
        return error(
            StatusCode::UNAUTHORIZED,
            "This browser is not connected to Leaflet",
        );
    }
    if req.method == "pair" {
        return error(StatusCode::BAD_REQUEST, "unknown method");
    }
    match ask_ui(&ctx.app, &ctx.bridge, &req.method, req.params, CALL_TIMEOUT).await {
        Ok(v) if v.get("error").is_some() => (StatusCode::BAD_REQUEST, Json(v)).into_response(),
        Ok(v) => Json(v).into_response(),
        Err(e) => error(StatusCode::GATEWAY_TIMEOUT, e),
    }
}

fn router(ctx: Ctx) -> Router {
    Router::new()
        .route("/v1/status", get(status))
        .route("/v1/pair", post(pair))
        .route("/v1/call", post(call))
        .layer(DefaultBodyLimit::max(MAX_REQUEST))
        .layer(middleware::from_fn(guard))
        .with_state(ctx)
}

/// Start listening. Returns the port, or an error when every port is taken.
#[tauri::command]
pub async fn bridge_start(app: AppHandle, bridge: tauri::State<'_, Shared>) -> Result<u16, String> {
    if let Some(port) = *bridge.port.lock().unwrap() {
        return Ok(port);
    }
    let saved: Vec<Connection> = fs::read_to_string(store_path(&app)?)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    *bridge.connections.lock().unwrap() = saved;
    for port in PORTS {
        let Ok(listener) = tokio::net::TcpListener::bind(("127.0.0.1", port)).await else {
            continue;
        };
        let ctx = Ctx {
            app: app.clone(),
            bridge: bridge.inner().clone(),
        };
        let task = tauri::async_runtime::spawn(async move {
            let _ = axum::serve(listener, router(ctx)).await;
        });
        *bridge.task.lock().unwrap() = Some(task);
        *bridge.port.lock().unwrap() = Some(port);
        return Ok(port);
    }
    Err("The ports Leaflet uses for the browser extension are all taken.".into())
}

#[tauri::command]
pub fn bridge_stop(bridge: tauri::State<'_, Shared>) {
    if let Some(task) = bridge.task.lock().unwrap().take() {
        task.abort();
    }
    *bridge.port.lock().unwrap() = None;
}

#[tauri::command]
pub fn bridge_reply(bridge: tauri::State<'_, Shared>, id: u64, reply: Value) {
    if let Some(tx) = bridge.waiting.lock().unwrap().remove(&id) {
        let _ = tx.send(reply);
    }
}

/// Connected browsers, without their tokens.
#[tauri::command]
pub fn bridge_connections(bridge: tauri::State<'_, Shared>) -> Vec<Value> {
    let list = bridge.connections.lock().unwrap();
    list.iter()
        .map(|c| json!({ "id": c.id, "name": c.name, "created": c.created }))
        .collect()
}

#[tauri::command]
pub fn bridge_disconnect(
    app: AppHandle,
    bridge: tauri::State<'_, Shared>,
    id: String,
) -> Result<(), String> {
    let mut list = bridge.connections.lock().unwrap();
    list.retain(|c| c.id != id);
    save_connections(&app, &list)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(host: &str, origin: Option<&str>) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(header::HOST, host.parse().unwrap());
        if let Some(o) = origin {
            h.insert(header::ORIGIN, o.parse().unwrap());
        }
        h
    }

    #[test]
    fn only_extensions_on_loopback_are_let_in() {
        assert!(request_allowed(&headers(
            "127.0.0.1:47615",
            Some("chrome-extension://abc")
        )));
        assert!(request_allowed(&headers(
            "127.0.0.1:47615",
            Some("moz-extension://abc")
        )));
        assert!(request_allowed(&headers("localhost:47615", None)));
        assert!(!request_allowed(&headers(
            "127.0.0.1:47615",
            Some("https://evil.test")
        )));
        assert!(!request_allowed(&headers("127.0.0.1:47615", Some("null"))));
        assert!(!request_allowed(&headers("evil.test:47615", None)));
        assert!(!request_allowed(&HeaderMap::new()));
    }

    #[test]
    fn tokens_must_match_exactly() {
        assert!(same_token("abc", "abc"));
        assert!(!same_token("abc", "abd"));
        assert!(!same_token("abc", ""));
        assert_ne!(random_hex(32).unwrap(), random_hex(32).unwrap());
    }
}
