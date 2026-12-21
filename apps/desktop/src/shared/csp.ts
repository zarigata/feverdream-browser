// CSP for packaged feverdream:// documents only. Dev (Vite) documents must
// not get this header — HMR uses eval/websockets and would break.
// 'unsafe-inline' for styles only: renderers use React inline style props
// and injected <style> blocks; scripts stay 'self' (built assets only).
export const INTERNAL_DOC_CSP =
  "default-src 'self' feverdream:; " +
  "script-src 'self' feverdream:; " +
  "style-src 'self' 'unsafe-inline' feverdream:; " +
  "img-src 'self' data: https: feverdream:; " +
  "font-src 'self' data: feverdream:; " +
  "connect-src 'self' feverdream:; " +
  "media-src 'self' blob: feverdream:; " +
  "object-src 'none'; " +
  "base-uri 'self'; " +
  "frame-ancestors 'none'";
