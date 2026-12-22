//! Parity harness: reads one JSON object per line on stdin and prints one
//! JSON result per line. Each vector has `op` and `args`; the harness runs
//! the Rust core and reports the outcome. The Node side computes the same
//! vectors with the TypeScript implementation and diffs the two.

use feverdream_core::{address, crypto, data_keys, doh, filters, scoring, shields, settings};
use serde_json::{json, Value};
use std::io::{BufRead, Write};

fn main() {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() { continue; }
        let result = handle(&line);
        let _ = writeln!(out, "{result}");
        let _ = out.flush();
    }
}

fn handle(line: &str) -> String {
    let Ok(v) = serde_json::from_str::<Value>(line) else {
        return json!({ "error": "bad json" }).to_string();
    };
    let op = v.get("op").and_then(Value::as_str).unwrap_or("");
    let args = v.get("args").cloned().unwrap_or(Value::Null);
    let s = |i: usize| args.get(i).and_then(Value::as_str).unwrap_or("");
    let result: Value = match op {
        "is_blocked_nav" => json!(feverdream_core::is_blocked_nav(s(0))),
        "security_for_url" => json!(format!("{:?}", feverdream_core::security_for_url(s(0))).to_lowercase()),
        "is_external_protocol" => json!(feverdream_core::is_external_protocol(s(0))),
        "resolve_doh_url" => json!(doh::resolve_doh_url(s(0))),
        "is_public_https_url" => json!(filters::is_public_https_url(s(0))),
        "count_rules" => json!(filters::count_rules(s(0))),
        "is_safe_rel_path" => json!(feverdream_core::mods::is_safe_rel_path(s(0))),
        "is_valid_mod_id" => json!(feverdream_core::mods::is_valid_mod_id(s(0))),
        "is_valid_mod_version" => json!(feverdream_core::mods::is_valid_mod_version(s(0))),
        "is_safe_theme_value" => json!(feverdream_core::mods::is_safe_theme_value(s(0))),
        "history_key" => json!(data_keys::history_key(s(0))),
        "bookmark_key" => json!(data_keys::bookmark_key(s(0))),
        "clean_sidebar_url" => json!(data_keys::clean_sidebar_url(s(0))),
        "slugify" => json!(data_keys::slugify(s(0))),
        "decode_entities" => json!(data_keys::decode_entities(s(0))),
        "escape_html" => json!(data_keys::escape_html(s(0))),
        "looks_like_url" => json!(address::looks_like_url(s(0))),
        "valid_authority" => json!(address::valid_authority(s(0))),
        "has_scheme" => json!(address::has_scheme(s(0))),
        "domain_of" => json!(scoring::domain_of(s(0))),
        "fuzzy_score" => json!(scoring::fuzzy_score(s(0), s(1))),
        "map_resource_type" => json!(shields::map_resource_type(Some(s(0)))),
        "normalize_origin" => json!(shields::normalize_origin(Some(s(0)))),
        "is_same_site" => json!(shields::is_same_site(s(0), s(1))),
        "safe_page_url" => json!(settings::safe_page_url(Some(s(0)), s(1), false)),
        "clamp" => json!(settings::clamp(Some(args.get(0).and_then(Value::as_f64).unwrap_or(0.0)), args.get(1).and_then(Value::as_f64).unwrap_or(0.0), args.get(2).and_then(Value::as_f64).unwrap_or(0.0), args.get(3).and_then(Value::as_f64).unwrap_or(0.0), args.get(4).and_then(Value::as_bool).unwrap_or(false))),
        "is_corruption_error" => json!(feverdream_core::db_safety::is_corruption_error(args.get(0).and_then(Value::as_i64), args.get(1).and_then(Value::as_str))),
        "sanitize_download_name" => json!(feverdream_core::download::sanitize_download_name(s(0))),
        "is_askable" => json!(feverdream_core::permissions::is_askable(s(0))),
        "permission_label" => json!(feverdream_core::permissions::permission_label(s(0))),
        "base32_encode" => json!(crypto::base32_encode(&hex_decode(s(0)))),
        "base32_decode" => json!(crypto::base32_decode(s(0)).ok().map(|b| hex_encode(&b))),
        "recovery_checksum" => json!(crypto::recovery_checksum(&hex_decode(s(0)))),
        "merge_bundles" => {
            let parse = |v: Value| -> Vec<feverdream_core::sync_merge::SyncRecord> {
                let mut out = Vec::new();
                for r in v.as_array().cloned().unwrap_or_default() {
                    out.push(feverdream_core::sync_merge::SyncRecord {
                        id: r.get("id").and_then(Value::as_str).unwrap_or("").into(),
                        collection: r.get("collection").and_then(Value::as_str).unwrap_or("").into(),
                        record_id: r.get("recordId").and_then(Value::as_str).unwrap_or("").into(),
                        version: r.get("version").and_then(Value::as_i64).unwrap_or(1),
                        updated_at: r.get("updatedAt").and_then(Value::as_i64).unwrap_or(0),
                        deleted: r.get("deleted").and_then(Value::as_bool).unwrap_or(false),
                        clock: r.get("clock").and_then(Value::as_object).map(|m| {
                            m.iter().filter_map(|(k, v)| v.as_i64().map(|n| (k.clone(), n))).collect()
                        }).unwrap_or_default(),
                        ciphertext: r.get("ciphertext").and_then(Value::as_str).unwrap_or("").into(),
                    });
                }
                out
            };
            let local = parse(args.get(0).cloned().unwrap_or(Value::Array(vec![])));
            let remote = parse(args.get(1).cloned().unwrap_or(Value::Array(vec![])));
            let merged = feverdream_core::sync_merge::merge_bundles(&local, &remote);
            json!(merged.iter().map(|r| json!({
                "id": r.id, "collection": r.collection, "recordId": r.record_id,
                "version": r.version, "updatedAt": r.updated_at, "deleted": r.deleted,
                "ciphertext": r.ciphertext,
            })).collect::<Vec<_>>())
        }
        "prune_tombstones" => {
            let now = args.get(1).and_then(Value::as_i64).unwrap_or(0);
            let retention = args.get(2).and_then(Value::as_i64).unwrap_or(feverdream_core::sync_merge::TOMBSTONE_RETENTION_MS);
            let records: Vec<feverdream_core::sync_merge::SyncRecord> = args.get(0).and_then(Value::as_array).map(|arr| {
                arr.iter().map(|r| feverdream_core::sync_merge::SyncRecord {
                    id: r.get("id").and_then(Value::as_str).unwrap_or("").into(),
                    collection: r.get("collection").and_then(Value::as_str).unwrap_or("").into(),
                    record_id: r.get("recordId").and_then(Value::as_str).unwrap_or("").into(),
                    version: r.get("version").and_then(Value::as_i64).unwrap_or(1),
                    updated_at: r.get("updatedAt").and_then(Value::as_i64).unwrap_or(0),
                    deleted: r.get("deleted").and_then(Value::as_bool).unwrap_or(false),
                    clock: r.get("clock").and_then(Value::as_object).map(|m| {
                        m.iter().filter_map(|(k, v)| v.as_i64().map(|n| (k.clone(), n))).collect()
                    }).unwrap_or_default(),
                    ciphertext: r.get("ciphertext").and_then(Value::as_str).unwrap_or("").into(),
                }).collect()
            }).unwrap_or_default();
            let kept = feverdream_core::sync_merge::prune_tombstones(&records, now, retention);
            json!(kept.iter().map(|r| r.id.clone()).collect::<Vec<_>>())
        }
        _ => json!({ "error": format!("unknown op {op}") }),
    };
    json!({ "op": op, "result": result }).to_string()
}

fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hex_decode(hex: &str) -> Vec<u8> {
    (0..hex.len()).step_by(2)
        .filter_map(|i| u8::from_str_radix(&hex[i..i + 2], 16).ok())
        .collect()
}
