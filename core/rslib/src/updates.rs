// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

#![cfg_attr(target_arch = "wasm32", allow(unused_imports))]

#[cfg(not(target_arch = "wasm32"))]
use std::path::PathBuf;

#[cfg(not(target_arch = "wasm32"))]
use anki_io::create_dir_all;
#[cfg(not(target_arch = "wasm32"))]
use anki_io::remove_file;
#[cfg(not(target_arch = "wasm32"))]
use futures::StreamExt;
#[cfg(not(target_arch = "wasm32"))]
use sha2::Digest;
#[cfg(not(target_arch = "wasm32"))]
use tokio::io::AsyncWriteExt;

#[cfg(not(target_arch = "wasm32"))]
use crate::error::AnkiError;
#[cfg(not(target_arch = "wasm32"))]
use crate::error::NetworkError;
#[cfg(not(target_arch = "wasm32"))]
use crate::error::NetworkErrorKind;
#[cfg(not(target_arch = "wasm32"))]
use crate::error::OrInvalid;
#[cfg(not(target_arch = "wasm32"))]
use crate::error::Result;
#[cfg(not(target_arch = "wasm32"))]
use crate::progress::ThrottlingProgressHandler;
#[cfg(not(target_arch = "wasm32"))]
use crate::version::version;

#[derive(Debug, Copy, Clone, Default)]
pub struct DownloadUpdateProgress {
    pub downloaded_bytes: usize,
    pub total_bytes: usize,
}

#[cfg(not(target_arch = "wasm32"))]
pub fn updates_dir() -> Result<PathBuf> {
    let dir = dirs::data_local_dir()
        .or_invalid("Unable to determine data_dir")?
        .join("AnkiProgramFiles")
        .join("updates");
    if !dir.exists() {
        create_dir_all(&dir)?;
    }

    Ok(dir)
}

#[cfg(not(target_arch = "wasm32"))]
pub fn release_path(filename: &str) -> Result<PathBuf> {
    let dir = updates_dir()?;

    Ok(dir.join(filename))
}

#[cfg(not(target_arch = "wasm32"))]
pub fn user_agent() -> String {
    format!("Anki {}", version())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn reqwest_error_to_anki_error(err: reqwest::Error) -> AnkiError {
    let info = err.to_string();
    if err.is_timeout() {
        AnkiError::NetworkError {
            source: NetworkError {
                info,
                kind: NetworkErrorKind::Timeout,
            },
        }
    } else {
        AnkiError::NetworkError {
            source: NetworkError {
                info,
                kind: NetworkErrorKind::Other,
            },
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn download_file(
    client: &reqwest::Client,
    progress: &mut ThrottlingProgressHandler<DownloadUpdateProgress>,
    filename: &str,
    url: &str,
    checksum: &str,
) -> Result<PathBuf> {
    let response = client
        .get(url)
        .header("User-Agent", user_agent())
        .send()
        .await
        .map_err(reqwest_error_to_anki_error)?
        .error_for_status()
        .map_err(reqwest_error_to_anki_error)?;
    let content_length = response.content_length().unwrap_or_default();
    let output_path = release_path(filename)?;
    let mut stream = response.bytes_stream();
    let mut file = tokio::fs::File::create(&output_path).await?;
    let mut downloaded_bytes: usize = 0;
    let mut digest = sha2::Sha256::new();
    progress.set(DownloadUpdateProgress {
        downloaded_bytes: 0,
        total_bytes: content_length as usize,
    })?;
    while let Some(chunk_result) = stream.next().await {
        let chunk = chunk_result?;
        digest.update(&chunk);
        file.write_all(&chunk).await?;
        downloaded_bytes += chunk.len();
        progress.set(DownloadUpdateProgress {
            downloaded_bytes,
            total_bytes: content_length as usize,
        })?;
    }
    file.flush().await?;
    let actual_checksum = hex::encode(digest.finalize());
    if actual_checksum != checksum {
        let _ = remove_file(output_path);
        return Err(AnkiError::InvalidChecksum {
            info: "Invalid checksum".into(),
        });
    }

    Ok(output_path)
}
