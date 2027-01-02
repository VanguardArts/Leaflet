// Leaflet — network commands (metadata fetch + link checking).

use futures::stream::{self, StreamExt};
use serde::Serialize;
use std::time::Duration;

const USER_AGENT: &str = concat!(
    "Mozilla/5.0 (compatible; Leaflet/",
    env!("CARGO_PKG_VERSION"),
    "; +https://github.com/VanguardArts/Leaflet)"
);
/// Cap on how much of a page we download for metadata (the <head> is enough).
const MAX_BODY: usize = 768 * 1024;
/// A whole page, for saving a copy of it.
const MAX_FULL_BODY: usize = 8 * 1024 * 1024;
const CHECK_CONCURRENCY: usize = 8;

pub fn client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(timeout_secs))
        .connect_timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()
        .map_err(|e| e.to_string())
}

pub fn ensure_web_url(url: &str) -> Result<(), String> {
    let lower = url.trim().to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        Ok(())
    } else {
        Err("only http(s) URLs can be fetched".into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageResponse {
    status: u16,
    final_url: String,
    content_type: String,
    /// Up to MAX_BODY bytes of the body, decoded lossily as UTF-8. Empty for
    /// non-HTML content.
    body: String,
}

/// Download (the start of) a page so the UI can parse its metadata.
#[tauri::command]
pub async fn fetch_page(url: String, full: Option<bool>) -> Result<PageResponse, String> {
    ensure_web_url(&url)?;
    let limit = if full.unwrap_or(false) {
        MAX_FULL_BODY
    } else {
        MAX_BODY
    };
    let resp = client(20)?
        .get(url.trim())
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    let final_url = resp.url().to_string();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();

    let mut body = Vec::new();
    if content_type.is_empty() || content_type.contains("html") || content_type.contains("xml") {
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| e.to_string())?;
            body.extend_from_slice(&chunk);
            if body.len() >= limit {
                body.truncate(limit);
                break;
            }
        }
    }
    Ok(PageResponse {
        status,
        final_url,
        content_type,
        body: String::from_utf8_lossy(&body).into_owned(),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkStatus {
    url: String,
    /// HTTP status, or 0 when the request failed outright.
    status: u16,
    ok: bool,
    final_url: Option<String>,
    error: Option<String>,
    /// "address" when the name of the site is unknown.
    reason: Option<&'static str>,
}

/// The name of the site could not be looked up.
fn unknown_address(e: &reqwest::Error) -> bool {
    let mut source = std::error::Error::source(e);
    while let Some(s) = source {
        if s.to_string().contains("dns error") {
            return true;
        }
        source = s.source();
    }
    false
}

async fn check_one(client: &reqwest::Client, url: String) -> LinkStatus {
    if let Err(e) = ensure_web_url(&url) {
        return LinkStatus {
            url,
            status: 0,
            ok: true,
            final_url: None,
            error: Some(e),
            reason: None,
        };
    }
    // Try HEAD first (cheap); many servers mishandle it, so fall back to GET.
    let head = client.head(url.trim()).send().await;
    let resp = match head {
        Ok(r) if r.status().as_u16() < 400 => Ok(r),
        _ => client.get(url.trim()).send().await,
    };
    match resp {
        Ok(r) => {
            let status = r.status().as_u16();
            // 401/403/429 mean "exists but unwilling", not dead.
            let ok = status < 400 || matches!(status, 401 | 403 | 405 | 429);
            LinkStatus {
                url,
                status,
                ok,
                final_url: Some(r.url().to_string()),
                error: None,
                reason: None,
            }
        }
        Err(e) => LinkStatus {
            url,
            status: 0,
            ok: false,
            final_url: None,
            reason: unknown_address(&e).then_some("address"),
            error: Some(e.to_string()),
        },
    }
}

/// Probe many URLs concurrently. Results come back in the input order.
#[tauri::command]
pub async fn check_links(urls: Vec<String>) -> Result<Vec<LinkStatus>, String> {
    let client = client(15)?;
    let mut results: Vec<(usize, LinkStatus)> = stream::iter(urls.into_iter().enumerate())
        .map(|(i, url)| {
            let client = client.clone();
            async move { (i, check_one(&client, url).await) }
        })
        .buffer_unordered(CHECK_CONCURRENCY)
        .collect()
        .await;
    results.sort_by_key(|(i, _)| *i);
    Ok(results.into_iter().map(|(_, r)| r).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Live-network smoke test: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn fetches_and_checks_real_urls() {
        tauri::async_runtime::block_on(async {
            let page = fetch_page("https://example.com/".into(), None)
                .await
                .unwrap();
            assert_eq!(page.status, 200);
            assert!(page.body.contains("<title>"));
            let results = check_links(vec![
                "https://example.com/".into(),
                "https://example.invalid/".into(),
            ])
            .await
            .unwrap();
            assert!(results[0].ok);
            assert!(!results[1].ok);
            assert_eq!(results[1].reason, Some("address"));
        });
    }

    #[test]
    fn rejects_non_web_urls() {
        assert!(ensure_web_url("file:///etc/passwd").is_err());
        assert!(ensure_web_url("javascript:alert(1)").is_err());
        assert!(ensure_web_url("https://ok.test").is_ok());
    }
}
