// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

use std::error::Error;
use std::fmt::Display;
use std::fmt::Formatter;

use http::StatusCode;
#[cfg(not(target_arch = "wasm32"))]
use axum::response::IntoResponse;
#[cfg(not(target_arch = "wasm32"))]
use axum::response::Redirect;
#[cfg(not(target_arch = "wasm32"))]
use axum::response::Response;

pub type HttpResult<T, E = HttpError> = Result<T, E>;

#[derive(Debug)]
pub struct HttpError {
    pub code: StatusCode,
    pub context: String,
    pub source: Option<Box<dyn Error + Send + Sync>>,
}

impl Display for HttpError {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} (code={})", self.context, self.code.as_u16())
    }
}

impl Error for HttpError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match &self.source {
            None => None,
            Some(err) => Some(err.as_ref()),
        }
    }
}

impl HttpError {
    pub fn new_without_source(code: StatusCode, context: impl Into<String>) -> Self {
        Self {
            code,
            context: context.into(),
            source: None,
        }
    }

    /// Compatibility with ensure!() macro
    pub fn fail<T>(self) -> Result<T, Self> {
        Err(self)
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl IntoResponse for HttpError {
    fn into_response(self) -> Response {
        let HttpError {
            code,
            context,
            source,
        } = self;
        if code.is_server_error() && code != StatusCode::NOT_IMPLEMENTED {
            tracing::error!(context, ?source, httpstatus = code.as_u16(),);
        } else {
            tracing::info!(context, ?source, httpstatus = code.as_u16(),);
        }
        if code == StatusCode::PERMANENT_REDIRECT {
            Redirect::permanent(&context).into_response()
        } else {
            (code, code.as_str().to_string()).into_response()
        }
    }
}

/// Transport-level failure from the wasm `anki_net` bridge (no HTTP response).
#[cfg(target_arch = "wasm32")]
#[derive(Debug)]
pub struct TransportError {
    pub info: String,
    pub kind: crate::error::NetworkErrorKind,
}

#[cfg(target_arch = "wasm32")]
impl Display for TransportError {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.info)
    }
}

#[cfg(target_arch = "wasm32")]
impl Error for TransportError {}

#[cfg(target_arch = "wasm32")]
impl From<HttpError> for crate::error::AnkiError {
    fn from(err: HttpError) -> Self {
        use crate::error::AnkiError;
        use crate::error::NetworkError;
        use crate::error::NetworkErrorKind;
        use crate::error::SyncError;
        use crate::error::SyncErrorKind;

        if let Some(transport) = err
            .source
            .as_deref()
            .and_then(|source| source.downcast_ref::<TransportError>())
        {
            let kind = match transport.kind {
                NetworkErrorKind::Offline => NetworkErrorKind::Offline,
                NetworkErrorKind::Timeout => NetworkErrorKind::Timeout,
                NetworkErrorKind::ProxyAuth => NetworkErrorKind::ProxyAuth,
                NetworkErrorKind::Other => NetworkErrorKind::Other,
            };
            return AnkiError::NetworkError {
                source: NetworkError {
                    info: transport.info.clone(),
                    kind,
                },
            };
        }

        let info = format!("{err}");
        let sync_err = |kind| AnkiError::SyncError {
            source: SyncError {
                info: info.clone(),
                kind,
            },
        };
        match err.code {
            StatusCode::PROXY_AUTHENTICATION_REQUIRED => AnkiError::NetworkError {
                source: NetworkError {
                    info,
                    kind: NetworkErrorKind::ProxyAuth,
                },
            },
            StatusCode::CONFLICT => sync_err(SyncErrorKind::Conflict),
            StatusCode::FORBIDDEN | StatusCode::UNAUTHORIZED => sync_err(SyncErrorKind::AuthFailed),
            StatusCode::NOT_IMPLEMENTED => sync_err(SyncErrorKind::ClientTooOld),
            StatusCode::INTERNAL_SERVER_ERROR
            | StatusCode::BAD_GATEWAY
            | StatusCode::GATEWAY_TIMEOUT
            | StatusCode::SERVICE_UNAVAILABLE => sync_err(SyncErrorKind::ServerError),
            StatusCode::BAD_REQUEST => sync_err(SyncErrorKind::DatabaseCheckRequired),
            StatusCode::REQUEST_TIMEOUT => AnkiError::NetworkError {
                source: NetworkError {
                    info,
                    kind: NetworkErrorKind::Timeout,
                },
            },
            _ => AnkiError::NetworkError {
                source: NetworkError {
                    info,
                    kind: NetworkErrorKind::Other,
                },
            },
        }
    }
}

pub trait OrHttpErr {
    type Value;

    fn or_http_err(
        self,
        code: StatusCode,
        context: impl Into<String>,
    ) -> Result<Self::Value, HttpError>;

    fn or_bad_request(self, context: impl Into<String>) -> Result<Self::Value, HttpError>
    where
        Self: Sized,
    {
        self.or_http_err(StatusCode::BAD_REQUEST, context)
    }

    fn or_internal_err(self, context: impl Into<String>) -> Result<Self::Value, HttpError>
    where
        Self: Sized,
    {
        self.or_http_err(StatusCode::INTERNAL_SERVER_ERROR, context)
    }

    fn or_forbidden(self, context: impl Into<String>) -> Result<Self::Value, HttpError>
    where
        Self: Sized,
    {
        self.or_http_err(StatusCode::FORBIDDEN, context)
    }

    fn or_conflict(self, context: impl Into<String>) -> Result<Self::Value, HttpError>
    where
        Self: Sized,
    {
        self.or_http_err(StatusCode::CONFLICT, context)
    }

    fn or_not_found(self, context: impl Into<String>) -> Result<Self::Value, HttpError>
    where
        Self: Sized,
    {
        self.or_http_err(StatusCode::NOT_FOUND, context)
    }

    fn or_permanent_redirect(self, context: impl Into<String>) -> Result<Self::Value, HttpError>
    where
        Self: Sized,
    {
        self.or_http_err(StatusCode::PERMANENT_REDIRECT, context)
    }
}

impl<T, E> OrHttpErr for Result<T, E>
where
    E: Into<Box<dyn Error + Send + Sync + 'static>>,
{
    type Value = T;

    fn or_http_err(
        self,
        code: StatusCode,
        context: impl Into<String>,
    ) -> Result<Self::Value, HttpError> {
        self.map_err(|err| HttpError {
            code,
            context: context.into(),
            source: Some(err.into()),
        })
    }
}

impl<T> OrHttpErr for Option<T> {
    type Value = T;

    fn or_http_err(
        self,
        code: StatusCode,
        context: impl Into<String>,
    ) -> Result<Self::Value, HttpError> {
        self.ok_or_else(|| HttpError {
            code,
            context: context.into(),
            source: None,
        })
    }
}
