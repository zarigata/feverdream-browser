import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { VaultServiceImpl, parseCsv } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
});

afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function statusFor(metaContent: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-f-'));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, 'vault.meta.json'), metaContent, 'utf8');
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  const ctx = {
    settingsPath: path.join(dir, 'settings.json'),
    settings: { get: () => ({ vaultAutoLockMinutes: 0 }) },
    bus: { emit() {}, on() {} },
    db,
  } as unknown as AppContext;
  return new VaultServiceImpl(ctx, path.join(dir, 'vault.meta.json') as never).status();
}

const VALID = {
  schema: 1,
  vaultId: 'v1',
  wrappedVek: { ct: 'x', iv: 'i', tag: 't', kdf: { salt: 'QUJDREVGR0g=' } },
  authProof: 'proof',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

describe('isValidMeta field-by-field (-1 missing / +1 wrong type)', () => {
  it('fully valid meta initializes', () => {
    expect(statusFor(JSON.stringify(VALID)).initialized).toBe(true);
  });

  it('each required field missing or wrongly typed invalidates', () => {
    const mutations: Record<string, (m: Record<string, unknown>) => void> = {
      'schema missing': (m) => { delete m.schema; },
      'schema 2': (m) => { m.schema = 2; },
      'schema string "1"': (m) => { m.schema = '1'; },
      'vaultId missing': (m) => { delete m.vaultId; },
      'vaultId number': (m) => { m.vaultId = 42; },
      'vaultId empty': (m) => { m.vaultId = ''; }, // typeof string -> still valid
      'wrappedVek missing': (m) => { delete m.wrappedVek; },
      'wrappedVek null': (m) => { m.wrappedVek = null; },
      'wrappedVek.ct missing': (m) => { (m.wrappedVek as Record<string, unknown>).ct = undefined; },
      'wrappedVek.ct number': (m) => { (m.wrappedVek as Record<string, unknown>).ct = 9; },
      'wrappedVek.kdf missing': (m) => { delete (m.wrappedVek as Record<string, unknown>).kdf; },
      'wrappedVek.kdf.salt missing': (m) => { (m.wrappedVek as Record<string, unknown>).kdf = {}; },
      'wrappedVek.kdf.salt number': (m) => {
        ((m.wrappedVek as Record<string, unknown>).kdf as Record<string, unknown>).salt = 7;
      },
      'authProof missing': (m) => { delete m.authProof; },
      'authProof number': (m) => { m.authProof = 1; },
    };
    for (const [name, mutate] of Object.entries(mutations)) {
      const meta: Record<string, unknown> = JSON.parse(JSON.stringify(VALID));
      mutate(meta);
      const expected = name === 'vaultId empty' ? true : false; // typeof '' is string
      expect(statusFor(JSON.stringify(meta)).initialized, name).toBe(expected);
    }
  });

  it('createdAt/updatedAt of wrong type fall back without invalidating', () => {
    const meta: Record<string, unknown> = JSON.parse(JSON.stringify(VALID));
    meta.createdAt = 'yesterday';
    meta.updatedAt = null;
    expect(statusFor(JSON.stringify(meta)).initialized).toBe(true);
    const meta2: Record<string, unknown> = JSON.parse(JSON.stringify(VALID));
    delete meta2.createdAt;
    delete meta2.updatedAt;
    expect(statusFor(JSON.stringify(meta2)).initialized).toBe(true);
  });

  it('recovery presence drives hasRecovery', () => {
    expect(statusFor(JSON.stringify(VALID)).hasRecovery).toBe(false);
    const withRecovery = { ...VALID, recovery: { kdf: { salt: 's' }, iv: 'i', ct: 'c', tag: 't', aad: 'a' } };
    expect(statusFor(JSON.stringify(withRecovery)).hasRecovery).toBe(true);
  });
});

describe('parseCsv edge cases', () => {
  it('strips UTF-8 BOM and handles CRLF', () => {
    expect(parseCsv('﻿a,b\r\nc,d\r\n')).toEqual([['a', 'b'], ['c', 'd']]);
  });

  it('quoted fields with embedded comma and escaped quotes', () => {
    expect(parseCsv('a,"x,y","say ""hi"""\n')).toEqual([['a', 'x,y', 'say "hi"']]);
  });

  it('trailing newline does not create a phantom row; blank lines skipped', () => {
    expect(parseCsv('a,b\n')).toEqual([['a', 'b']]);
    expect(parseCsv('a,b\n\nc,d')).toEqual([['a', 'b'], ['c', 'd']]);
  });

  it('empty string yields no rows; single cell yields one row', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('solo')).toEqual([['solo']]);
  });
});
