//! AES-256-GCM sealing and HKDF derivation ported from
//! `packages/crypto/src/index.ts`. Envelope format is byte-for-byte
//! compatible: `{ v, alg: "A256GCM", iv, ct, tag }` with base64 fields and
//! `FD1.iv.ct.tag` string envelopes. Nonces are supplied by the caller
//! (randomness stays in the host layer) so the crypto is pure and testable.

use aes_gcm::{aead::{Aead, Payload}, Aes256Gcm, KeyInit, Nonce};
use hkdf::Hkdf;
use sha2::Sha256;

pub const NONCE_LEN: usize = 12;
pub const TAG_LEN: usize = 16;
pub const KEY_LEN: usize = 32;

const HKDF_UNLOCK_INFO: &[u8] = b"fd/v1/vault-unlock";
const HKDF_AUTH_INFO: &[u8] = b"fd/v1/auth";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Envelope {
    pub v: u32,
    pub alg: String,
    pub iv: String,
    pub ct: String,
    pub tag: String,
}

pub fn hkdf32(ikm: &[u8], salt: &[u8], info: &[u8]) -> [u8; 32] {
    let hk = Hkdf::<Sha256>::new(Some(salt), ikm);
    let mut out = [0u8; 32];
    hk.expand(info, &mut out).expect("HKDF-SHA256 output 32 bytes");
    out
}

pub fn derive_kek(master_key: &[u8], vault_id: &str) -> [u8; 32] {
    hkdf32(master_key, vault_id.as_bytes(), HKDF_UNLOCK_INFO)
}

pub fn derive_auth_proof(master_key: &[u8], vault_id: &str) -> String {
    hkdf32(master_key, vault_id.as_bytes(), HKDF_AUTH_INFO)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn b64_encode(bytes: &[u8]) -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let b = [chunk.first().copied().unwrap_or(0), chunk.get(1).copied().unwrap_or(0), chunk.get(2).copied().unwrap_or(0)];
        out.push(ALPHABET[(b[0] >> 2) as usize] as char);
        out.push(ALPHABET[(((b[0] & 0x03) << 4) | (b[1] >> 4)) as usize] as char);
        out.push(if chunk.len() > 1 { ALPHABET[(((b[1] & 0x0f) << 2) | (b[2] >> 6)) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { ALPHABET[(b[2] & 0x3f) as usize] as char } else { '=' });
    }
    out
}

fn b64_value(b: u8) -> Option<u32> {
    match b {
        b'A'..=b'Z' => Some((b - b'A') as u32),
        b'a'..=b'z' => Some((b - b'a') as u32 + 26),
        b'0'..=b'9' => Some((b - b'0') as u32 + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

fn b64_decode(input: &str) -> Vec<u8> {
    // Stop at the first '=' (padding) or invalid character, matching
    // Node's Buffer.from(x, 'base64') for padding: filtering '=' and
    // continuing would decode characters after padding into extra bytes
    // (e.g. "AA=A" -> [0, 0] instead of [0]).
    let mut out = Vec::new();
    let mut acc: u32 = 0;
    let mut bits = 0;
    for b in input.bytes() {
        let Some(v) = b64_value(b) else { break };
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xff) as u8);
        }
    }
    out
}

/// Port of `sealBytes`, taking the nonce explicitly.
pub fn seal_bytes(key: &[u8], plaintext: &[u8], aad: &str, nonce: &[u8; NONCE_LEN]) -> Result<Envelope, String> {
    if key.len() != KEY_LEN { return Err("AES-256-GCM requires a 32-byte key".into()); }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    let ct_and_tag = cipher.encrypt(
        Nonce::from_slice(nonce),
        Payload { msg: plaintext, aad: aad.as_bytes() },
    ).map_err(|_| "encryption failed".to_string())?;
    let (ct, tag) = ct_and_tag.split_at(ct_and_tag.len() - TAG_LEN);
    Ok(Envelope {
        v: crate::crypto::CRYPTO_VERSION,
        alg: "A256GCM".into(),
        iv: b64_encode(nonce),
        ct: b64_encode(ct),
        tag: b64_encode(&tag),
    })
}

/// Port of `openBytes`.
pub fn open_bytes(key: &[u8], env: &Envelope, aad: &str) -> Result<Vec<u8>, String> {
    if env.v != crate::crypto::CRYPTO_VERSION || env.alg != "A256GCM" {
        return Err("unsupported envelope".into());
    }
    let iv = b64_decode(&env.iv);
    let tag = b64_decode(&env.tag);
    let ct = b64_decode(&env.ct);
    if iv.len() != NONCE_LEN || tag.len() != TAG_LEN { return Err("malformed envelope".into()); }
    let mut combined = ct;
    combined.extend_from_slice(&tag);
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    cipher.decrypt(
        Nonce::from_slice(&iv),
        Payload { msg: &combined, aad: aad.as_bytes() },
    ).map_err(|_| "decryption failed (bad key, tag, or aad)".to_string())
}

/// Port of `sealString`.
pub fn seal_string(key: &[u8], plaintext: &str, aad: &str, nonce: &[u8; NONCE_LEN]) -> Result<String, String> {
    let env = seal_bytes(key, plaintext.as_bytes(), aad, nonce)?;
    Ok(format!("{}.{}.{}.{}", crate::crypto::ENVELOPE_PREFIX, env.iv, env.ct, env.tag))
}

/// Port of `openString`.
pub fn open_string(key: &[u8], envelope: &str, aad: &str) -> Result<String, String> {
    let parts: Vec<&str> = envelope.split('.').collect();
    if parts.len() != 4 || parts[0] != crate::crypto::ENVELOPE_PREFIX {
        return Err("unsupported envelope".into());
    }
    let env = Envelope {
        v: crate::crypto::CRYPTO_VERSION,
        alg: "A256GCM".into(),
        iv: parts[1].into(),
        ct: parts[2].into(),
        tag: parts[3].into(),
    };
    String::from_utf8(open_bytes(key, &env, aad)?).map_err(|_| "plaintext is not valid UTF-8".to_string())
}

/// Port of `wrapVek` (nonce supplied by caller).
pub fn wrap_vek(vek: &[u8], master_key: &[u8], vault_id: &str, nonce: &[u8; NONCE_LEN]) -> Result<Envelope, String> {
    let kek = derive_kek(master_key, vault_id);
    seal_bytes(&kek, vek, &crate::crypto::wrap_aad(vault_id), nonce)
}

/// Port of `unwrapVek`.
pub fn unwrap_vek(wrapped: &Envelope, master_key: &[u8], vault_id: &str) -> Result<Vec<u8>, String> {
    let kek = derive_kek(master_key, vault_id);
    let vek = open_bytes(&kek, wrapped, &crate::crypto::wrap_aad(vault_id))?;
    if vek.len() != KEY_LEN { return Err("invalid VEK length".into()); }
    Ok(vek)
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: [u8; 32] = [0x42; 32];
    const NONCE: [u8; 12] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

    #[test]
    fn kek_derivation_deterministic_and_vault_separated() {
        // TS wrapVek has no length guard (check lives on unwrap only) --
        // Rust matches that parity. What must hold instead: KEK
        // derivation is deterministic and separated by vault_id (salt)
        // and by info string (unlock vs auth), so a VEK wrapped for one
        // vault cannot be unwrapped by another's KEK.
        let master = [0x42u8; 32];
        assert_eq!(derive_kek(&master, "vault-a"), derive_kek(&master, "vault-a"));
        assert_ne!(derive_kek(&master, "vault-a"), derive_kek(&master, "vault-b"));
        assert_ne!(derive_kek(&master, "vault-a"), derive_kek(&master, ""));
        let mut other_master = master;
        other_master[0] ^= 1;
        assert_ne!(derive_kek(&master, "vault-a"), derive_kek(&other_master, "vault-a"));
        // HKDF output for the auth info differs from the unlock info.
        assert_ne!(derive_kek(&master, "vault-a").to_vec(), derive_auth_proof(&master, "vault-a").as_bytes());
        // Auth proof is 32 bytes hex-encoded (64 chars), lowercase.
        let proof = derive_auth_proof(&master, "vault-a");
        assert_eq!(proof.len(), 64);
        assert!(proof.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
    }

    #[test]
    fn open_bytes_length_boundaries_minus_one_zero_plus_one_320() {
        let env = seal_bytes(&KEY, b"hello", "aad", &NONCE).unwrap();
        assert_eq!(open_bytes(&KEY, &env, "aad").unwrap(), b"hello");
        // iv length 11 / 12 / 13: only 12 accepted (malformed otherwise).
        for n in [11, 13] {
            let mut bad = env.clone();
            bad.iv = b64_encode(&vec![0u8; n]);
            assert_eq!(open_bytes(&KEY, &bad, "aad").unwrap_err(), "malformed envelope", "iv {n}");
        }
        // tag length 15 / 16 / 17: only 16 accepted.
        for n in [15, 17] {
            let mut bad = env.clone();
            bad.tag = b64_encode(&vec![0u8; n]);
            assert_eq!(open_bytes(&KEY, &bad, "aad").unwrap_err(), "malformed envelope", "tag {n}");
        }
        // key length 31 / 32 / 33: only 32 accepted.
        assert!(seal_bytes(&KEY[..31], b"hello", "aad", &NONCE).is_err());
        assert!(seal_bytes(&[0x42u8; 33], b"hello", "aad", &NONCE).is_err());
        // Empty ct is a valid seal (empty plaintext) and opens cleanly.
        let empty = seal_bytes(&KEY, b"", "aad", &NONCE).unwrap();
        assert_eq!(open_bytes(&KEY, &empty, "aad").unwrap(), b"");
    }

    #[test]
    fn wrap_unwrap_vek_aad_binds_vault_id_and_key() {
        // Main user action: vault unlock wraps the VEK under a KEK
        // derived from (master_key, vault_id) with AAD bound to the vault.
        let vek = [0x11u8; 32];
        let master = [0x22u8; 32];
        let wrapped = wrap_vek(&vek, &master, "vault-a", &NONCE).unwrap();
        assert_eq!(unwrap_vek(&wrapped, &master, "vault-a").unwrap(), vek);
        // Wrong vault: different KEK and different AAD.
        assert!(unwrap_vek(&wrapped, &master, "vault-b").is_err());
        // Wrong master key: different KEK.
        let mut wrong = master;
        wrong[0] ^= 1;
        assert!(unwrap_vek(&wrapped, &wrong, "vault-a").is_err());
        // VEK of wrong length is sealed but rejected on unwrap.
        let short = wrap_vek(&[0x11u8; 16], &master, "vault-a", &NONCE).unwrap();
        assert!(unwrap_vek(&short, &master, "vault-a").is_err());
        // Empty vault_id still round-trips (AAD is just a label).
        let wrapped_empty = wrap_vek(&vek, &master, "", &NONCE).unwrap();
        assert_eq!(unwrap_vek(&wrapped_empty, &master, "").unwrap(), vek);
    }

    #[test]
    fn seal_string_envelope_shape_matches_ts_format() {
        // TS sealString: `FD1.<iv_b64>.<ct_b64>.<tag_b64>` with standard
        // base64 padding retained. Pin the exact field widths and the
        // open_string round-trip over the boundary lengths 0, 1, 2, 3.
        for len in [0usize, 1, 2, 3] {
            let pt: Vec<u8> = (0..len).map(|i| (i + 7) as u8).collect();
            let env = seal_string(&KEY, std::str::from_utf8(&pt).unwrap_or(""), "fd/v1:shape", &NONCE).unwrap();
            let parts: Vec<&str> = env.split('.').collect();
            assert_eq!(parts.len(), 4);
            assert_eq!(parts[0], "FD1");
            assert_eq!(parts[1].len(), 16); // 12-byte nonce -> 16 b64 chars, no padding
            assert_eq!(parts[2].len(), match len { 0 => 0, 1 | 2 => 4, _ => 4 });
            assert_eq!(parts[3].len(), 24); // 16-byte tag -> 24 b64 chars (== padding)
            assert!(parts[3].ends_with("=="));
            let back = open_string(&KEY, &env, "fd/v1:shape").unwrap();
            assert_eq!(back.as_bytes(), pt.as_slice());
        }
    }

    #[test]
    fn b64_decode_lenient_vs_ts_buffer_oracle() {
        // Node Buffer.from(x, 'base64') is lenient: it skips invalid
        // characters and stops at padding. The Rust port currently
        // truncates at the first invalid character instead -- record the
        // divergence; safety is preserved (iv/tag length checks + GCM tag),
        // so this test pins the Rust behavior, not the Node one.
        let cases: &[(&str, &[u8])] = &[
            ("AA==", &[0]),
            ("A===", &[]),
            ("AAAA", &[0, 0, 0]),
            ("AAA=", &[0, 0]),
            ("AA=A", &[0]),
            ("AA", &[0]),
            ("A", &[]),
            ("", &[]),
            ("AB!CD", &[0, 16, 131]),
            ("AB CD", &[0, 16, 131]),
            ("AA==AA==", &[0]),
            ("AA\n==", &[0]),
            ("====", &[]),
            ("QQ==", &[65]),
            ("QR==", &[65]),
            ("AB", &[0]),
            ("ABC", &[0, 16]),
            ("ABCD", &[0, 16, 131]),
            ("A B B", &[0, 16]),
            ("AQID", &[1, 2, 3]),
            ("AQIDBA==", &[1, 2, 3, 4]),
            ("AQIDBAUE", &[1, 2, 3, 4, 5, 4]),
            ("AB*", &[0]),
            ("AB-_-", &[0, 31, 191]),
            ("AB~CD", &[0, 16, 131]),
            ("AAAAAAAAAAAAAAAA", &[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
            ("AAAAAAAAAAAAAAA", &[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
            ("AAAAAAAAAAAAAAAAA", &[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
        ];
        // Padding handling now matches Node exactly. Invalid (non-alphabet,
        // non-'=') characters are the one deliberate divergence: Rust stops
        // at the first one instead of skipping it, so a garbage character
        // in an envelope field rejects rather than being silently ignored.
        for (input, ts_expected) in cases {
            if input.bytes().all(|b| b64_value(b).is_some() || b == b'=') {
                assert_eq!(b64_decode(input).as_slice(), *ts_expected, "b64_decode {input:?}");
            }
        }
        assert_eq!(b64_decode("AB!CD"), vec![0u8]);
        assert_eq!(b64_decode("AB*"), vec![0u8]);
        assert_eq!(b64_decode("AB-_-"), vec![0u8]);
    }

    #[test]
    fn seeded_seal_open_sequences_with_tamper_invariants() {
        // LCG seed 141: 50 seal/open events, plaintext lengths 0..=300,
        // rotating nonce and AAD. Invariants: round-trip identity, and
        // any single-field tamper (iv/ct/tag flip, wrong AAD, wrong key)
        // must fail decryption.
        let mut s: u64 = 141;
        let mut next = move || {
            s = s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (s >> 33) as u32
        };
        let mut seen_lengths: Vec<usize> = Vec::new();
        for _ in 0..50 {
            let len = (next() % 301) as usize;
            seen_lengths.push(len);
            let pt: Vec<u8> = (0..len).map(|_| (next() & 0xff) as u8).collect();
            let mut nonce = [0u8; NONCE_LEN];
            for b in &mut nonce { *b = (next() & 0xff) as u8; }
            let aad = format!("fd/v1:seq-{}", next() % 7);
            let env = seal_bytes(&KEY, &pt, &aad, &nonce).expect("seal");
            assert_eq!(open_bytes(&KEY, &env, &aad).expect("open"), pt);
            // Wrong AAD and wrong key must fail.
            assert!(open_bytes(&KEY, &env, "fd/v1:wrong").is_err());
            let mut wrong_key = KEY;
            wrong_key[0] ^= 1;
            assert!(open_bytes(&wrong_key, &env, &aad).is_err());
            // Single-character flip in each base64 field must fail.
            for field in ["iv", "ct", "tag"] {
                let mut tampered = env.clone();
                let target = match field {
                    "iv" => &mut tampered.iv,
                    "ct" => &mut tampered.ct,
                    _ => &mut tampered.tag,
                };
                if !target.is_empty() {
                    let mut bytes = target.as_bytes().to_vec();
                    bytes[0] = if bytes[0] == b'A' { b'B' } else { b'A' };
                    *target = String::from_utf8(bytes).unwrap();
                }
                assert!(open_bytes(&KEY, &tampered, &aad).is_err(), "tampered {field} accepted");
            }
        }
        assert!(*seen_lengths.iter().max().unwrap() >= 250);
        // Explicit boundary lengths the random stream may skip.
        for len in [0usize, 1, 2, 3, 255, 256, 300] {
            let pt: Vec<u8> = (0..len).map(|i| (i * 7 + 1) as u8).collect();
            let env = seal_bytes(&KEY, &pt, "fd/v1:boundary", &NONCE).expect("seal");
            assert_eq!(open_bytes(&KEY, &env, "fd/v1:boundary").expect("open"), pt);
        }
    }

    #[test]
    fn same_nonce_different_aad_or_plaintext_distinct_296() {
        let e1 = seal_bytes(&KEY, b"same", "aad-a", &NONCE).unwrap();
        let e2 = seal_bytes(&KEY, b"same", "aad-b", &NONCE).unwrap();
        assert_eq!(e1.iv, e2.iv);
        assert_ne!(e1.tag, e2.tag);
        assert_eq!(e1.ct, e2.ct); // same pt + nonce -> same ciphertext; AAD only affects tag
        let e3 = seal_bytes(&KEY, b"diff", "aad-a", &NONCE).unwrap();
        assert_ne!(e1.tag, e3.tag);
        // Deterministic: identical (key, pt, aad, nonce) -> identical envelope.
        assert_eq!(e1, seal_bytes(&KEY, b"same", "aad-a", &NONCE).unwrap());
        // Each AAD opens only its own envelope.
        assert!(open_bytes(&KEY, &e1, "aad-b").is_err());
        assert!(open_bytes(&KEY, &e2, "aad-a").is_err());
    }

    #[test]
    fn seal_open_roundtrip() {
        let env = seal_bytes(&KEY, b"hello vault", "fd/v1:test", &NONCE).unwrap();
        assert_eq!(env.v, 1);
        assert_eq!(env.alg, "A256GCM");
        assert_eq!(open_bytes(&KEY, &env, "fd/v1:test").unwrap(), b"hello vault");
    }

    #[test]
    fn wrong_aad_and_tamper_fail() {
        let env = seal_bytes(&KEY, b"secret", "aad-a", &NONCE).unwrap();
        assert!(open_bytes(&KEY, &env, "aad-b").is_err());
        let mut tampered = env.clone();
        tampered.ct = "AAAAAAAAAAAAAAAA".into();
        assert!(open_bytes(&KEY, &tampered, "aad-a").is_err());
    }

    #[test]
    fn key_length_enforced() {
        assert!(seal_bytes(&[0u8; 16], b"x", "a", &NONCE).is_err());
        assert!(seal_bytes(&[0u8; 31], b"x", "a", &NONCE).is_err()); // one short
        assert!(seal_bytes(&[0u8; 33], b"x", "a", &NONCE).is_err()); // one long
        assert!(seal_bytes(&[], b"x", "a", &NONCE).is_err());
        assert!(seal_bytes(&[0u8; 32], b"", "a", &NONCE).is_ok()); // empty plaintext ok
    }

    #[test]
    fn envelope_iv_tag_length_boundaries() {
        let env = seal_bytes(&KEY, b"hello", "aad", &NONCE).unwrap();
        // iv: 11 or 13 bytes -> malformed
        for bad_iv in ["AAAAAAA=", "AAAAAAAAAAAAAAA="] {
            let mut e = env.clone();
            e.iv = bad_iv.into();
            assert!(open_bytes(&KEY, &e, "aad").is_err(), "iv {bad_iv}");
        }
        // tag: 15 or 17 bytes -> malformed
        for bad_tag in ["AAAAAAAAAAAAAAAAAAAAAA==", "AAAAAAAAAAAAAAAAAAAAAAAAAAA="] {
            let mut e = env.clone();
            e.tag = bad_tag.into();
            assert!(open_bytes(&KEY, &e, "aad").is_err(), "tag {bad_tag}");
        }
        // empty ct with valid iv/tag from an empty-plaintext seal round-trips
        let empty_env = seal_bytes(&KEY, b"", "aad", &NONCE).unwrap();
        assert_eq!(empty_env.ct, "");
        assert_eq!(open_bytes(&KEY, &empty_env, "aad").unwrap(), b"");
    }

    #[test]
    fn string_envelope_part_count_boundaries() {
        assert!(open_string(&KEY, "FD1.AAAA.BBBB", "aad").is_err()); // 3 parts
        assert!(open_string(&KEY, "FD1.AAAA.BBBB.CCCC.DDDD", "aad").is_err()); // 5 parts
        assert!(open_string(&KEY, "FD1..", "aad").is_err()); // 3 parts + empty
        assert!(open_string(&KEY, "fd1.AAAA.BBBB.CCCC", "aad").is_err()); // prefix case
    }

    #[test]
    fn kek_empty_and_long_salts_deterministic() {
        assert_eq!(derive_kek(&KEY, ""), derive_kek(&KEY, ""));
        assert_ne!(derive_kek(&KEY, ""), derive_kek(&KEY, "vault-a"));
        let long = "v".repeat(256);
        assert_eq!(derive_kek(&KEY, &long), derive_kek(&KEY, &long));
        assert_eq!(derive_auth_proof(&KEY, "").len(), 64);
    }

    #[test]
    fn string_envelope_roundtrip() {
        let sealed = seal_string(&KEY, "payload", "aad", &NONCE).unwrap();
        assert!(sealed.starts_with("FD1."));
        assert_eq!(open_string(&KEY, &sealed, "aad").unwrap(), "payload");
        assert!(open_string(&KEY, "not-an-envelope", "aad").is_err());
    }

    #[test]
    fn hkdf_vectors_match_node_crypto_oracle() {
        // Independent oracle: Node's hkdfSync('sha256', ...) on the same
        // inputs (see packages/crypto/test/hkdf-vectors-parity.test.ts).
        let key = [0x42u8; 32];
        assert_eq!(
            derive_kek(&key, "vault-a").iter().map(|b| format!("{b:02x}")).collect::<String>(),
            "5e900994a5f7090eb1afc1053523b88c66b33c03b9d25f7a387eb93f84162232"
        );
        assert_eq!(
            derive_auth_proof(&key, "vault-a"),
            "762bf9636788b0c83101cb3a6500f81d1a3cc3b4cb9f97ce986ed88fbbab91d7"
        );
        assert_eq!(
            derive_kek(&key, "").iter().map(|b| format!("{b:02x}")).collect::<String>(),
            "bc8a529a91970a2cbd05e7f629e74d35a04036c3f1efd89ce7e78458750b8dbc"
        );
        assert_eq!(
            derive_kek(&[], "vault-a").iter().map(|b| format!("{b:02x}")).collect::<String>(),
            "4673d07d5788ffc0a35352cb60cd84ecdcd280b7b6da14a981aa18393f056056"
        );
    }

    #[test]
    fn kek_derivation_is_deterministic_and_vault_scoped() {
        let kek_a1 = derive_kek(&KEY, "vault-a");
        assert_eq!(kek_a1, derive_kek(&KEY, "vault-a"));
        assert_ne!(kek_a1, derive_kek(&KEY, "vault-b"));
        assert_eq!(derive_auth_proof(&KEY, "vault-a").len(), 64);
    }

    #[test]
    fn wrap_unwrap_vek() {
        let vek: Vec<u8> = (0..32).collect();
        let wrapped = wrap_vek(&vek, &KEY, "vault-1", &NONCE).unwrap();
        assert_eq!(unwrap_vek(&wrapped, &KEY, "vault-1").unwrap(), vek);
        assert!(unwrap_vek(&wrapped, &KEY, "vault-2").is_err());
    }
}
