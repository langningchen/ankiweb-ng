// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

#[cfg(not(target_arch = "wasm32"))]
pub(crate) mod full_sync;
#[cfg(not(target_arch = "wasm32"))]
pub(crate) mod io_monitor;
mod protocol;
#[cfg(target_arch = "wasm32")]
mod wasm;

#[cfg(target_arch = "wasm32")]
pub use wasm::HttpSyncClient;

#[cfg(not(target_arch = "wasm32"))]
pub use native::HttpSyncClient;

/// HTTP client handle passed to sync routines. Native builds use reqwest;
/// wasm builds go through the synchronous `anki_net` host import.
#[cfg(not(target_arch = "wasm32"))]
pub type HttpClient = reqwest::Client;
#[cfg(target_arch = "wasm32")]
pub type HttpClient = ();

fn simple_session_id() -> String {
    use crate::notes;
    let table = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ\
0123456789";
    notes::to_base_n(rand::random::<u32>() as u64, table)
}

#[cfg(not(target_arch = "wasm32"))]
mod native {
    use std::time::Duration;

    use reqwest::Client;
    use reqwest::Error;
    use reqwest::RequestBuilder;
    use reqwest::StatusCode;
    use reqwest::Url;
    use tokio::io::AsyncWrite;

    use super::simple_session_id;
    use crate::sync::collection::protocol::AsSyncEndpoint;
    use crate::sync::error::HttpError;
    use crate::sync::error::HttpResult;
    use crate::sync::http_client::io_monitor::IoMonitor;
    use crate::sync::login::SyncAuth;
    use crate::sync::request::header_and_stream::SyncHeader;
    use crate::sync::request::header_and_stream::SYNC_HEADER_NAME;
    use crate::sync::request::SyncRequest;
    use crate::sync::response::SyncResponse;

    #[derive(Clone)]
    pub struct HttpSyncClient {
        /// Set to the empty string for initial login
        pub sync_key: String,
        session_key: String,
        client: Client,
        pub endpoint: Url,
        pub io_timeout: Duration,
    }

    impl HttpSyncClient {
        pub fn new(auth: SyncAuth, client: Client) -> HttpSyncClient {
            let io_timeout = Duration::from_secs(auth.io_timeout_secs.unwrap_or(30) as u64);
            HttpSyncClient {
                sync_key: auth.hkey,
                session_key: simple_session_id(),
                client,
                endpoint: auth
                    .endpoint
                    .unwrap_or_else(|| Url::try_from("https://sync.ankiweb.net/").unwrap()),
                io_timeout,
            }
        }

        pub(crate) async fn request<I, O>(
            &self,
            method: impl AsSyncEndpoint,
            request: SyncRequest<I>,
        ) -> HttpResult<SyncResponse<O>> {
            self.request_ext(method, request, IoMonitor::new()).await
        }

        pub(crate) async fn request_ext<I, O>(
            &self,
            method: impl AsSyncEndpoint,
            request: SyncRequest<I>,
            io_monitor: IoMonitor,
        ) -> HttpResult<SyncResponse<O>> {
            let (builder, data) = self.build_request(method, request);
            io_monitor
                .zstd_request_with_timeout(builder, data, self.io_timeout)
                .await
                .map(SyncResponse::from_vec)
        }

        /// Like [Self::request_ext], but streams the response body into `writer`.
        pub(crate) async fn request_into<I, W>(
            &self,
            method: impl AsSyncEndpoint,
            request: SyncRequest<I>,
            io_monitor: IoMonitor,
            writer: &mut W,
        ) -> HttpResult<()>
        where
            W: AsyncWrite + Unpin,
        {
            let (builder, data) = self.build_request(method, request);
            io_monitor
                .zstd_request_into_with_timeout(builder, data, self.io_timeout, writer)
                .await
        }

        fn build_request<I>(
            &self,
            method: impl AsSyncEndpoint,
            request: SyncRequest<I>,
        ) -> (RequestBuilder, Vec<u8>) {
            let header = SyncHeader {
                sync_version: request.sync_version,
                sync_key: self.sync_key.clone(),
                client_ver: request.client_version,
                session_key: self.session_key.clone(),
            };
            let url = method.as_sync_endpoint(&self.endpoint);
            let builder = self
                .client
                .post(url)
                .header(&SYNC_HEADER_NAME, serde_json::to_string(&header).unwrap());
            (builder, request.data)
        }

        #[cfg(test)]
        pub(crate) fn endpoint(&self) -> &Url {
            &self.endpoint
        }

        #[cfg(test)]
        pub(crate) fn set_skey(&mut self, skey: String) {
            self.session_key = skey;
        }

        #[cfg(test)]
        pub(crate) fn skey(&self) -> &str {
            &self.session_key
        }
    }

    impl From<Error> for HttpError {
        fn from(err: Error) -> Self {
            HttpError {
                // we should perhaps make this Optional instead
                code: err.status().unwrap_or(StatusCode::SEE_OTHER),
                context: "from reqwest".into(),
                source: Some(Box::new(err) as _),
            }
        }
    }
}
