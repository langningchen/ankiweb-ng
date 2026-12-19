// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

//! C ABI bridge around the official Anki Rust backend for wasm32-wasip1.
//!
//! Exported functions:
//! - `memory`: wasm linear memory (exported by rustc/LLVM)
//! - `anki_alloc(len) -> ptr` / `anki_free(ptr, len)`
//! - `anki_init(ptr, len) -> u64`: JSON init, returns packed JSON response
//! - `anki_rpc(service, method, ptr, len) -> u64`: protobuf RPC
//! - `anki_version() -> u64`: packed UTF-8 version string

use std::panic::catch_unwind;
use std::panic::AssertUnwindSafe;
use std::sync::Mutex;
use std::sync::OnceLock;

use anki::backend::Backend;
use anki::prelude::I18n;

static BACKEND: OnceLock<Mutex<Option<Backend>>> = OnceLock::new();

fn backend_slot() -> &'static Mutex<Option<Backend>> {
    BACKEND.get_or_init(|| Mutex::new(None))
}

#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct InitRequest {
    #[serde(default)]
    preferred_langs: Vec<String>,
    #[serde(default)]
    server: bool,
}

/// Allocate a buffer of `len` bytes inside wasm memory. The caller is
/// responsible for releasing it with `anki_free(ptr, len)`.
#[no_mangle]
pub extern "C" fn anki_alloc(len: u32) -> u32 {
    let data = vec![0u8; len as usize].into_boxed_slice();
    Box::into_raw(data) as *mut u8 as u32
}

/// Free a buffer previously returned by `anki_alloc` or an RPC/init result.
///
/// # Safety
/// `ptr` and `len` must describe a buffer allocated by this module.
#[no_mangle]
pub unsafe extern "C" fn anki_free(ptr: u32, len: u32) {
    if ptr == 0 {
        return;
    }
    let raw = std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len as usize);
    drop(Box::from_raw(raw));
}

fn pack_bytes(bytes: Vec<u8>) -> u64 {
    let len = bytes.len() as u32;
    let boxed = bytes.into_boxed_slice();
    let ptr = Box::into_raw(boxed) as *mut u8 as u32;
    ((ptr as u64) << 32) | (len as u64)
}

unsafe fn input_slice<'a>(ptr: u32, len: u32) -> &'a [u8] {
    if ptr == 0 || len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(ptr as *const u8, len as usize)
    }
}

fn panic_message(payload: Box<dyn std::any::Any + Send>) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "unknown panic".to_string()
    }
}

fn json_error(message: impl AsRef<str>) -> Vec<u8> {
    serde_json::json!({ "ok": false, "error": message.as_ref() })
        .to_string()
        .into_bytes()
}

/// Initialize the Backend from a UTF-8 JSON request:
/// `{"preferredLangs":["zh-CN"],"server":false}`.
///
/// Returns a packed pointer/length of a JSON response:
/// `{"ok":true}` or `{"ok":false,"error":"..."}`.
#[no_mangle]
pub extern "C" fn anki_init(ptr: u32, len: u32) -> u64 {
    let input = unsafe { input_slice(ptr, len) }.to_vec();
    let result = catch_unwind(AssertUnwindSafe(move || {
        let request: InitRequest = match serde_json::from_slice(&input) {
            Ok(request) => request,
            Err(err) => {
                return json_error(format!("invalid init request: {err}"));
            }
        };
        let mut slot = backend_slot().lock().unwrap();
        let tr = I18n::new(&request.preferred_langs);
        *slot = Some(Backend::new(tr, request.server));
        serde_json::json!({ "ok": true }).to_string().into_bytes()
    }));
    let bytes = match result {
        Ok(bytes) => bytes,
        Err(payload) => json_error(panic_message(payload)),
    };
    pack_bytes(bytes)
}

/// Run a Backend RPC using the official dispatch indices.
///
/// Input is the request protobuf bytes. Output is a packed buffer whose first
/// byte is a status:
/// - 0: success, payload is the response protobuf
/// - 1: BackendError protobuf (failure returned by the backend)
/// - 2: UTF-8 panic/other error text
#[no_mangle]
pub extern "C" fn anki_rpc(service: u32, method: u32, ptr: u32, len: u32) -> u64 {
    let input = unsafe { input_slice(ptr, len) }.to_vec();
    let result = catch_unwind(AssertUnwindSafe(move || {
        let guard = backend_slot().lock().unwrap();
        let Some(backend) = guard.as_ref() else {
            return (2u8, b"backend not initialized".to_vec());
        };
        match backend.run_service_method(service, method, &input) {
            Ok(payload) => (0u8, payload),
            Err(payload) => (1u8, payload),
        }
    }));
    let (status, payload) = match result {
        Ok(output) => output,
        Err(payload) => (2u8, panic_message(payload).into_bytes()),
    };
    let mut out = Vec::with_capacity(payload.len() + 1);
    out.push(status);
    out.extend_from_slice(&payload);
    pack_bytes(out)
}

/// Return the Anki core version as a packed UTF-8 string.
#[no_mangle]
pub extern "C" fn anki_version() -> u64 {
    let version = format!("{} ({})", anki::version::version(), anki::version::buildhash());
    pack_bytes(version.into_bytes())
}
