#!/usr/bin/env node
// Generates the tiny built-in UI sounds under apps/desktop/assets/audio.
// 22050 Hz, 16-bit mono PCM WAV; each file is <= ~12 KB.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '..', 'assets', 'audio');
const SAMPLE_RATE = 22050;

function writeWav(file, samples) {
  const dataBytes = samples.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(s * 32767 * 0.8), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
  return buf.length;
}

/** Sum of sine oscillators with per-voice gain/frequency envelopes. */
function synth(durationSec, voices) {
  const n = Math.floor(SAMPLE_RATE * durationSec);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const p = i / Math.max(1, n - 1); // 0..1 progress
    let acc = 0;
    for (const v of voices) {
      const delay = v.delay ?? 0;
      const local = t - delay;
      if (local < 0) continue;
      const vd = v.duration ?? durationSec;
      const lp = Math.min(1, local / vd);
      if (lp >= 1) continue;
      const freq = v.from + (v.to - v.from) * (v.curve ? Math.pow(lp, v.curve) : lp);
      // Fast attack, exponential-ish decay.
      const attack = Math.min(1, local / (v.attack ?? 0.006));
      const decay = Math.pow(1 - lp, v.decay ?? 1.8);
      const env = attack * decay;
      acc += Math.sin(2 * Math.PI * freq * local) * env * (v.gain ?? 0.5);
    }
    out[i] = acc;
  }
  return out;
}

const sounds = {
  // short 1200Hz→600Hz sine 60ms with fast decay
  'click.wav': () => synth(0.06, [{ from: 1200, to: 600, duration: 0.06, gain: 0.55, decay: 2.4 }]),
  // rising chirp 500→1100Hz 120ms
  'tab-open.wav': () => synth(0.12, [{ from: 500, to: 1100, duration: 0.12, gain: 0.45, decay: 1.4, curve: 0.7 }]),
  // falling chirp 1000→400Hz 110ms
  'tab-close.wav': () => synth(0.11, [{ from: 1000, to: 400, duration: 0.11, gain: 0.45, decay: 1.4 }]),
  // soft 660Hz blip 90ms
  'navigate.wav': () => synth(0.09, [{ from: 660, to: 660, duration: 0.09, gain: 0.4, decay: 2.0 }]),
  // two-tone 880→1320Hz 80ms
  'toggle.wav': () =>
    synth(0.08, [
      { from: 880, to: 880, duration: 0.04, gain: 0.45, decay: 1.2 },
      { from: 1320, to: 1320, duration: 0.04, gain: 0.45, decay: 1.6, delay: 0.04 },
    ]),
  // pleasant 660+990 chord 180ms
  'download.wav': () =>
    synth(0.18, [
      { from: 660, to: 660, duration: 0.18, gain: 0.32, decay: 1.6 },
      { from: 990, to: 990, duration: 0.18, gain: 0.28, decay: 1.6 },
    ]),
  // descending 440→220Hz 220ms
  'error.wav': () => synth(0.22, [{ from: 440, to: 220, duration: 0.22, gain: 0.5, decay: 1.2 }]),
};

function generate() {
  fs.mkdirSync(outDir, { recursive: true });
  for (const [name, make] of Object.entries(sounds)) {
    const bytes = writeWav(path.join(outDir, name), make());
    console.log(`${name}: ${bytes} bytes`);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) generate();

export { generate, outDir };
