//! Pure crypto helpers ported from `packages/crypto/src/index.ts`:
//! Crockford base32, recovery codes, KDF parameter validation, and AAD
//! string construction. AES-256-GCM / Argon2id stay in TypeScript until a
//! Rust crypto backend is wired through the native layer.

use sha2::{Digest, Sha256};

pub const ENVELOPE_PREFIX: &str = "FD1";
pub const CRYPTO_VERSION: u32 = 1;

const B32_ALPHABET: &[u8] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// Port of `base32Encode` (Crockford alphabet, no padding).
pub fn base32_encode(bytes: &[u8]) -> String {
    let mut bits = 0u32;
    let mut value: u32 = 0;
    let mut out = String::new();
    for &byte in bytes {
        value = (value << 8) | byte as u32;
        bits += 8;
        while bits >= 5 {
            out.push(B32_ALPHABET[((value >> (bits - 5)) & 31) as usize] as char);
            bits -= 5;
        }
    }
    if bits > 0 {
        out.push(B32_ALPHABET[((value << (5 - bits)) & 31) as usize] as char);
    }
    out
}

/// Port of `base32Decode`: case-insensitive, strips non-alphabet chars.
pub fn base32_decode(input: &str) -> Result<Vec<u8>, String> {
    let mut bits = 0u32;
    let mut value: u32 = 0;
    let mut out = Vec::new();
    for ch in input.chars() {
        let idx = B32_ALPHABET.iter().position(|&b| b as char == ch.to_ascii_uppercase())
            .ok_or_else(|| "invalid recovery code character".to_string())?;
        value = (value << 5) | idx as u32;
        bits += 5;
        if bits >= 8 {
            out.push(((value >> (bits - 8)) & 0xff) as u8);
            bits -= 8;
        }
    }
    Ok(out)
}

/// Port of `recoveryChecksum`: first 4 chars of base32(SHA-256(secret)[..4]).
pub fn recovery_checksum(secret: &[u8]) -> String {
    let hash = Sha256::digest(secret);
    base32_encode(&hash[..4]).chars().take(4).collect()
}

/// Port of `generateRecoveryCode` given a secret (randomness stays in TS).
pub fn format_recovery_code(secret: &[u8]) -> String {
    let raw = format!("{}{}", base32_encode(secret), recovery_checksum(secret));
    raw.as_bytes().chunks(4).map(|c| std::str::from_utf8(c).unwrap_or("")).collect::<Vec<_>>().join("-")
}

#[cfg(test)]
mod kdf_boundary_tests {
    use super::*;
    fn base() -> KdfParams {
        KdfParams {
            algorithm: "argon2id".into(),
            memory_kib: 8192,
            iterations: 1,
            parallelism: 1,
            hash_length: 32,
            // 16-byte salt: valid length.
            salt_b64: "QUJDREVGR0hJSktMTU5PUFQ=".into(),
        }
    }
    fn check(mut p: KdfParams, ok: bool, what: &str) {
        let r = validate_kdf_params(&p);
        assert_eq!(r.is_ok(), ok, "{what}: {r:?}");
    }
    #[test]
    fn kdf_limits_minus_one_at_plus_one() {
        // memory: min-1, min, max, max+1 (TS: < 8192 or > 1048576 throws)
        let mut p = base(); p.memory_kib = 8191; check(p.clone(), false, "memory 8191");
        p.memory_kib = 8192; check(p.clone(), true, "memory 8192");
        p.memory_kib = 1048576; check(p.clone(), true, "memory 1048576");
        p.memory_kib = 1048577; check(p, false, "memory 1048577");
        // iterations: 0, 1, 64, 65
        let mut p = base(); p.iterations = 0; check(p.clone(), false, "iter 0");
        p.iterations = 1; check(p.clone(), true, "iter 1");
        p.iterations = 64; check(p.clone(), true, "iter 64");
        p.iterations = 65; check(p, false, "iter 65");
        // parallelism: 0, 1, 8, 9
        let mut p = base(); p.parallelism = 0; check(p.clone(), false, "par 0");
        p.parallelism = 1; check(p.clone(), true, "par 1");
        p.parallelism = 8; check(p.clone(), true, "par 8");
        p.parallelism = 9; check(p, false, "par 9");
        // hash_length: 15, 16, 64, 65
        let mut p = base(); p.hash_length = 15; check(p.clone(), false, "hash 15");
        p.hash_length = 16; check(p.clone(), true, "hash 16");
        p.hash_length = 64; check(p.clone(), true, "hash 64");
        p.hash_length = 65; check(p, false, "hash 65");
        // salt decoded lengths: 7, 8, 64, 65 bytes
        for (len, ok) in [(7usize, false), (8, true), (64, true), (65, false)] {
            let mut p = base();
            p.salt_b64 = {
                let raw = vec![b'A'; len];
                // Hand-roll base64 for the fixture (no external crate in tests).
                const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
                let mut out = String::new();
                for chunk in raw.chunks(3) {
                    let b = [chunk.first().copied().unwrap_or(0), chunk.get(1).copied().unwrap_or(0), chunk.get(2).copied().unwrap_or(0)];
                    out.push(A[(b[0] >> 2) as usize] as char);
                    out.push(A[(((b[0] & 3) << 4) | (b[1] >> 4)) as usize] as char);
                    out.push(if chunk.len() > 1 { A[(((b[1] & 15) << 2) | (b[2] >> 6)) as usize] as char } else { '=' });
                    out.push(if chunk.len() > 2 { A[(b[2] & 63) as usize] as char } else { '=' });
                }
                out
            };
            check(p, ok, &format!("salt len {len}"));
        }
        // wrong algorithm
        let mut p = base(); p.algorithm = "argon2i".into();
        check(p, false, "argon2i");
    }
}

/// Port of `parseRecoveryCode`: validates length, secret size, checksum.
pub fn parse_recovery_code(code: &str) -> Result<Vec<u8>, String> {
    let clean: String = code.to_ascii_uppercase().chars()
        .filter(|c| c.is_ascii() && B32_ALPHABET.contains(&(*c as u8)))
        .collect();
    if clean.len() != 56 { return Err("invalid recovery code length".into()); }
    let secret = base32_decode(&clean[..52])?;
    if secret.len() != 32 { return Err("invalid recovery code".into()); }
    if recovery_checksum(&secret) != clean[52..56] {
        return Err("recovery code checksum mismatch".into());
    }
    Ok(secret)
}

#[derive(Debug, PartialEq, Eq, Clone)]
pub struct KdfParams {
    pub algorithm: String,
    pub memory_kib: i64,
    pub iterations: i64,
    pub parallelism: i64,
    pub hash_length: i64,
    pub salt_b64: String,
}

const MIN_MEMORY_KIB: i64 = 8 * 1024;
const MAX_MEMORY_KIB: i64 = 1024 * 1024;
const MIN_ITERATIONS: i64 = 1;
const MAX_ITERATIONS: i64 = 64;
const MIN_PARALLELISM: i64 = 1;
const MAX_PARALLELISM: i64 = 8;
const MIN_HASH_LENGTH: i64 = 16;
const MAX_HASH_LENGTH: i64 = 64;

/// Port of `validateKdfParams`. Salt must be base64 decoding to 8..=64 bytes.
pub fn validate_kdf_params(kdf: &KdfParams) -> Result<(), String> {
    if kdf.algorithm != "argon2id" { return Err("unsupported KDF algorithm".into()); }
    if !(MIN_MEMORY_KIB..=MAX_MEMORY_KIB).contains(&kdf.memory_kib) { return Err("invalid KDF memory parameter".into()); }
    if !(MIN_ITERATIONS..=MAX_ITERATIONS).contains(&kdf.iterations) { return Err("invalid KDF iterations parameter".into()); }
    if !(MIN_PARALLELISM..=MAX_PARALLELISM).contains(&kdf.parallelism) { return Err("invalid KDF parallelism parameter".into()); }
    if !(MIN_HASH_LENGTH..=MAX_HASH_LENGTH).contains(&kdf.hash_length) { return Err("invalid KDF hash length".into()); }
    let salt = decode_base64_lenient(&kdf.salt_b64);
    if !(8..=64).contains(&salt.len()) { return Err("invalid KDF salt".into()); }
    Ok(())
}

/// Lenient base64 byte-length check (standard alphabet, padding optional).
/// Only the decoded length matters for validation; full decoding is the
/// TS layer's job.
fn decode_base64_lenient(input: &str) -> Vec<u8> {
    // Estimate decoded length: 4 base64 chars -> 3 bytes, minus padding.
    let stripped = input.trim_end_matches('=');
    let mut out = Vec::new();
    let mut acc: u32 = 0;
    let mut bits = 0;
    for b in stripped.bytes() {
        let Some(v) = b64_value(b) else { return out };
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xff) as u8);
        }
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

pub fn record_aad(collection: &str, record_id: &str, field: &str, version: u32) -> String {
    format!("fd/v1/{collection}:{record_id}:{field}:v{version}")
}
pub fn wrap_aad(vault_id: &str) -> String { format!("fd/v1/wrap:v1:{vault_id}") }
pub fn recovery_aad(vault_id: &str) -> String { format!("fd/v1/recovery:v1:{vault_id}") }

/// Constant-time comparison (port of `constantTimeEqual`).
pub fn constant_time_equal(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() { return false; }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b) { diff |= x ^ y; }
    diff == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base32_roundtrip() {
        for bytes in [vec![], vec![0u8], vec![1, 2, 3], vec![0xff; 32]] {
            assert_eq!(base32_decode(&base32_encode(&bytes)).unwrap(), bytes);
        }
        assert_eq!(base32_encode(&[0x00]), "00");
    }

    #[test]
    fn base32_roundtrip_all_lengths_and_alphabet_295() {
        // Every length 0..=32 round-trips; output uses only the Crockford
        // alphabet (excludes I, L, O, U) and is case-insensitive on decode.
        for len in 0..=32usize {
            let bytes: Vec<u8> = (0..len).map(|i| (i * 37 + 11) as u8).collect();
            let enc = base32_encode(&bytes);
            assert!(!enc.chars().any(|c| "ILOU".contains(c)), "excluded chars in {enc}");
            assert_eq!(base32_decode(&enc).unwrap(), bytes, "len {len}");
            assert_eq!(base32_decode(&enc.to_lowercase()).unwrap(), bytes, "lowercase len {len}");
        }
        assert_eq!(base32_encode(&[]), "");
        assert_eq!(base32_encode(&[0xff]), "ZW"); // 11111 11100 -> Z,W
        assert!(base32_decode("I").is_err()); // excluded letter
        assert!(base32_decode("L").is_err());
        assert!(base32_decode("O").is_err());
    }

    #[test]
    fn recovery_code_roundtrip() {
        let secret: Vec<u8> = (0..32u8).collect();
        let code = format_recovery_code(&secret);
        assert_eq!(code.len(), 69); // 56 chars + 13 dashes
        assert_eq!(parse_recovery_code(&code).unwrap(), secret);
        assert!(parse_recovery_code("AAAA").is_err());
        let mut tampered = code.clone();
        tampered.replace_range(0..1, "Z");
        assert!(parse_recovery_code(&tampered).is_err());
    }

    #[test]
    fn kdf_validation_boundaries() {
        let ok = KdfParams {
            algorithm: "argon2id".into(),
            memory_kib: 64 * 1024, iterations: 3, parallelism: 4,
            hash_length: 32, salt_b64: "QUJDREVGR0g=" .into(), // 8 bytes
        };
        assert!(validate_kdf_params(&ok).is_ok());
        let mut bad = ok.clone();
        bad.memory_kib = 8 * 1024 - 1;
        assert!(validate_kdf_params(&bad).is_err());
        let mut bad = ok.clone();
        bad.iterations = 65;
        assert!(validate_kdf_params(&bad).is_err());
        let mut bad = ok.clone();
        bad.algorithm = "argon2i".into();
        assert!(validate_kdf_params(&bad).is_err());
        let mut bad = ok;
        bad.salt_b64 = "QQ==".into(); // 1 byte
        assert!(validate_kdf_params(&bad).is_err());
    }

    #[test]
    fn kdf_boundaries_below_exact_above() {
        // One step below, exactly at, and just above every limit.
        let base = KdfParams {
            algorithm: "argon2id".into(), memory_kib: 64 * 1024, iterations: 3,
            parallelism: 4, hash_length: 32, salt_b64: "QUJDREVGR0g=".into(),
        };
        for (field, below, exact_min, exact_max, above) in [
            ("memory", 8191, 8192, 1_048_576, 1_048_577),
            ("iterations", 0, 1, 64, 65),
            ("parallelism", 0, 1, 8, 9),
            ("hash", 15, 16, 64, 65),
        ] {
            for (v, expect_ok) in [(below, false), (exact_min, true), (exact_max, true), (above, false)] {
                let mut q = base.clone();
                match field {
                    "memory" => q.memory_kib = v,
                    "iterations" => q.iterations = v,
                    "parallelism" => q.parallelism = v,
                    _ => q.hash_length = v,
                }
                assert_eq!(validate_kdf_params(&q).is_ok(), expect_ok, "{field}={v}");
            }
        }
        // Salt length: 7 reject, 8 accept, 64 accept, 65 reject.
        let enc = |n: usize| {
            // Encode via a tiny standard base64.
            const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            let bytes = vec![0x41u8; n];
            let mut s = String::new();
            for c in bytes.chunks(3) {
                let b = [c.first().copied().unwrap_or(0), c.get(1).copied().unwrap_or(0), c.get(2).copied().unwrap_or(0)];
                s.push(A[(b[0] >> 2) as usize] as char);
                s.push(A[(((b[0] & 3) << 4) | (b[1] >> 4)) as usize] as char);
                s.push(if c.len() > 1 { A[(((b[1] & 0xf) << 2) | (b[2] >> 6)) as usize] as char } else { '=' });
                s.push(if c.len() > 2 { A[(b[2] & 0x3f) as usize] as char } else { '=' });
            }
            s
        };
        for (n, expect_ok) in [(7, false), (8, true), (64, true), (65, false)] {
            let mut q = base.clone();
            q.salt_b64 = enc(n);
            assert_eq!(validate_kdf_params(&q).is_ok(), expect_ok, "salt {n} bytes");
        }
    }

    #[test]
    #[test]
    fn kdf_lenient_decode_agrees_with_strict_317() {
        // Independently derived oracle: lenient length estimate must
        // accept exactly the same salts as a strict decode of lengths
        // 7/8/64/65, and algorithm match is exact (case-sensitive).
        let enc = |n: usize| -> String {
            const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            let mut out = String::new();
            let mut acc: u32 = 0; let mut bits = 0;
            for _ in 0..n {
                acc = (acc << 8) | b'A' as u32; bits += 8;
                while bits >= 6 { out.push(A[((acc >> (bits - 6)) & 63) as usize] as char); bits -= 6; }
            }
            if bits > 0 { out.push(A[((acc << (6 - bits)) & 63) as usize] as char); }
            while out.len() % 4 != 0 { out.push('='); }
            out
        };
        let base = KdfParams { algorithm: "argon2id".into(), memory_kib: 64 * 1024, iterations: 3, parallelism: 4, hash_length: 32, salt_b64: "QUJDREVGR0g=".into() };
        for (n, ok) in [(7, false), (8, true), (64, true), (65, false)] {
            let mut q = base.clone(); q.salt_b64 = enc(n);
            assert_eq!(validate_kdf_params(&q).is_ok(), ok, "salt {n}");
        }
        for algo in ["Argon2id", "ARGON2ID", "argon2i", "argon2id ", ""] {
            let mut q = base.clone(); q.algorithm = algo.into();
            assert!(validate_kdf_params(&q).is_err(), "algo {algo:?}");
        }
    }

    fn kdf_negative_and_bad_base64_salts_rejected() {
        let base = KdfParams {
            algorithm: "argon2id".into(), memory_kib: 64 * 1024, iterations: 3,
            parallelism: 4, hash_length: 32, salt_b64: "QUJDREVGR0g=".into(),
        };
        for field in ["memory", "iterations", "parallelism", "hash"] {
            let mut q = base.clone();
            match field {
                "memory" => q.memory_kib = -1,
                "iterations" => q.iterations = -1,
                "parallelism" => q.parallelism = -1,
                _ => q.hash_length = -1,
            }
            assert!(validate_kdf_params(&q).is_err(), "{field} = -1");
        }
        // Invalid base64 char truncates the lenient decode below 8 bytes.
        let mut q = base.clone();
        q.salt_b64 = "QUJD!EVGR0g=".into();
        assert!(validate_kdf_params(&q).is_err());
        let mut q = base;
        q.salt_b64 = "QUJDREVGR0g".into(); // padding optional: still 8 bytes
        assert!(validate_kdf_params(&q).is_ok());
    }

    #[test]
    fn aad_and_constant_time() {
        assert_eq!(record_aad("passwords", "r1", "password", 2), "fd/v1/passwords:r1:password:v2");
        assert_eq!(wrap_aad("v1"), "fd/v1/wrap:v1:v1");
        assert!(constant_time_equal(b"abc", b"abc"));
        assert!(!constant_time_equal(b"abc", b"abd"));
        assert!(!constant_time_equal(b"abc", b"abcd"));
    }
}
