// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

//! Stubs for network-dependent Backend services on wasm32-wasip1.
//!
//! Online services (AnkiWeb, AnkiHub and GitHub release downloads) are not
//! available in the browser build (the sync service now has a wasm HTTP
//! transport in `backend/sync.rs`). The generated
//! `run_service_method` dispatcher still calls each trait method, so every
//! method must exist and return a proper `BackendError` protobuf.

use crate::error::AnkiError;
use crate::error::NetworkError;
use crate::error::NetworkErrorKind;
use crate::error::Result;

fn unsupported<T>() -> Result<T> {
    Err(AnkiError::NetworkError {
        source: NetworkError {
            info: "not supported in the wasm build".into(),
            kind: NetworkErrorKind::Other,
        },
    })
}

impl crate::services::BackendAnkiHubService for super::Backend {
    fn ankihub_login(
        &self,
        _input: anki_proto::ankihub::LoginRequest,
    ) -> Result<anki_proto::ankihub::LoginResponse> {
        unsupported()
    }

    fn ankihub_logout(&self, _input: anki_proto::ankihub::LogoutRequest) -> Result<()> {
        unsupported()
    }
}

impl crate::services::BackendAnkiwebService for super::Backend {
    fn get_addon_info(
        &self,
        _input: anki_proto::ankiweb::GetAddonInfoRequest,
    ) -> Result<anki_proto::ankiweb::GetAddonInfoResponse> {
        unsupported()
    }

    fn check_for_update(
        &self,
        _input: anki_proto::ankiweb::CheckForUpdateRequest,
    ) -> Result<anki_proto::ankiweb::CheckForUpdateResponse> {
        unsupported()
    }
}

impl crate::services::BackendGithubService for super::Backend {
    fn get_latest_release(
        &self,
        _input: anki_proto::github::LatestReleaseRequest,
    ) -> Result<anki_proto::github::GithubRelease> {
        unsupported()
    }

    fn download_release(
        &self,
        _input: anki_proto::github::GithubRelease,
    ) -> Result<anki_proto::generic::String> {
        unsupported()
    }
}
