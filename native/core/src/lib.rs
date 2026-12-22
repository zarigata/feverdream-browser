//! N-API binding for `feverdream-core`. Optional at runtime: the desktop
//! app falls back to the TypeScript implementations when the addon is not
//! built. Every function here is a pure pass-through of the Rust core.

use feverdream_core::{address, crypto, data_keys, doh, kdf, scoring, seal, sync_merge, Security};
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
pub fn fuzzy_score(query: String, text: String) -> f64 {
    scoring::fuzzy_score(&query, &text)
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
pub fn doh_provider_id(provider: String) -> Option<String> {
    doh::doh_provider_id(&provider).map(str::to_string)
}

#[napi]
pub fn is_public_https_url(value: String) -> bool {
    feverdream_core::filters::is_public_https_url(&value)
}

#[napi]
pub fn declares_oversize(content_length: Option<String>) -> bool {
    feverdream_core::filters::declares_oversize(content_length.as_deref())
}

#[napi]
pub fn sanitize_list_id(id: String) -> String {
    feverdream_core::filters::sanitize_list_id(&id)
}

#[napi]
pub fn normalize_entry_name(raw: String) -> String {
    feverdream_core::mods::normalize_entry_name(&raw)
}

#[napi]
pub fn is_safe_rel_path(rel: String) -> bool {
    feverdream_core::mods::is_safe_rel_path(&rel)
}

#[napi]
pub fn is_safe_theme_value(value: String) -> bool {
    feverdream_core::mods::is_safe_theme_value(&value)
}

#[napi]
pub fn is_valid_mod_id(id: String) -> bool {
    feverdream_core::mods::is_valid_mod_id(&id)
}

#[napi]
pub fn is_valid_mod_version(version: String) -> bool {
    feverdream_core::mods::is_valid_mod_version(&version)
}

#[napi]
pub fn is_valid_theme_key(key: String) -> bool {
    feverdream_core::mods::is_valid_theme_key(&key)
}

#[napi]
pub fn map_resource_type(type_: Option<String>) -> String {
    feverdream_core::shields::map_resource_type(type_.as_deref()).into()
}

#[napi]
pub fn normalize_origin(input: Option<String>) -> String {
    feverdream_core::shields::normalize_origin(input.as_deref())
}

#[napi]
pub fn is_same_site(a: String, b: String) -> bool {
    feverdream_core::shields::is_same_site(&a, &b)
}

#[napi]
pub fn categorize(meta_category_key: Option<String>, meta_category_name: Option<String>, filter_text: String, request_type: String) -> String {
    match feverdream_core::shields::categorize(
        meta_category_key.as_deref(),
        meta_category_name.as_deref(),
        &filter_text,
        &request_type,
    ) {
        feverdream_core::shields::ShieldCategory::Ads => "ads".into(),
        feverdream_core::shields::ShieldCategory::Trackers => "trackers".into(),
        feverdream_core::shields::ShieldCategory::Scripts => "scripts".into(),
    }
}

#[napi]
pub fn clamp_setting(value: Option<f64>, min: f64, max: f64, fallback: f64, integer: bool) -> f64 {
    feverdream_core::settings::clamp(value, min, max, fallback, integer)
}

#[napi]
pub fn safe_page_url_setting(value: Option<String>, fallback: String, allow_empty: bool) -> String {
    feverdream_core::settings::safe_page_url(value.as_deref(), &fallback, allow_empty)
}

#[napi]
pub fn bound_custom_css_setting(css: String) -> String {
    feverdream_core::settings::bound_custom_css(&css)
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

fn decode_hex(hex: &str) -> Result<Vec<u8>> {
    if hex.len() % 2 != 0 { return Err(napi::Error::from_reason("hex string must be even-length")); }
    let bytes: Result<Vec<u8>> = (0..hex.len()).step_by(2).map(|i| {
        u8::from_str_radix(&hex[i..i + 2], 16).map_err(|e| napi::Error::from_reason(e.to_string()))
    }).collect();
    bytes
}

fn encode_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Derive a master key with Argon2id (NFKC-normalized password). Hex inputs
/// for key material, base64 salt. Returns hex key.
#[napi]
pub fn derive_master_key(
    password: String,
    algorithm: String,
    memory_kib: i64,
    iterations: i64,
    parallelism: i64,
    hash_length: i64,
    salt_b64: String,
) -> Result<String> {
    let params = crypto::KdfParams { algorithm, memory_kib, iterations, parallelism, hash_length, salt_b64 };
    kdf::derive_master_key(&password, &params)
        .map(|b| encode_hex(&b))
        .map_err(|e| napi::Error::from_reason(e))
}

/// Seal a UTF-8 string with AES-256-GCM and return the `FD1.iv.ct.tag` envelope.
#[napi]
pub fn seal_string(key_hex: String, plaintext: String, aad: String, nonce_hex: String) -> Result<String> {
    let key = decode_hex(&key_hex)?;
    let nonce_bytes = decode_hex(&nonce_hex)?;
    let mut nonce = [0u8; seal::NONCE_LEN];
    nonce.copy_from_slice(&nonce_bytes);
    seal::seal_string(&key, &plaintext, &aad, &nonce).map_err(|e| napi::Error::from_reason(e))
}

/// Open an `FD1.iv.ct.tag` envelope with AES-256-GCM.
#[napi]
pub fn open_string(key_hex: String, envelope: String, aad: String) -> Result<String> {
    let key = decode_hex(&key_hex)?;
    seal::open_string(&key, &envelope, &aad).map_err(|e| napi::Error::from_reason(e))
}

/// Derive a KEK (hex) for `vaultId` via HKDF-SHA256.
#[napi]
pub fn derive_kek(master_key_hex: String, vault_id: String) -> Result<String> {
    let key = decode_hex(&master_key_hex)?;
    Ok(encode_hex(&seal::derive_kek(&key, &vault_id)))
}

/// Derive the auth proof (hex) for `vaultId` via HKDF-SHA256.
#[napi]
pub fn derive_auth_proof(master_key_hex: String, vault_id: String) -> Result<String> {
    let key = decode_hex(&master_key_hex)?;
    Ok(seal::derive_auth_proof(&key, &vault_id))
}

/// Unwrap a VEK from its JSON envelope (`v`, `alg`, `iv`, `ct`, `tag`)
/// using a hex master key and vault id. Returns the VEK as hex.
#[napi]
pub fn unwrap_vek(envelope_json: String, master_key_hex: String, vault_id: String) -> Result<String> {
    let v: serde_json::Value = serde_json::from_str(&envelope_json)
        .map_err(|e| napi::Error::from_reason(format!("invalid envelope JSON: {e}")))?;
    let get = |k: &str| v.get(k).and_then(serde_json::Value::as_str)
        .ok_or_else(|| napi::Error::from_reason(format!("missing envelope field: {k}"))).map(str::to_string);
    let env = seal::Envelope {
        v: v.get("v").and_then(serde_json::Value::as_u64).unwrap_or(0) as u32,
        alg: get("alg")?,
        iv: get("iv")?,
        ct: get("ct")?,
        tag: get("tag")?,
    };
    let key = decode_hex(&master_key_hex)?;
    seal::unwrap_vek(&env, &key, &vault_id)
        .map(|b| encode_hex(&b))
        .map_err(|e| napi::Error::from_reason(e))
}

/// Parse and validate a recovery code, returning the 32-byte secret as hex.
#[napi]
pub fn parse_recovery_code(code: String) -> Result<String> {
    crypto::parse_recovery_code(&code)
        .map(|b| encode_hex(&b))
        .map_err(|e| napi::Error::from_reason(e))
}

/// Open an `FD1.iv.ct.tag` envelope as raw bytes, returning plaintext hex.
#[napi]
pub fn open_bytes_hex(key_hex: String, envelope: String, aad: String) -> Result<String> {
    let parts: Vec<&str> = envelope.split('.').collect();
    if parts.len() != 4 || parts[0] != crypto::ENVELOPE_PREFIX {
        return Err(napi::Error::from_reason("unsupported envelope"));
    }
    let env = seal::Envelope {
        v: crypto::CRYPTO_VERSION,
        alg: "A256GCM".into(),
        iv: parts[1].into(),
        ct: parts[2].into(),
        tag: parts[3].into(),
    };
    let key = decode_hex(&key_hex)?;
    seal::open_bytes(&key, &env, &aad)
        .map(|b| encode_hex(&b))
        .map_err(|e| napi::Error::from_reason(e))
}

/// Format a hex secret as a recovery code (56 base32 chars, 4-char groups).
#[napi]
pub fn format_recovery_code(secret_hex: String) -> Result<String> {
    let secret = decode_hex(&secret_hex)?;
    Ok(crypto::format_recovery_code(&secret))
}

/// Wrap a hex VEK with the KEK derived from a hex master key. Returns the
/// JSON envelope (`v`, `alg`, `iv`, `ct`, `tag`).
#[napi]
pub fn wrap_vek(vek_hex: String, master_key_hex: String, vault_id: String, nonce_hex: String) -> Result<String> {
    let vek = decode_hex(&vek_hex)?;
    let key = decode_hex(&master_key_hex)?;
    let nonce_bytes = decode_hex(&nonce_hex)?;
    let mut nonce = [0u8; seal::NONCE_LEN];
    nonce.copy_from_slice(&nonce_bytes);
    seal::wrap_vek(&vek, &key, &vault_id, &nonce)
        .map(|env| serde_json::json!({
            "v": env.v, "alg": env.alg, "iv": env.iv, "ct": env.ct, "tag": env.tag,
        }).to_string())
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
