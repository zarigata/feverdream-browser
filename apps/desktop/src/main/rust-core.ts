// Optional N-API binding for the feverdream-core Rust logic (native/core).
// Returns null when the addon was not built; callers fall back to the
// TypeScript implementations, which the parity suite keeps identical.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface RustCore {
  isBlockedNav(url: string): boolean;
  securityForUrl(url: string): 'secure' | 'insecure' | 'internal' | 'unknown';
  looksLikeUrl(input: string): boolean;
  domainOf(url: string): string;
  historyKey(raw: string): string | null;
  resolveDohUrl(provider: string): string | null;
  dohProviderId(provider: string): string | null;
  sanitizeDownloadName(filename: string): string;
  countRules(text: string): number;
  uniqueDownloadPath(dir: string, filename: string, existing: string[], nowMs: number): string;
  validateBundle(json: string): string;
  mergeBundleIntoLocal(localJson: string, bundleJson: string): string;
  deriveMasterKey(password: string, algorithm: string, memoryKib: number, iterations: number, parallelism: number, hashLength: number, saltB64: string): string;
  sealString(keyHex: string, plaintext: string, aad: string, nonceHex: string): string;
  openString(keyHex: string, envelope: string, aad: string): string;
  deriveKek(masterKeyHex: string, vaultId: string): string;
  deriveAuthProof(masterKeyHex: string, vaultId: string): string;
  unwrapVek(envelopeJson: string, masterKeyHex: string, vaultId: string): string;
  wrapVek(vekHex: string, masterKeyHex: string, vaultId: string, nonceHex: string): string;
  parseRecoveryCode(code: string): string;
  formatRecoveryCode(secretHex: string): string;
  openBytesHex(keyHex: string, envelope: string, aad: string): string;
}

let cached: RustCore | null | undefined;

export function rustCore(): RustCore | null {
  if (cached !== undefined) return cached;
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const require = createRequire(import.meta.url);
    // dev: src/main -> native/core ; packaged builds fall back gracefully.
    const addon = require(path.join(here, '../../../native/core/index.cjs')) as RustCore | null;
    cached = addon && typeof addon.isBlockedNav === 'function' ? addon : null;
  } catch {
    cached = null;
  }
  return cached;
}
