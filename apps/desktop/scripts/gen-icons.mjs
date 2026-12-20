#!/usr/bin/env node
// Generates FeverDream icon PNGs + logo SVG with zero dependencies.
// Pure Node PNG encoder (zlib + CRC32), 2x2 supersampled RGBA raster.
// Outputs: build/icon.png (512), assets/icon.png (256), assets/logo.svg.
import zlib from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- PNG encoder ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- SDF helpers (unit square 0..1 coords) ----------
function sdRoundRect(px, py, halfW, halfH, r) {
  const qx = Math.abs(px) - halfW + r;
  const qy = Math.abs(py) - halfH + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function mixRgb(a, b, t) {
  return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
}
function coverage(d) {
  // d in unit-square pixels; ~1px AA at 512 scale
  return clamp(0.5 - d * 512, 0, 1);
}

const NAVY_TOP = hex('#151a2b');
const NAVY_BOT = hex('#0b0d14');
const ROSE = hex('#ff5d8f');
const ROSE_LIGHT = hex('#ffc2d4');
const ROSE_DEEP = hex('#a8275a');
const WHITE = [255, 255, 255];

// Sample colour+alpha at point (u,v) in 0..1, y down.
function sample(u, v) {
  const x = u - 0.5;
  const y = v - 0.5;
  // Outer rounded square: 4% margin, radius 22%
  const dShell = sdRoundRect(x, y, 0.46, 0.46, 0.2);
  if (dShell > 0.004) return null;
  let col = mixRgb(NAVY_TOP, NAVY_BOT, clamp((u + v) / 2));
  // subtle inner border highlight
  const border = clamp(1 - Math.abs(dShell + 0.012) * 220, 0, 1) * 0.35;
  col = mixRgb(col, ROSE, border);

  // neon orb: centered, radius 0.31
  const ox = u - 0.5;
  const oy = v - 0.46;
  const orbDist = Math.hypot(ox, oy);
  const orbR = 0.3;
  // glow halo
  const glow = Math.exp(-Math.pow(Math.max(orbDist - orbR, 0) / 0.075, 2)) * 0.55;
  col = mixRgb(col, ROSE, glow);
  if (orbDist < orbR + 0.01) {
    const t = clamp(orbDist / orbR);
    const lightT = clamp(1 - Math.hypot(ox + 0.09, oy + 0.11) / (orbR * 1.35));
    let orb = mixRgb(ROSE, ROSE_DEEP, t * t);
    orb = mixRgb(orb, ROSE_LIGHT, lightT * 0.55);
    col = mixRgb(col, orb, clamp((orbR - orbDist) * 512 + 0.5));
  }
  // white 4-point spark (astroid) at orb centre
  const sx = Math.abs(ox);
  const sy = Math.abs(oy);
  const spark = Math.pow(sx, 0.55) + Math.pow(sy, 0.55) - Math.pow(0.16, 0.55);
  const sparkA = clamp(-spark * 512 * 1.2 + 0.5);
  col = mixRgb(col, WHITE, sparkA);

  const alpha = coverage(dShell);
  return [col[0], col[1], col[2], alpha];
}

function render(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const S = 2; // 2x2 supersampling
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const u = (px + (sx + 0.5) / S) / size;
          const v = (py + (sy + 0.5) / S) / size;
          const s = sample(u, v);
          if (s) { r += s[0]; g += s[1]; b += s[2]; a += s[3]; }
        }
      }
      const i = (py * size + px) * 4;
      // alpha-weighted colour average over covered samples; coverage = sum(alpha)/n
      const denom = a > 0 ? a : 1;
      rgba[i] = Math.round(r / denom);
      rgba[i + 1] = Math.round(g / denom);
      rgba[i + 2] = Math.round(b / denom);
      rgba[i + 3] = Math.round(clamp(a / (S * S)) * 255);
    }
  }
  return encodePng(size, size, rgba);
}

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" role="img" aria-label="FeverDream">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#151a2b"/>
      <stop offset="1" stop-color="#0b0d14"/>
    </linearGradient>
    <radialGradient id="orb" cx="38%" cy="32%" r="75%">
      <stop offset="0" stop-color="#ffc2d4"/>
      <stop offset="0.45" stop-color="#ff5d8f"/>
      <stop offset="1" stop-color="#a8275a"/>
    </radialGradient>
    <filter id="glow" x="-60%" y="-60%" width="220%" height="220%">
      <feGaussianBlur stdDeviation="7" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <rect x="5" y="5" width="118" height="118" rx="27" fill="url(#bg)" stroke="#ff5d8f" stroke-opacity="0.35" stroke-width="2"/>
  <circle cx="64" cy="59" r="37" fill="#ff5d8f" opacity="0.35" filter="url(#glow)"/>
  <circle cx="64" cy="59" r="36" fill="url(#orb)"/>
  <path d="M64 31 C67 48 75 56 92 59 C75 62 67 70 64 87 C61 70 53 62 36 59 C53 56 61 48 64 31 Z" fill="#fff"/>
</svg>
`;

mkdirSync(path.join(root, 'build'), { recursive: true });
mkdirSync(path.join(root, 'assets'), { recursive: true });
writeFileSync(path.join(root, 'build/icon.png'), render(512));
writeFileSync(path.join(root, 'assets/icon.png'), render(256));
writeFileSync(path.join(root, 'assets/logo.svg'), LOGO_SVG);
console.log('icons →', path.join(root, 'build/icon.png'), path.join(root, 'assets/icon.png'), path.join(root, 'assets/logo.svg'));
