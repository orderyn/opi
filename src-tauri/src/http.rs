//! The one place Opi talks HTTP. The WebView never calls a service itself, so there is no CORS,
//! Caddy's local CA is trusted through the OS certificate store, and all headers come back as sent.

use std::error::Error as _;
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::{redirect::Policy, Client, Method, Url};
use serde::{Deserialize, Serialize};

const DEFAULT_TIMEOUT_MS: u64 = 30_000;
const MAX_TEXT_BYTES: usize = 10 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    /// Text, or base64 when `body_is_base64` is true.
    pub body: String,
    pub body_is_base64: bool,
    pub duration_ms: u64,
    pub size_bytes: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HttpErrorKind {
    Connect,
    Timeout,
    Tls,
    InvalidUrl,
    Other,
}

#[derive(Debug, Serialize)]
pub struct HttpError {
    pub kind: HttpErrorKind,
    pub message: String,
}

impl HttpError {
    fn new(kind: HttpErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}

/// One shared client, so connections are pooled between requests.
pub struct HttpState {
    client: Client,
}

impl HttpState {
    pub fn new() -> Result<Self, reqwest::Error> {
        let client = Client::builder()
            // reqwest drops `Authorization` itself when a redirect leaves the original host.
            .redirect(Policy::limited(MAX_REDIRECTS))
            .no_proxy()
            // The updater plugin brings rustls into the build; this client must stay on the OS certificate store.
            .tls_backend_native()
            .user_agent(concat!("Opi/", env!("CARGO_PKG_VERSION")))
            .build()?;
        Ok(Self { client })
    }
}

#[tauri::command]
pub async fn http_send(
    state: tauri::State<'_, HttpState>,
    request: HttpRequest,
) -> Result<HttpResponse, HttpError> {
    send(&state.client, request).await
}

async fn send(client: &Client, request: HttpRequest) -> Result<HttpResponse, HttpError> {
    let url = Url::parse(&request.url)
        .map_err(|e| HttpError::new(HttpErrorKind::InvalidUrl, e.to_string()))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(HttpError::new(
            HttpErrorKind::InvalidUrl,
            format!("unsupported scheme '{}'", url.scheme()),
        ));
    }
    let method = Method::from_bytes(request.method.to_uppercase().as_bytes())
        .map_err(|e| HttpError::new(HttpErrorKind::Other, format!("invalid method: {e}")))?;

    let mut builder = client.request(method, url).timeout(Duration::from_millis(
        request.timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS),
    ));
    for (name, value) in &request.headers {
        builder = builder.header(name, value);
    }
    if let Some(body) = request.body {
        builder = builder.body(body);
    }

    let started = Instant::now();
    let response = builder.send().await.map_err(into_http_error)?;
    let status = response.status().as_u16();
    let headers: Vec<(String, String)> = response
        .headers()
        .iter()
        .map(|(name, value)| {
            (
                name.to_string(),
                String::from_utf8_lossy(value.as_bytes()).into_owned(),
            )
        })
        .collect();
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let bytes = response.bytes().await.map_err(into_http_error)?;
    let duration_ms = started.elapsed().as_millis() as u64;

    let size_bytes = bytes.len();
    let text = if is_textual(&content_type) && size_bytes <= MAX_TEXT_BYTES {
        std::str::from_utf8(&bytes).ok()
    } else {
        None
    };
    let (body, body_is_base64) = match text {
        Some(text) => (text.to_owned(), false),
        None => (STANDARD.encode(&bytes), true),
    };

    Ok(HttpResponse {
        status,
        headers,
        body,
        body_is_base64,
        duration_ms,
        size_bytes,
    })
}

/// No content type counts as text: an empty body or a plain string is the usual case.
fn is_textual(content_type: &str) -> bool {
    content_type.is_empty()
        || content_type.starts_with("text/")
        || ["json", "xml", "yaml", "javascript", "x-www-form-urlencoded"]
            .iter()
            .any(|marker| content_type.contains(marker))
}

fn into_http_error(error: reqwest::Error) -> HttpError {
    let kind = if error.is_timeout() {
        HttpErrorKind::Timeout
    } else if mentions_tls(&error) {
        HttpErrorKind::Tls
    } else if error.is_connect() {
        HttpErrorKind::Connect
    } else {
        HttpErrorKind::Other
    };
    // The cause carries the useful text ("connection refused", "certificate ..."); the top
    // level message only says "error sending request".
    let mut message = error.to_string();
    let mut cause = error.source();
    while let Some(inner) = cause {
        message = format!("{message}: {inner}");
        cause = inner.source();
    }
    HttpError::new(kind, message)
}

/// reqwest has no dedicated "certificate" error, so the causes are searched for the words the
/// TLS layers use (Schannel, OpenSSL, rustls all mention at least one of them).
fn mentions_tls(error: &reqwest::Error) -> bool {
    let mut cause = error.source();
    while let Some(inner) = cause {
        let text = inner.to_string().to_ascii_lowercase();
        if ["certificate", "tls", "ssl", "handshake", "schannel"]
            .iter()
            .any(|w| text.contains(w))
        {
            return true;
        }
        cause = inner.source();
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn request(url: &str) -> HttpRequest {
        HttpRequest {
            method: "GET".into(),
            url: url.into(),
            headers: vec![],
            body: None,
            timeout_ms: Some(2_000),
        }
    }

    fn client() -> Client {
        HttpState::new().unwrap().client
    }

    /// A one-shot server: reads whatever the client sent, waits `delay`, answers with `reply`
    /// (a function of the raw request, so a test can echo it) and closes.
    async fn serve(delay: Duration, reply: fn(&[u8]) -> Vec<u8>) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut received = Vec::new();
            let mut buf = [0u8; 4096];
            while let Ok(Ok(n)) =
                tokio::time::timeout(Duration::from_millis(100), stream.read(&mut buf)).await
            {
                if n == 0 {
                    break;
                }
                received.extend_from_slice(&buf[..n]);
            }
            tokio::time::sleep(delay).await;
            let _ = stream.write_all(&reply(&received)).await;
            let _ = stream.shutdown().await;
        });
        port
    }

    fn http(status_line: &str, headers: &str, body: &[u8]) -> Vec<u8> {
        let mut out = format!(
            "HTTP/1.1 {status_line}\r\n{headers}content-length: {}\r\nconnection: close\r\n\r\n",
            body.len()
        )
        .into_bytes();
        out.extend_from_slice(body);
        out
    }

    #[tokio::test]
    async fn returns_status_headers_and_text_body() {
        let port = serve(Duration::ZERO, |_| {
            http(
                "201 Created",
                "content-type: application/json\r\nx-test: yes\r\n",
                b"{\"ok\":true}",
            )
        })
        .await;

        let response = send(&client(), request(&format!("http://127.0.0.1:{port}/x")))
            .await
            .unwrap();

        assert_eq!(response.status, 201);
        assert_eq!(response.body, "{\"ok\":true}");
        assert!(!response.body_is_base64);
        assert_eq!(response.size_bytes, 11);
        assert!(response
            .headers
            .iter()
            .any(|(k, v)| k == "x-test" && v == "yes"));
    }

    #[tokio::test]
    async fn sends_method_headers_and_body() {
        let port = serve(Duration::ZERO, |raw| {
            http("200 OK", "content-type: text/plain\r\n", raw)
        })
        .await;
        let mut req = request(&format!("http://127.0.0.1:{port}/echo"));
        req.method = "post".into();
        req.headers = vec![("x-trace".into(), "abc".into())];
        req.body = Some("hello".into());

        let response = send(&client(), req).await.unwrap();

        assert!(response.body.starts_with("POST /echo HTTP/1.1"));
        assert!(response.body.contains("x-trace: abc"));
        assert!(response.body.ends_with("hello"));
    }

    #[tokio::test]
    async fn binary_body_comes_back_as_base64() {
        let port = serve(Duration::ZERO, |_| {
            http(
                "200 OK",
                "content-type: application/octet-stream\r\n",
                &[0, 1, 2, 255],
            )
        })
        .await;

        let response = send(&client(), request(&format!("http://127.0.0.1:{port}/bin")))
            .await
            .unwrap();

        assert!(response.body_is_base64);
        assert_eq!(STANDARD.decode(response.body).unwrap(), vec![0, 1, 2, 255]);
        assert_eq!(response.size_bytes, 4);
    }

    #[tokio::test]
    async fn a_slow_server_gives_a_timeout_error() {
        let port = serve(Duration::from_millis(1_000), |_| {
            http("200 OK", "", b"late")
        })
        .await;
        let mut req = request(&format!("http://127.0.0.1:{port}/slow"));
        req.timeout_ms = Some(200);

        let error = send(&client(), req).await.unwrap_err();

        assert_eq!(error.kind, HttpErrorKind::Timeout);
    }

    #[tokio::test]
    async fn a_closed_port_gives_a_connect_error() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);

        // Windows retries the SYN, so a refused connection takes about 2 s to be reported.
        let mut req = request(&format!("http://127.0.0.1:{port}/"));
        req.timeout_ms = Some(10_000);

        let error = send(&client(), req).await.unwrap_err();

        assert_eq!(error.kind, HttpErrorKind::Connect);
    }

    #[tokio::test]
    async fn a_bad_url_or_scheme_gives_an_invalid_url_error() {
        for url in ["not a url", "ftp://example.test/file"] {
            let error = send(&client(), request(url)).await.unwrap_err();
            assert_eq!(error.kind, HttpErrorKind::InvalidUrl, "{url}");
        }
    }

    /// Phase 1 done check: needs the local stack running and Caddy's CA trusted by the OS.
    /// Run it with `cargo test -- --ignored`.
    #[tokio::test]
    #[ignore = "needs the local stack and Caddy's CA in the OS trust store"]
    async fn local_auth_spec_is_reachable_with_tls_verification() {
        let url = "https://orderlyn.auth.localhost/v3/api-docs";
        let mut req = request(url);
        req.timeout_ms = Some(15_000);

        let response = send(&client(), req).await.unwrap();

        assert_eq!(response.status, 200);
    }
}
