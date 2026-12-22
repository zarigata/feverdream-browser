//! N-API binding for `feverdream-core`. Optional at runtime: the desktop
//! app falls back to the TypeScript implementations when the addon is not
//! built. Every function here is a pure pass-through of the Rust core.

use feverdream_core::{address, crypto, data_keys, doh, scoring, Security};
use napi::Result;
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

#[napi]
pub fn validate_kdf_params(
    algorithm: String,
    memory_kib: i64,
    iterations: i64,
    parallelism: i64,
    hash_length: i64,
    salt_b64: String,
) -> Result<String> {
    let params = crypto::KdfParams {
        algorithm, memory_kib, iterations, parallelism, hash_length, salt_b64,
    };
    crypto::validate_kdf_params(&params).map(|()| "ok".into())
        .map_err(|e| napi::Error::from_reason(e))
}

#[napi]
pub fn unique_download_path(dir: String, filename: String, existing: Vec<String>, now_ms: i64) -> String {
    let mut stamp: i64 = 0;
    feverdream_core::download::unique_download_path(&dir, &filename, |candidate| {
        existing.iter().any(|e| e == candidate)
    }, now_ms, &mut stamp)
}

#[napi]
pub fn base32_encode(hex: String) -> String {
    crypto::base32_encode(&hex_decode(&hex))
}

#[napi]
pub fn base32_decode(input: String) -> Result<String> {
    crypto::base32_decode(&input)
        .map(|bytes| hex_encode(&bytes))
        .map_err(|e| napi::Error::from_reason(e))
}

fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hex_decode(hex: &str) -> Vec<u8> {
    (0..hex.len()).step_by(2)
        .filter_map(|i| u8::from_str_radix(&hex[i..i + 2], 16).ok())
        .collect()
}
