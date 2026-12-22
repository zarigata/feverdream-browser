//! N-API binding for `feverdream-core`. Optional at runtime: the desktop
//! app falls back to the TypeScript implementations when the addon is not
//! built. Every function here is a pure pass-through of the Rust core.

use feverdream_core::{address, data_keys, doh, scoring, Security};
use napi_derive::napi;

#[napi]
pub fn is_blocked_nav(url: String) -> bool {
    feverdream_core::is_blocked_nav(&url)
}

#[napi]
pub fn security_for_url(url: String) -> String {
    match feverdream_core::security_for_url(&url) {
        Security::Secure => "secure".into(),
        Security::Insecure => "insecure".into(),
        Security::Internal => "internal".into(),
        Security::Unknown => "unknown".into(),
    }
}

#[napi]
pub fn looks_like_url(input: String) -> bool {
    address::looks_like_url(&input)
}

#[napi]
pub fn domain_of(url: String) -> String {
    scoring::domain_of(&url)
}

#[napi]
pub fn history_key(raw: String) -> Option<String> {
    data_keys::history_key(&raw)
}

#[napi]
pub fn resolve_doh_url(provider: String) -> Option<String> {
    doh::resolve_doh_url(&provider)
}

#[napi]
pub fn sanitize_download_name(filename: String) -> String {
    feverdream_core::download::sanitize_download_name(&filename)
}

#[napi]
pub fn count_rules(text: String) -> u32 {
    feverdream_core::filters::count_rules(&text) as u32
}
