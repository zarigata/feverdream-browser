//! N-API binding for `feverdream-core`. Optional at runtime: the desktop
//! app falls back to the TypeScript implementations when the addon is not
//! built. Every function here is a pure pass-through of the Rust core.

use feverdream_core::{address, crypto, data_keys, doh, scoring, sync_merge, Security};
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

/// Validate a sync bundle JSON document (feverdream-core::validate_bundle_value).
/// Returns the canonicalized bundle JSON, or an error.
#[napi]
pub fn validate_bundle(json: String) -> Result<String> {
    let value: serde_json::Value = serde_json::from_str(&json)
        .map_err(|e| napi::Error::from_reason(format!("Invalid bundle: malformed JSON: {e}")))?;
    let bundle = sync_merge::validate_bundle_value(&value)
        .map_err(|e| napi::Error::from_reason(e))?;
    serde_json::to_string(&serde_json::json!({
        "schemaVersion": bundle.schema_version,
        "deviceId": bundle.device_id,
        "deviceName": bundle.device_name,
        "generatedAt": bundle.generated_at,
        "records": bundle.records.iter().map(record_json).collect::<Vec<_>>(),
        "tombstones": bundle.tombstones.iter().map(|t| serde_json::json!({
            "collection": t.collection, "recordId": t.record_id, "clock": t.clock, "deletedAt": t.deleted_at,
        })).collect::<Vec<_>>(),
    })).map_err(|e| napi::Error::from_reason(e.to_string()))
}

fn record_json(r: &sync_merge::SyncRecord) -> serde_json::Value {
    serde_json::json!({
        "id": r.id, "collection": r.collection, "recordId": r.record_id,
        "version": r.version, "updatedAt": r.updated_at, "deleted": r.deleted,
        "clock": r.clock, "ciphertext": r.ciphertext,
    })
}

fn record_from_json(v: &serde_json::Value) -> Result<sync_merge::SyncRecord> {
    let obj = v.as_object().ok_or_else(|| napi::Error::from_reason("record must be an object"))?;
    let get_str = |k: &str| obj.get(k).and_then(serde_json::Value::as_str).map(str::to_string);
    let get_i64 = |k: &str| obj.get(k).and_then(serde_json::Value::as_i64);
    let clock = obj.get("clock").and_then(serde_json::Value::as_object)
        .map(|m| m.iter().filter_map(|(k, v)| v.as_i64().map(|n| (k.clone(), n))).collect())
        .unwrap_or_default();
    Ok(sync_merge::SyncRecord {
        id: get_str("id").ok_or_else(|| napi::Error::from_reason("missing id"))?,
        collection: get_str("collection").ok_or_else(|| napi::Error::from_reason("missing collection"))?,
        record_id: get_str("recordId").ok_or_else(|| napi::Error::from_reason("missing recordId"))?,
        version: get_i64("version").unwrap_or(1),
        updated_at: get_i64("updatedAt").unwrap_or(0),
        deleted: obj.get("deleted").and_then(serde_json::Value::as_bool).unwrap_or(false),
        clock,
        ciphertext: get_str("ciphertext").unwrap_or_default(),
    })
}

/// Merge a decoded remote bundle (JSON) into local records (JSON array).
/// Returns `{"merged": [...], "changed": bool}`.
#[napi]
pub fn merge_bundle_into_local(local_json: String, bundle_json: String) -> Result<String> {
    let local: Vec<serde_json::Value> = serde_json::from_str(&local_json)
        .map_err(|e| napi::Error::from_reason(format!("local records malformed: {e}")))?;
    let local: Vec<sync_merge::SyncRecord> = local.iter().map(record_from_json).collect::<Result<_>>()?;
    let bundle_value: serde_json::Value = serde_json::from_str(&bundle_json)
        .map_err(|e| napi::Error::from_reason(format!("Invalid bundle: malformed JSON: {e}")))?;
    let bundle = sync_merge::validate_bundle_value(&bundle_value)
        .map_err(|e| napi::Error::from_reason(e))?;
    let (merged, changed) = sync_merge::merge_bundle_into_local(&local, &bundle);
    serde_json::to_string(&serde_json::json!({
        "merged": merged.iter().map(record_json).collect::<Vec<_>>(),
        "changed": changed,
    })).map_err(|e| napi::Error::from_reason(e.to_string()))
}

fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hex_decode(hex: &str) -> Vec<u8> {
    (0..hex.len()).step_by(2)
        .filter_map(|i| u8::from_str_radix(&hex[i..i + 2], 16).ok())
        .collect()
}
