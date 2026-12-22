// Which documents may call the privileged invoke channels: the browser UI and
// internal pages (feverdream://), plus the renderer dev server in development.
// Web content talks to main only through the content-bridge send channels.
export function isTrustedSenderUrl(url: unknown, devServerUrl: string | null): boolean {
  if (typeof url !== 'string' || !url) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === 'feverdream:') return true;
  if (!devServerUrl) return false;
  try {
    return u.origin === new URL(devServerUrl).origin;
  } catch {
    return false;
  }
}
