// Minimal Google Drive v3 REST client for the hidden appDataFolder.
// No Electron imports; HTTP is injected so tests can use an in-memory fake.
import { GOOGLE_DRIVE_API_BASE, GOOGLE_DRIVE_UPLOAD_BASE, DRIVE_APPDATA_SPACE } from '../shared/defaults';
import type { FetchFn } from './oauth';

export const DEVICE_BUNDLE_PREFIX = 'feverdream.devices/';
export const META_FILE_NAME = 'feverdream.vault.meta.json';
export const REMOTE_FILE_PREFIX = 'feverdream.';
export const BUNDLE_EXTENSION = '.fdbundle';

export function deviceBundleName(deviceId: string): string {
  return `${DEVICE_BUNDLE_PREFIX}${deviceId}${BUNDLE_EXTENSION}`;
}

export function isDeviceBundleFile(name: string): boolean {
  return name.startsWith(DEVICE_BUNDLE_PREFIX) && name.endsWith(BUNDLE_EXTENSION);
}

export class DriveAuthError extends Error {
  readonly status = 401;
  constructor(message = 'Google Drive authentication failed') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export class DriveApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'DriveApiError';
  }
}

export interface DriveFile {
  id: string;
  name: string;
  size?: string;
  modifiedTime?: string;
  md5Checksum?: string;
  appProperties?: Record<string, string>;
}

export interface DriveAbout {
  user: { displayName: string | null; emailAddress: string | null };
  storageQuota: { limit: string | null; usage: string | null; usageInDrive: string | null };
}

export interface DriveClientOptions {
  accessToken: string;
  fetchFn?: FetchFn;
  base?: string;
  uploadBase?: string;
}

const FILE_FIELDS = 'files(id,name,size,modifiedTime,md5Checksum,appProperties)';

/** Escape a value for embedding in a Drive `q` query string. */
export function escapeDriveQuery(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function readErrorMessage(res: Response): Promise<string> {
  let text = '';
  try {
    text = await res.text();
  } catch {
    /* ignore */
  }
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string; status?: string; code?: number } | string };
    if (parsed && typeof parsed.error === 'object' && parsed.error?.message) {
      return `${parsed.error.status ?? parsed.error.code ?? res.status}: ${parsed.error.message}`;
    }
    if (typeof parsed?.error === 'string') return parsed.error;
  } catch {
    /* not JSON */
  }
  return text.slice(0, 200) || `HTTP ${res.status}`;
}

export class DriveClient {
  private readonly accessToken: string;
  private readonly fetchFn: FetchFn;
  private readonly base: string;
  private readonly uploadBase: string;

  constructor(opts: DriveClientOptions) {
    if (!opts.accessToken) throw new Error('DriveClient requires an access token');
    this.accessToken = opts.accessToken;
    this.fetchFn = opts.fetchFn ?? fetch;
    this.base = (opts.base ?? GOOGLE_DRIVE_API_BASE).replace(/\/+$/, '');
    this.uploadBase = (opts.uploadBase ?? GOOGLE_DRIVE_UPLOAD_BASE).replace(/\/+$/, '');
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.accessToken}`);
    const res = await this.fetchFn(url, { ...init, headers });
    if (res.status === 401) {
      throw new DriveAuthError(await readErrorMessage(res));
    }
    return res;
  }

  private async throwForStatus(res: Response, action: string): Promise<never> {
    const message = await readErrorMessage(res);
    throw new DriveApiError(`${action} failed (${res.status}): ${message}`, res.status);
  }

  async listAppDataFiles(query?: string): Promise<DriveFile[]> {
    const files: DriveFile[] = [];
    let pageToken: string | undefined;
    const q = query ?? 'trashed = false';
    for (let page = 0; page < 50; page++) {
      const params = new URLSearchParams();
      params.set('spaces', DRIVE_APPDATA_SPACE);
      params.set('fields', `nextPageToken,${FILE_FIELDS}`);
      params.set('pageSize', '1000');
      params.set('q', q);
      if (pageToken) params.set('pageToken', pageToken);
      const res = await this.request(`${this.base}/files?${params.toString()}`);
      if (!res.ok) await this.throwForStatus(res, 'Drive list');
      const json = (await res.json()) as { files?: DriveFile[]; nextPageToken?: string };
      if (Array.isArray(json.files)) files.push(...json.files);
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }
    return files;
  }

  async getFileContent(fileId: string): Promise<string | null> {
    const buf = await this.getFileMedia(fileId);
    return buf ? buf.toString('utf8') : null;
  }

  async getFileMedia(fileId: string): Promise<Buffer | null> {
    const params = new URLSearchParams({ alt: 'media' });
    const res = await this.request(`${this.base}/files/${encodeURIComponent(fileId)}?${params.toString()}`);
    if (res.status === 404) return null;
    if (!res.ok) await this.throwForStatus(res, 'Drive download');
    return Buffer.from(await res.arrayBuffer());
  }

  private multipartBody(metadata: Record<string, unknown>, content: string): { body: string; contentType: string } {
    const boundary = `feverdream-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const body =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: text/plain; charset=UTF-8\r\n\r\n` +
      `${content}\r\n` +
      `--${boundary}--\r\n`;
    return { body, contentType: `multipart/related; boundary=${boundary}` };
  }

  async createOnly(input: { name: string; content: string; appProperties?: Record<string, string> }): Promise<DriveFile> {
    return this.uploadText({ name: input.name, content: input.content, appProperties: input.appProperties });
  }

  async uploadText(input: {
    name: string;
    content: string;
    fileId?: string;
    appProperties?: Record<string, string>;
  }): Promise<DriveFile> {
    const metadata: Record<string, unknown> = { name: input.name };
    if (input.appProperties) metadata.appProperties = input.appProperties;
    if (!input.fileId) {
      metadata.parents = [DRIVE_APPDATA_SPACE];
      metadata.mimeType = 'application/json';
    }
    const { body, contentType } = this.multipartBody(metadata, input.content);
    const params = new URLSearchParams({ uploadType: 'multipart', fields: 'id,name,size,modifiedTime,md5Checksum,appProperties' });
    const url = input.fileId
      ? `${this.uploadBase}/files/${encodeURIComponent(input.fileId)}?${params.toString()}`
      : `${this.uploadBase}/files?${params.toString()}`;
    const res = await this.request(url, {
      method: input.fileId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': contentType },
      body,
    });
    if (!res.ok) await this.throwForStatus(res, input.fileId ? 'Drive update' : 'Drive upload');
    return (await res.json()) as DriveFile;
  }

  async deleteFile(fileId: string): Promise<void> {
    const res = await this.request(`${this.base}/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' });
    if (res.status === 404) return;
    if (!res.ok) await this.throwForStatus(res, 'Drive delete');
  }

  async getAbout(): Promise<DriveAbout> {
    const params = new URLSearchParams({
      fields: 'user(displayName,emailAddress),storageQuota(limit,usage,usageInDrive)',
    });
    const res = await this.request(`${this.base}/about?${params.toString()}`);
    if (!res.ok) await this.throwForStatus(res, 'Drive about');
    const json = (await res.json()) as {
      user?: { displayName?: string; emailAddress?: string };
      storageQuota?: { limit?: string; usage?: string; usageInDrive?: string };
    };
    return {
      user: {
        displayName: json.user?.displayName ?? null,
        emailAddress: json.user?.emailAddress ?? null,
      },
      storageQuota: {
        limit: json.storageQuota?.limit ?? null,
        usage: json.storageQuota?.usage ?? null,
        usageInDrive: json.storageQuota?.usageInDrive ?? null,
      },
    };
  }
}
