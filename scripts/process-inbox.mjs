import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INBOX_DIR = path.join(ROOT, 'samples', 'inbox');
const SAMPLES_DIR = path.join(ROOT, 'samples');
const ARCHIVE_DIR = path.join(ROOT, 'samples', '.raw-archive');
const SAMPLES_JS = path.join(ROOT, 'apps', 'sequencer', 'samples.js');

const AUDIO_EXTS = new Set(['.m4a', '.wav', '.aif', '.aiff', '.mp3', '.caf', '.ogg', '.flac']);

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => ({ ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' })[c])
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function titleCase(name) {
  return name
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

const files = fs
  .readdirSync(INBOX_DIR, { withFileTypes: true })
  .filter((d) => d.isFile() && AUDIO_EXTS.has(path.extname(d.name).toLowerCase()))
  .map((d) => d.name)
  .sort();

if (files.length === 0) {
  console.log('No audio files found in samples/inbox/.');
  process.exit(0);
}

const rawJs = fs.readFileSync(SAMPLES_JS, 'utf8');
const startIdx = rawJs.indexOf('[');
const endIdx = rawJs.lastIndexOf(']');
const kit = JSON.parse(rawJs.slice(startIdx, endIdx + 1));

fs.mkdirSync(ARCHIVE_DIR, { recursive: true });

for (const file of files) {
  const srcPath = path.join(INBOX_DIR, file);
  const baseName = path.basename(file, path.extname(file));
  const id = slugify(baseName);
  const wavPath = path.join(SAMPLES_DIR, `${id}.wav`);
  const tmpWav = path.join(SAMPLES_DIR, `.tmp_${id}.wav`);

  // 1. Decode to 48kHz 16-bit PCM mono WAV via macOS afconvert
  execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@48000', '-c', '1', srcPath, tmpWav]);

  // 2. Peak-relative transient trim, fade-in/out, peak-normalize to -1 dBFS & compute 300Hz lowRatio
  const pyOut = execFileSync(
    'python3',
    [
      '-c',
      `
import sys, wave, struct, math
src, dst = sys.argv[1], sys.argv[2]
with wave.open(src, 'rb') as w:
    frames = w.readframes(w.getnframes())
samples = list(struct.unpack('<' + 'h' * (len(frames) // 2), frames))
peak = max((abs(s) for s in samples), default=1)
start_thr = max(1, int(peak * 0.08))
end_thr = max(1, int(peak * 0.015))
s_idx = 0
for i, v in enumerate(samples):
    if abs(v) >= start_thr:
        s_idx = max(0, i - 288)
        break
e_idx = len(samples)
for i in range(len(samples) - 1, -1, -1):
    if abs(samples[i]) >= end_thr:
        e_idx = min(len(samples), i + 1920)
        break
if e_idx > s_idx:
    samples = samples[s_idx:e_idx]
if len(samples) > 120000:
    samples = samples[:120000]
fade_in = min(96, len(samples))
for i in range(fade_in):
    samples[i] = int(round(samples[i] * (i / float(fade_in))))
fade_out = min(720, len(samples))
for i in range(fade_out):
    idx = len(samples) - 1 - i
    samples[idx] = int(round(samples[idx] * (i / float(fade_out))))
peak2 = max((abs(s) for s in samples), default=1)
target = int(32767 * (10 ** (-1 / 20)))
if peak2 > 0:
    gain = target / peak2
    samples = [max(-32768, min(32767, int(round(s * gain)))) for s in samples]
alpha = 2 * math.pi * 300 / (48000 + 2 * math.pi * 300)
lp = 0.0
e_tot = 0.0
e_low = 0.0
for x in samples:
    xf = x / 32768.0
    lp += alpha * (xf - lp)
    e_tot += xf * xf
    e_low += lp * lp
low_ratio = e_low / max(e_tot, 1e-9)
with wave.open(dst, 'wb') as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(48000)
    w.writeframes(struct.pack('<' + 'h' * len(samples), *samples))
print(f"{low_ratio:.4f}")
`,
      tmpWav,
      wavPath,
    ],
    { encoding: 'utf8' },
  ).trim();
  const lowRatio = Number.parseFloat(pyOut) || 0.5;
  fs.unlinkSync(tmpWav);

  // 3. Embed into apps/sequencer/samples.js
  const b64 = fs.readFileSync(wavPath).toString('base64');
  const existingIdx = kit.findIndex((item) => item.id === id);
  if (existingIdx >= 0) {
    kit[existingIdx].b64 = b64;
    console.log(`Updated "${id}" in samples.js and ${path.relative(ROOT, wavPath)}`);
  } else {
    const nextNum = String(kit.length + 1).padStart(2, '0');
    const maxMidi = kit.reduce((m, x) => Math.max(m, x.midi || 35), 35);
    const group = /kick|bass|sub/.test(id)
      ? 'kick'
      : /hat|crash|cymbal/.test(id)
        ? 'hat'
        : /click|bottle/.test(id)
          ? 'click'
          : lowRatio >= 0.75
            ? 'kick'
            : lowRatio <= 0.36
              ? 'hat'
              : 'perc';
    kit.push({
      id,
      midi: maxMidi + 1,
      label: `${nextNum} ${titleCase(baseName)}`,
      group,
      choke: 0,
      vol: 0.9,
      pitch: 0,
      delay: 0.0,
      rev: 0.05,
      b64,
    });
    console.log(`Added "${id}" [${group}, lowRatio=${lowRatio.toFixed(2)}] (MIDI ${maxMidi + 1}) to samples.js`);
  }

  // 4. Move processed raw file out of inbox
  fs.renameSync(srcPath, path.join(ARCHIVE_DIR, file));
}

const outJs = `// Embedded 48kHz Found-Sound Techno Kit (offline-ready, zero CORS)\nwindow.FOUND_SOUND_KIT = ${JSON.stringify(kit)};\n`;
fs.writeFileSync(SAMPLES_JS, outJs, 'utf8');
