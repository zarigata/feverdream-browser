import { describe, it, expect } from 'vitest';
import AdmZip from 'adm-zip';
import {
  unwrapCrx, parseWebStoreId, webStoreDownloadUrl, validateExtensionManifest, localizeMessage,
  planExtraction, localExtensionId, isValidExtensionDirId,
} from '../src/main/extension-package';

const zipOf = (files: Record<string, string>) => {
  const z = new AdmZip();
  for (const [n, c] of Object.entries(files)) z.addFile(n, Buffer.from(c));
  return z.toBuffer();
};
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const crx3 = (zip: Buffer, header = Buffer.from('hdr')) => Buffer.concat([Buffer.from('Cr24'), u32(3), u32(header.length), header, zip]);
const crx2 = (zip: Buffer) => Buffer.concat([Buffer.from('Cr24'), u32(2), u32(3), u32(2), Buffer.from('keysg'), zip]);
const STORE_ID = 'cjpalhdlnbpafiamejdnhcphjbkeiagm';
const manifest = (extra: object = {}) => JSON.stringify({ manifest_version: 3, name: 'Test Ext', version: '1.2.3', ...extra });

describe('CRX unwrap', () => {
  const zip = zipOf({ 'manifest.json': manifest() });
  it('CRX3, CRX2 and plain ZIP yield the same archive', () => {
    for (const pkg of [crx3(zip), crx2(zip), zip]) {
      const r = unwrapCrx(pkg);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.value.equals(zip)).toBe(true);
    }
  });
  it('rejects empty, garbage, unknown versions and truncated headers', () => {
    expect(unwrapCrx(Buffer.alloc(0))).toMatchObject({ ok: false });
    expect(unwrapCrx(Buffer.from('hello world!'))).toMatchObject({ ok: false, error: 'not a CRX or ZIP file' });
    expect(unwrapCrx(Buffer.concat([Buffer.from('Cr24'), u32(4), u32(0), zip]))).toMatchObject({ ok: false, error: 'unsupported CRX version 4' });
    expect(unwrapCrx(Buffer.concat([Buffer.from('Cr24'), u32(3), u32(1_000_000), zip]))).toMatchObject({ ok: false, error: 'truncated CRX header' });
  });
  it('header length off by -1/+1 lands outside the ZIP magic', () => {
    const good = crx3(zip);
    for (const delta of [-1, 1]) {
      const bad = Buffer.from(good);
      bad.writeUInt32LE(3 + delta, 8);
      expect(unwrapCrx(bad)).toMatchObject({ ok: false, error: 'CRX payload is not a ZIP archive' });
    }
  });
});

describe('Web Store ids', () => {
  it('bare ids and detail URLs', () => {
    expect(parseWebStoreId(STORE_ID)).toBe(STORE_ID);
    expect(parseWebStoreId(` ${STORE_ID.toUpperCase()} `)).toBe(STORE_ID);
    expect(parseWebStoreId(`https://chromewebstore.google.com/detail/ublock-origin/${STORE_ID}`)).toBe(STORE_ID);
    expect(parseWebStoreId(`https://chromewebstore.google.com/detail/${STORE_ID}?hl=en`)).toBe(STORE_ID);
    expect(parseWebStoreId(`https://chrome.google.com/webstore/detail/x/${STORE_ID}`)).toBe(STORE_ID);
  });
  it('length 31/33, wrong alphabet, wrong host or scheme rejected', () => {
    expect(parseWebStoreId(STORE_ID.slice(1))).toBeNull();
    expect(parseWebStoreId(`${STORE_ID}a`)).toBeNull();
    expect(parseWebStoreId(STORE_ID.replace('c', 'z'))).toBeNull();
    expect(parseWebStoreId(`https://evil.example/detail/x/${STORE_ID}`)).toBeNull();
    expect(parseWebStoreId(`http://chromewebstore.google.com/detail/x/${STORE_ID}`)).toBeNull();
    expect(parseWebStoreId(undefined)).toBeNull();
  });
  it('download URL encodes the id query', () => {
    expect(webStoreDownloadUrl(STORE_ID, '156.0.1')).toBe(
      `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=156.0.1&acceptformat=crx2,crx3&x=id%3D${STORE_ID}%26uc`,
    );
  });
});

describe('manifest validation', () => {
  it('MV2 and MV3 accepted with popup + icons', () => {
    const v3 = validateExtensionManifest(JSON.parse(manifest({ action: { default_popup: 'popup.html' }, icons: { '16': 'i16.png', '128': '/i128.png' } })));
    expect(v3).toMatchObject({ ok: true, value: { manifestVersion: 3, popup: 'popup.html', icons: { '16': 'i16.png', '128': 'i128.png' } } });
    const v2 = validateExtensionManifest({ manifest_version: 2, name: 'x', version: '1', browser_action: { default_popup: 'p.html' } });
    expect(v2).toMatchObject({ ok: true, value: { popup: 'p.html' } });
  });
  it('version segments 4 ok / 5 rejected; manifest_version 1 and 4 rejected', () => {
    expect(validateExtensionManifest({ manifest_version: 3, name: 'x', version: '1.2.3.4' }).ok).toBe(true);
    expect(validateExtensionManifest({ manifest_version: 3, name: 'x', version: '1.2.3.4.5' }).ok).toBe(false);
    expect(validateExtensionManifest({ manifest_version: 1, name: 'x', version: '1' }).ok).toBe(false);
    expect(validateExtensionManifest({ manifest_version: 4, name: 'x', version: '1' }).ok).toBe(false);
    expect(validateExtensionManifest([]).ok).toBe(false);
    expect(validateExtensionManifest({ manifest_version: 3, name: ' ', version: '1' }).ok).toBe(false);
  });
  it('traversal popup/icon paths are dropped', () => {
    const r = validateExtensionManifest({ manifest_version: 3, name: 'x', version: '1', action: { default_popup: '../../etc/passwd' }, icons: { '16': '../a.png', big: 'b.png' } });
    expect(r).toMatchObject({ ok: true, value: { popup: null, icons: {} } });
  });
  it('localizes __MSG_ names case-insensitively', () => {
    expect(localizeMessage('__MSG_appName__', { APPNAME: { message: 'Dark Reader' } })).toBe('Dark Reader');
    expect(localizeMessage('__MSG_missing__', {})).toBe('__MSG_missing__');
    expect(localizeMessage('Plain', null)).toBe('Plain');
  });
});

describe('extraction plan', () => {
  it('keeps nested files and parses BOM manifests', () => {
    const z = new AdmZip();
    z.addFile('manifest.json', Buffer.from(`\uFEFF${manifest()}`));
    z.addFile('js/bg.js', Buffer.from('1'));
    const r = planExtraction(z.toBuffer());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.files.map((f) => f.name).sort()).toEqual(['js/bg.js', 'manifest.json']);
  });
  it('missing / invalid manifest and non-zip rejected', () => {
    expect(planExtraction(zipOf({ 'a.js': '1' }))).toMatchObject({ ok: false, error: 'manifest.json is missing from the archive root' });
    expect(planExtraction(zipOf({ 'manifest.json': '{bad' }))).toMatchObject({ ok: false, error: 'manifest.json is not valid JSON' });
    expect(planExtraction(Buffer.from('nope'))).toMatchObject({ ok: false });
  });
  it('traversal entry rejected before extraction', () => {
    const z = new AdmZip();
    z.addFile('manifest.json', Buffer.from(manifest()));
    z.addFile('x.js', Buffer.from('1'));
    const entry = z.getEntries().find((e) => e.entryName === 'x.js')!;
    entry.entryName = '../escape.js';
    const r = planExtraction(z.toBuffer());
    expect(r.ok).toBe(false);
  });
});

describe('directory ids', () => {
  it('local ids are slugged and validated', () => {
    expect(localExtensionId('Dark Reader!')).toBe('local-dark-reader');
    expect(localExtensionId('***')).toMatch(/^local-ext-[0-9a-f]{8}$/);
    expect(isValidExtensionDirId(localExtensionId('a'.repeat(80)))).toBe(true);
    expect(isValidExtensionDirId(STORE_ID)).toBe(true);
    for (const bad of ['../x', 'local-', 'local-A', '', 42, `local-${'a'.repeat(41)}`]) expect(isValidExtensionDirId(bad)).toBe(false);
  });
});
