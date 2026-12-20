import { app } from 'electron';
import path from 'node:path';

export function userDataDir(): string {
  return app.getPath('userData');
}

export function dataPath(...parts: string[]): string {
  return path.join(userDataDir(), ...parts);
}

export function resourcePath(...parts: string[]): string {
  // dist/main/*.cjs -> dist/<assets|config>
  return path.join(app.getAppPath(), ...parts);
}

export function defaultDownloadDir(): string {
  return app.getPath('downloads');
}

export function cacheDir(): string {
  return path.join(userDataDir(), 'cache');
}
