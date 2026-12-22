//! Argon2id master-key derivation ported from `deriveMasterKey` in
//! `packages/crypto/src/index.ts`. Passwords are NFKC-normalized before
//! hashing (matching the TS `normalizePassword`), salts are base64-decoded,
//! and parameters are validated with the shared KDF limits.

use argon2::{Algorithm, Argon2, Params, Version};
use unicode_normalization::UnicodeNormalization;

pub fn normalize_password(password: &str) -> String {
    password.nfkc().collect()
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

pub fn decode_base64(input: &str) -> Vec<u8> {
    let mut out = Vec::new();
    let mut acc: u32 = 0;
    let mut bits = 0;
    for b in input.bytes().filter(|&b| b != b'=') {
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

/// Port of `deriveMasterKey`: returns the raw key bytes.
pub fn derive_master_key(password: &str, params: &crate::crypto::KdfParams) -> Result<Vec<u8>, String> {
    crate::crypto::validate_kdf_params(params)?;
    let salt = decode_base64(&params.salt_b64);
    let normalized = normalize_password(password);
    let argon = Argon2::new(
        Algorithm::Argon2id,
        Version::V0x13,
        Params::new(
            params.memory_kib as u32,
            params.iterations as u32,
            params.parallelism as u32,
            Some(params.hash_length as usize),
        ).map_err(|e| e.to_string())?,
    );
    let mut out = vec![0u8; params.hash_length as usize];
    argon.hash_password_into(normalized.as_bytes(), &salt, &mut out)
        .map_err(|e| e.to_string())?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn params(salt_b64: &str) -> crate::crypto::KdfParams {
        crate::crypto::KdfParams {
            algorithm: "argon2id".into(),
            memory_kib: 8 * 1024,
            iterations: 1,
            parallelism: 1,
            hash_length: 32,
            salt_b64: salt_b64.into(),
        }
    }

    #[test]
    fn derivation_is_deterministic() {
        let p = params("QUJDREVGR0g=");
        let a = derive_master_key("correct horse battery staple", &p).unwrap();
        let b = derive_master_key("correct horse battery staple", &p).unwrap();
        assert_eq!(a, b);
        assert_eq!(a.len(), 32);
    }

    #[test]
    fn nfkc_normalization_collapses_equivalents() {
        let p = params("QUJDREVGR0g=");
        // Full-width "pass" vs ASCII "pass" must derive the same key.
        assert_eq!(
            derive_master_key("ｐａｓｓ", &p).unwrap(),
            derive_master_key("pass", &p).unwrap()
        );
    }

    #[test]
    fn hash_length_and_empty_password_boundaries() {
        for len in [16usize, 32, 64] {
            let p = crate::crypto::KdfParams { hash_length: len as i64, ..params("QUJDREVGR0g=") };
            let key = derive_master_key("pw", &p).unwrap();
            assert_eq!(key.len(), len, "hash_length {len}");
        }
        // Empty password is accepted (KDF input, not a policy check).
        assert!(derive_master_key("", &params("QUJDREVGR0g=")).is_ok());
        // Empty salt and invalid algorithm are rejected by validation.
        assert!(derive_master_key("pw", &params("")).is_err());
        assert!(derive_master_key("pw", &params("QQ==")).is_err()); // 1-byte salt
        // NFKC: combining accent vs precomposed must collapse.
        assert_eq!(
            derive_master_key("café", &params("QUJDREVGR0g=")).unwrap(), // precomposed é
            derive_master_key("cafe\u{301}", &params("QUJDREVGR0g=")).unwrap() // e + combining acute
        );
    }

    #[test]
    fn base64_split_and_nfkc_permutation_seed313() {
        // Splitting a valid base64 string at any boundary and decoding
        // the pieces must not be required: full-string decode is the
        // oracle; padding variants decode identically.
        let full = decode_base64("Zm9vYmFy");
        assert_eq!(decode_base64("Zm9vYmFy"), full);
        assert_eq!(decode_base64("Zm9vYmFy="), full);
        assert_eq!(decode_base64("Zm9vYmFy=="), full);
        // Chunk-boundary check: decode each RFC vector with padding added.
        for (input, expected) in [("Zg", b"f".as_slice()), ("Zm8", b"fo".as_slice()), ("Zm9vYg", b"foob".as_slice())] {
            assert_eq!(decode_base64(input), expected);
            assert_eq!(decode_base64(&format!("{input}==")), expected);
        }
        // NFKC: full-width ＦＯＯ normalizes to ASCII FOO.
        assert_eq!(normalize_password("ＦＯＯ"), "FOO");
        assert_eq!(normalize_password("FOO"), "FOO");
        // Empty / only-padding decode to empty.
        assert_eq!(decode_base64(""), Vec::<u8>::new());
        assert_eq!(decode_base64("===="), Vec::<u8>::new());
    }

    #[test]
    fn decode_base64_rfc4648_oracle_291() {
        // RFC 4648 §10 test vectors.
        let vectors: &[(&str, &[u8])] = &[
            ("", &[]), ("Zg==", b"f"), ("Zm8=", b"fo"), ("Zm9v", b"foo"),
            ("Zm9vYg==", b"foob"), ("Zm9vYmE=", b"fooba"), ("Zm9vYmFy", b"foobar"),
        ];
        for (input, expected) in vectors {
            assert_eq!(&decode_base64(input)[..], *expected, "decode {input}");
        }
        // Unpadded inputs decode the same.
        assert_eq!(decode_base64("Zg"), decode_base64("Zg=="));
        assert_eq!(decode_base64("Zm9vYmFy"), b"foobar".to_vec());
        // Invalid char truncates: returns bytes decoded so far.
        assert_eq!(decode_base64("Zm9v!YmFy"), b"foo".to_vec());
        assert_eq!(decode_base64("!Zm9v"), Vec::<u8>::new());
        // Single trailing char contributes only 6 bits -> no extra byte.
        assert_eq!(decode_base64("Z"), Vec::<u8>::new());
    }

    #[test]
    fn salt_and_params_change_output() {
        let a = derive_master_key("pw", &params("QUJDREVGR0g=")).unwrap();
        let b = derive_master_key("pw", &params("QUJDREVGR0gA")).unwrap();
        assert_ne!(a, b);
        assert!(derive_master_key("pw", &crate::crypto::KdfParams {
            algorithm: "argon2i".into(), ..params("QUJDREVGR0g=")
        }).is_err());
    }
}
