import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { VaultServiceImpl, parseCsv, csvEscape } from '../src/main/vault';

let db: Db; let dir: string; let vault: VaultServiceImpl;
const ctx = () => ({ db, settingsPath: path.join(dir, 'settings.json'), settings: { get: () => ({ vaultAutoLockMinutes: 0 }), set: () => ({}) }, bus: { emit: () => {} } } as any);

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-'));
  db = new Db(path.join(dir, 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS vault_records (id TEXT PRIMARY KEY, collection TEXT NOT NULL, record_id TEXT NOT NULL, ciphertext TEXT NOT NULL, version INTEGER NOT NULL, deleted INTEGER NOT NULL, updated_at INTEGER NOT NULL, clock TEXT NOT NULL)');
  db.run('CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  vault = new VaultServiceImpl(ctx());
  await vault.init();
  await vault.initVault('correct horse battery');
});
afterEach(() => db.close());

describe('parseCsv', () => {
  it('BOM, CRLF, lone CR, quoted comma/quote, empty trailing row', () => {
    expect(parseCsv('\uFEFFa,b\r\n1,"x,y"\r2,"q""q"\n')).toEqual([['a', 'b'], ['1', 'x,y'], ['2', 'q"q']]);
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('a,b')).toEqual([['a', 'b']]);
    expect(parseCsv('a,\n,')).toEqual([['a', ''], ['', '']]);
  });

  it('csvEscape: quotes only when special; round-trips through parseCsv', () => {
    expect(csvEscape('plain')).toBe('plain');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('a"b')).toBe('"a""b"');
    expect(csvEscape(undefined)).toBe('');
    expect(parseCsv(csvEscape('x\r\ny'))).toEqual([['x\r\ny']]);
  });
});

describe('Vault CSV import/export', () => {
  it('export→import round-trip into fresh vault preserves fields incl. commas/quotes/newline', async () => {
    await vault.addEntry({ title: 'Site, Inc', username: 'u"ser', password: 'p@ss\nword', url: 'https://example.com/login', notes: 'line1\nline2', folder: 'Work' });
    const csv = await vault.exportCsv();
    expect(csv).toMatch(/^name,url,username,password,note,folder\r\n/);
    const db2 = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault2-')), 't.db'));
    db2.run('CREATE TABLE IF NOT EXISTS vault_records (id TEXT PRIMARY KEY, collection TEXT NOT NULL, record_id TEXT NOT NULL, ciphertext TEXT NOT NULL, version INTEGER NOT NULL, deleted INTEGER NOT NULL, updated_at INTEGER NOT NULL, clock TEXT NOT NULL)');
    db2.run('CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault2dir-'));
    const vault2 = new VaultServiceImpl({ db: db2, settingsPath: path.join(dir2, 'settings.json'), settings: { get: () => ({ vaultAutoLockMinutes: 0 }), set: () => ({}) }, bus: { emit: () => {} } } as any);
    await vault2.init();
    await vault2.initVault('second device password');
    const summary = await vault2.importCsv(csv!);
    expect(summary.passwords).toBe(1);
    const entry = await vault2.getEntry(vault2.entries()[0].id);
    expect(entry).toMatchObject({ title: 'Site, Inc', username: 'u"ser', password: 'p@ss\nword', url: 'https://example.com/login', notes: 'line1\nline2', folder: 'Work' });
    db2.close();
  });

  it('header detection: Bitwarden-style aliases, header at row 4 ok, row 5 (index 5) rejected', async () => {
    const header = 'name,login_uri,login_username,login_password,note,folder,login_totp';
    const good = `${header}\nT,https://a.example/,user,pass,note,F,JBSWY3DPEHPK3PXP`;
    expect((await vault.importCsv(good)).passwords).toBe(1);
    const entries = vault.entries();
    expect(await vault.getEntry(entries[0].id)).toMatchObject({ totpSecret: 'JBSWY3DPEHPK3PXP' });
    const prefill = (n: number) => Array(n).fill('preamble').join('\n') + '\n' + header + '\nT2,https://b.example/,u2,p2,,,';
    expect((await vault.importCsv(prefill(4))).passwords).toBe(1); // header index 4: within 0..4
    const late = await vault.importCsv(prefill(5)); // header index 5: outside
    expect(late.passwords).toBe(0);
    expect(late.errors[0]).toMatch(/headers/);
  });

  it('rows without password+username skipped; unknown header errors not throw', async () => {
    const s = await vault.importCsv('name,url,username,password\nOnly Title,https://x.example/,,\n,https://y.example/,user,pw');
    expect(s.passwords).toBe(1);
    expect(s.skipped).toBe(1);
    const bad = await vault.importCsv('foo,bar\n1,2');
    expect(bad.passwords).toBe(0);
    expect(bad.errors).toHaveLength(1);
    expect(await vault.importCsv('')).toEqual({ passwords: 0, bookmarks: 0, history: 0, settings: 0, skipped: 0, errors: [] });
  });

  it('import into locked vault throws; export while locked is null', async () => {
    await vault.lock();
    expect(vault.exportCsv()).resolves.toBeNull();
    await expect(vault.importCsv('name,password\nT,pw')).rejects.toThrow(/locked/);
  });
});
