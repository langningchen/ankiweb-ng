// Copyright: Anki Software, LLC and contributors
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

pub mod client;
#[cfg(not(target_arch = "wasm32"))]
pub mod server;
