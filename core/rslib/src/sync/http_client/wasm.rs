// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

//! Blocking HTTP transport for wasm builds.
//!
//! Browsers cannot use reqwest/tokio sockets inside wasm; instead the JS host
//! provides an `anki_net` import module with a synchronous request bridge
//! (XHR in a Worker). All sync requests made by the official protocol are
//! plain POSTs with zstd-compressed bodies and an `anki-sync` header, so we
//! keep the higher-level sync logic unchanged and only swap the transport.

use std::time::Duration;

use ammonia::Url;
use http::StatusCode;

use crate::error::NetworkErrorKind;
use crate::progress::ThrottlingProgressHandler;
use crate::sync::collection::progress::FullSyncProgress;
use crate::sync::collection::protocol::AsSyncEndpoint;
use crate::sync::collection::protocol::SyncMethod;
use crate::sync::collection::upload::UploadResponse;
use crate::sync::error::HttpError;
use crate::sync::error::HttpResult;
use crate::sync::error::TransportError;
use crate::sync::http_client::HttpClient;
use crate::sync::login::normalize_sync_endpoint;
use crate::sync::login::SyncAuth;
use crate::sync::request::header_and_stream::SyncHeader;
use crate::sync::request::SyncRequest;
use crate::sync::response::SyncResponse;

#[link(wasm_import_module = "anki_net")]
extern "C" {
    /// Make an HTTP request synchronously via the JS host.
    /// Returns 0 on an HTTP response (including 4xx/5xx), 1 on transport error.
    fn http_request(req_ptr: u32, req_len: u32, out_ptr: u32) -> i32;
    /// Release a buffer allocated by the host via wasm `anki_alloc`.
    fn http_release(ptr: u32, len: u32);
}

#[derive(Clone)]
pub struct HttpSyncClient {
    /// Set to the empty string for initial login
    pub sync_key: String,
    session_key: String,
    pub endpoint: Url,
    pub io_timeout: Duration,
}

impl HttpSyncClient {
    pub fn new(auth: SyncAuth, _client: HttpClient) -> HttpSyncClient {
        let io_timeout = Duration::from_secs(auth.io_timeout_secs.unwrap_or(30) as u64);
        HttpSyncClient {
            sync_key: auth.hkey,
            session_key: super::simple_session_id(),
            endpoint: resolve_endpoint(auth.endpoint),
            io_timeout,
        }
    }

    pub(crate) async fn request<I, O>(
        &self,
        method: impl AsSyncEndpoint,
        request: SyncRequest<I>,
    ) -> HttpResult<SyncResponse<O>> {
        let url = method.as_sync_endpoint(&self.endpoint);
        let header = SyncHeader {
            sync_version: request.sync_version,
            sync_key: self.sync_key.clone(),
            client_ver: request.client_version,
            session_key: self.session_key.clone(),
        };
        let header_json = serde_json::to_string(&header)
            .map_err(|err| internal_error("serialize sync header", err))?;
        let compressed = zstd::stream::encode_all(request.data.as_slice(), 3)
            .map_err(|err| internal_error("encode zstd body", err))?;
        let headers = [
            ("anki-sync".to_string(), header_json),
            (
                "Content-Type".to_string(),
                "application/octet-stream".to_string(),
            ),
        ];
        let response = http_post_sync(url.as_str(), &headers, &compressed)?;
        response_to_sync_response(response)
    }

    pub(crate) async fn upload_with_progress(
        &self,
        req: SyncRequest<Vec<u8>>,
        mut progress: ThrottlingProgressHandler<FullSyncProgress>,
    ) -> HttpResult<SyncResponse<UploadResponse>> {
        let total_bytes = req.data.len();
        let _ = progress.update(false, |p| {
            p.total_bytes = total_bytes;
            p.transferred_bytes = total_bytes;
        });
        self.request(SyncMethod::Upload, req).await
    }
}

fn resolve_endpoint(endpoint: Option<Url>) -> Url {
    let url = endpoint
        .or_else(|| {
            std::env::var("ANKI_SYNC_SERVER")
                .ok()
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty())
                .and_then(|value| Url::parse(&value).ok())
        })
        .unwrap_or_else(|| Url::parse("http://127.0.0.1:8080/").unwrap());
    normalize_sync_endpoint(url)
}

fn internal_error(
    context: &str,
    err: impl std::error::Error + Send + Sync + 'static,
) -> HttpError {
    HttpError {
        code: StatusCode::INTERNAL_SERVER_ERROR,
        context: context.into(),
        source: Some(Box::new(err)),
    }
}

fn transport_error(message: String) -> HttpError {
    let lower = message.to_lowercase();
    let kind = if lower.contains("timeout") || lower.contains("timed out") {
        NetworkErrorKind::Timeout
    } else if lower.contains("refused")
        || lower.contains("failed to fetch")
        || lower.contains("network")
        || lower.contains("dns")
        || lower.contains("offline")
        || lower.contains("connection")
        || lower.contains("connect")
    {
        NetworkErrorKind::Offline
    } else {
        NetworkErrorKind::Other
    };
    HttpError {
        code: StatusCode::SEE_OTHER,
        context: message.clone(),
        source: Some(Box::new(TransportError {
            info: message,
            kind,
        })),
    }
}

struct HttpResponse {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl HttpResponse {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

fn push_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn push_bytes(out: &mut Vec<u8>, bytes: &[u8]) {
    push_u32(out, bytes.len() as u32);
    out.extend_from_slice(bytes);
}

fn read_u32(buf: &[u8], offset: &mut usize) -> Option<u32> {
    let end = offset.checked_add(4)?;
    let bytes = buf.get(*offset..end)?;
    *offset = end;
    Some(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
}

fn read_i32(buf: &[u8], offset: &mut usize) -> Option<i32> {
    read_u32(buf, offset).map(|value| value as i32)
}

fn read_len_bytes<'a>(buf: &'a [u8], offset: &mut usize) -> Option<&'a [u8]> {
    let len = read_u32(buf, offset)? as usize;
    let end = offset.checked_add(len)?;
    let bytes = buf.get(*offset..end)?;
    *offset = end;
    Some(bytes)
}

fn read_string(buf: &[u8], offset: &mut usize) -> Option<String> {
    Some(String::from_utf8_lossy(read_len_bytes(buf, offset)?).into_owned())
}

fn http_post_sync(url: &str, headers: &[(String, String)], body: &[u8]) -> HttpResult<HttpResponse> {
    let mut request = Vec::with_capacity(64 + url.len() + body.len());
    push_bytes(&mut request, url.as_bytes());
    push_bytes(&mut request, b"POST");
    push_u32(&mut request, headers.len() as u32);
    for (key, value) in headers {
        push_bytes(&mut request, key.as_bytes());
        push_bytes(&mut request, value.as_bytes());
    }
    push_bytes(&mut request, body);

    let mut out = [0u32; 3];
    let ret = unsafe {
        http_request(
            request.as_ptr() as u32,
            request.len() as u32,
            out.as_mut_ptr() as u32,
        )
    };
    let resp_ptr = out[0];
    let resp_len = out[1];
    let error_code = out[2];

    let copy_buffer = |ptr: u32, len: u32| -> Vec<u8> {
        if ptr == 0 || len == 0 {
            Vec::new()
        } else {
            unsafe { std::slice::from_raw_parts(ptr as *const u8, len as usize).to_vec() }
        }
    };
    let release = |ptr: u32, len: u32| {
        if ptr != 0 {
            unsafe { http_release(ptr, len) };
        }
    };

    if ret != 0 || error_code != 0 {
        let bytes = copy_buffer(resp_ptr, resp_len);
        release(resp_ptr, resp_len);
        let message = String::from_utf8_lossy(&bytes).into_owned();
        let message = if message.trim().is_empty() {
            format!("network request failed (code {error_code})")
        } else {
            message
        };
        return Err(transport_error(message));
    }

    let bytes = copy_buffer(resp_ptr, resp_len);
    release(resp_ptr, resp_len);
    parse_http_response(&bytes)
}

fn parse_http_response(buf: &[u8]) -> HttpResult<HttpResponse> {
    let mut offset = 0usize;
    let status = read_i32(buf, &mut offset)
        .ok_or_else(|| transport_error("malformed HTTP response: missing status".into()))?;
    if !(0..=999).contains(&status) {
        return Err(transport_error(format!("malformed HTTP status: {status}")));
    }
    let header_count = read_u32(buf, &mut offset)
        .ok_or_else(|| transport_error("malformed HTTP response: missing headers".into()))?;
    let mut headers = Vec::with_capacity(header_count.min(128) as usize);
    for _ in 0..header_count {
        let key = read_string(buf, &mut offset)
            .ok_or_else(|| transport_error("malformed HTTP response header name".into()))?;
        let value = read_string(buf, &mut offset)
            .ok_or_else(|| transport_error("malformed HTTP response header value".into()))?;
        headers.push((key, value));
    }
    let body = read_len_bytes(buf, &mut offset)
        .ok_or_else(|| transport_error("malformed HTTP response body".into()))?
        .to_vec();
    Ok(HttpResponse {
        status: status as u16,
        headers,
        body,
    })
}

fn response_to_sync_response<O>(response: HttpResponse) -> HttpResult<SyncResponse<O>> {
    let status = response.status;
    if status == 308 {
        let location = response
            .header("location")
            .ok_or_else(|| {
                HttpError::new_without_source(StatusCode::BAD_REQUEST, "missing location header")
            })?
            .to_string();
        return Err(HttpError::new_without_source(
            StatusCode::PERMANENT_REDIRECT,
            location,
        ));
    }
    if !(200..=299).contains(&status) {
        let code = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let snippet = String::from_utf8_lossy(&response.body);
        let snippet = snippet.trim();
        let context = if snippet.is_empty() {
            format!("HTTP {status}")
        } else {
            format!("HTTP {status}: {}", snippet.chars().take(200).collect::<String>())
        };
        return Err(HttpError {
            code,
            context,
            source: None,
        });
    }
    let original_size = response
        .header("anki-original-size")
        .ok_or_else(|| {
            HttpError::new_without_source(StatusCode::BAD_REQUEST, "missing original size")
        })?;
    let _original_size = original_size.parse::<u32>().map_err(|_| {
        HttpError::new_without_source(StatusCode::BAD_REQUEST, "invalid original size")
    })?;
    let data = zstd::stream::decode_all(response.body.as_slice())
        .map_err(|err| HttpError {
            code: StatusCode::BAD_REQUEST,
            context: "decode zstd body".into(),
            source: Some(Box::new(err)),
        })?;
    Ok(SyncResponse::from_vec(data))
}
