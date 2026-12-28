// Vocal Lab — offline-ready vocal cutter, distortion/mangler, BPM gate & kit/arrangement exporter
(function () {
  const tekno = window.__tekno;
  const mount = document.getElementById('vocalMount');
  if (!tekno || !mount) return;
  const engine = window.__teknoEngine;
  const isNative = Boolean(engine && engine.isNative);

  const STORAGE_KEY = 'tekno_vocal_lab_v1';
  const sectionEl = document.getElementById('vocalRack');
  const toggleBtn = document.getElementById('vocalToggle');
  const bodyEl = document.getElementById('vocalBody');
  const summaryEl = document.getElementById('vocalSummary');
  const badgeEl = document.getElementById('vocalBadge');

  const DEFAULTS = {
    startPct: 0,
    endPct: 1,
    loop: false,
    reverse: false,
    pitch: 0,
    fadeMs: 12,
    drive: 0,
    crush: 0,
    ring: 0,
    ringHz: 110,
    hpf: 0,
    lpf: 100,
    res: 10,
    gate: 0,
    gateDiv: 16,
    vol: 100,
    dly: 20,
    rev: 20,
    loopSteps: 16,
  };

  const PRESETS = {
    clean: {
      drive: 0, crush: 0, ring: 0, hpf: 0, lpf: 100, res: 10, gate: 0, dly: 15, rev: 15, pitch: 0,
    },
    megaphone: {
      drive: 58, crush: 12, ring: 0, hpf: 62, lpf: 48, res: 42, gate: 0, dly: 28, rev: 10, pitch: 0,
    },
    acid_crush: {
      drive: 72, crush: 68, ring: 22, ringHz: 95, hpf: 28, lpf: 64, res: 55, gate: 65, gateDiv: 16, dly: 35, rev: 18, pitch: -2,
    },
    dark_robot: {
      drive: 42, crush: 25, ring: 80, ringHz: 68, hpf: 22, lpf: 70, res: 24, gate: 0, dly: 25, rev: 32, pitch: -7,
    },
    ghost_dub: {
      drive: 18, crush: 0, ring: 0, hpf: 48, lpf: 56, res: 20, gate: 45, gateDiv: 8, dly: 80, rev: 78, pitch: -5,
    },
  };

  function loadFxState() {
    const base = { ...DEFAULTS };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        for (const k of Object.keys(DEFAULTS)) {
          if (saved[k] !== undefined) base[k] = saved[k];
        }
      }
    } catch (_) {}
    base.startPct = Math.max(0, Math.min(0.99, Number(base.startPct) || 0));
    base.endPct = Math.max(base.startPct + 0.01, Math.min(1, Number(base.endPct) || 1));
    base.gateDiv = base.gateDiv === 8 ? 8 : 16;
    base.loopSteps = [8, 16, 32].includes(base.loopSteps) ? base.loopSteps : 16;
    base.loop = Boolean(base.loop);
    base.reverse = Boolean(base.reverse);
    return base;
  }

  const fx = loadFxState();
  function saveFxState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(fx)); } catch (_) {}
  }

  const hpfHz = (v) => 20 * Math.pow(150, v / 100);     // 20 Hz -> 3 kHz
  const lpfHz = (v) => 300 * Math.pow(60, v / 100);     // 300 Hz -> 18 kHz
  const resQ = (v) => 0.7 + (v / 100) * 14;
  const fmtHz = (hz) => (hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${Math.round(hz)} Hz`);
  const pitchRate = (st) => Math.pow(2, (st || 0) / 12);

  function makeDriveCurve(pct) {
    const n = 2048;
    const c = new Float32Array(n);
    const amt = Math.max(0, Math.min(100, pct)) / 100;
    if (amt <= 0.001) {
      for (let i = 0; i < n; i++) c[i] = (i * 2) / (n - 1) - 1;
      return c;
    }
    const k = 1 + amt * 14;
    const norm = Math.tanh(k);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      // Slight asymmetry for grittier vocal harmonics
      c[i] = Math.tanh(x * k + (x > 0 ? amt * 0.12 : 0)) / norm;
    }
    return c;
  }

  function makeCrushCurve(pct) {
    const n = 2048;
    const c = new Float32Array(n);
    const amt = Math.max(0, Math.min(100, pct)) / 100;
    if (amt <= 0.001) {
      for (let i = 0; i < n; i++) c[i] = (i * 2) / (n - 1) - 1;
      return c;
    }
    const bits = 12 - amt * 9.5; // 12-bit -> 2.5-bit
    const levels = Math.max(4, Math.round(Math.pow(2, bits)));
    const half = levels / 2;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      c[i] = Math.max(-1, Math.min(1, Math.round(x * half) / half));
    }
    return c;
  }

  function base64ToArrayBuffer(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function buildCutBuffer(ctx, srcBuf, startPct, endPct, reverse, fadeMs) {
    const total = srcBuf.length;
    const sIdx = Math.max(0, Math.min(total - 2, Math.floor(startPct * total)));
    const eIdx = Math.max(sIdx + 1, Math.min(total, Math.floor(endPct * total)));
    const len = eIdx - sIdx;
    const out = ctx.createBuffer(srcBuf.numberOfChannels, len, srcBuf.sampleRate);
    const fadeSamples = Math.min(Math.floor(len / 2), Math.round((Math.max(0, fadeMs) / 1000) * srcBuf.sampleRate));

    for (let ch = 0; ch < srcBuf.numberOfChannels; ch++) {
      const src = srcBuf.getChannelData(ch);
      const dst = out.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        dst[i] = reverse ? src[eIdx - 1 - i] : src[sIdx + i];
      }
      for (let i = 0; i < fadeSamples; i++) {
        const g = i / Math.max(1, fadeSamples);
        dst[i] *= g;
        dst[len - 1 - i] *= g;
      }
    }
    return out;
  }

  function buildVocalFxGraph(ctx, state, bpm, destDry, destDly, destRev, startTime) {
    const input = ctx.createGain();
    input.gain.value = 1;

    const drivePre = ctx.createGain();
    drivePre.gain.value = 1 + (state.drive / 100) * 4.5;
    const driveShaper = ctx.createWaveShaper();
    driveShaper.curve = makeDriveCurve(state.drive);
    driveShaper.oversample = '2x';
    const drivePost = ctx.createGain();
    drivePost.gain.value = 1 / (1 + (state.drive / 100) * 0.45);

    const crushShaper = ctx.createWaveShaper();
    crushShaper.curve = makeCrushCurve(state.crush);
    crushShaper.oversample = 'none';

    const ringAmt = state.ring / 100;
    const ringVca = ctx.createGain();
    ringVca.gain.value = 1 - ringAmt;
    const ringOsc = ctx.createOscillator();
    ringOsc.type = 'sine';
    ringOsc.frequency.value = state.ringHz;
    const ringDepth = ctx.createGain();
    ringDepth.gain.value = ringAmt;
    ringOsc.connect(ringDepth);
    ringDepth.connect(ringVca.gain);

    const hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = hpfHz(state.hpf);
    hpf.Q.value = resQ(state.res);

    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = lpfHz(state.lpf);
    lpf.Q.value = resQ(state.res);

    const gateAmt = state.gate / 100;
    const gateVca = ctx.createGain();
    gateVca.gain.value = 1 - gateAmt * 0.5;
    const gateOsc = ctx.createOscillator();
    gateOsc.type = 'square';
    gateOsc.frequency.value = (bpm / 60) * (state.gateDiv === 8 ? 2 : 4);
    const gateDepth = ctx.createGain();
    gateDepth.gain.value = gateAmt * 0.5;
    gateOsc.connect(gateDepth);
    gateDepth.connect(gateVca.gain);

    const outGain = ctx.createGain();
    outGain.gain.value = state.vol / 100;

    input.connect(drivePre);
    drivePre.connect(driveShaper);
    driveShaper.connect(drivePost);
    drivePost.connect(crushShaper);
    crushShaper.connect(ringVca);
    ringVca.connect(hpf);
    hpf.connect(lpf);
    lpf.connect(gateVca);
    gateVca.connect(outGain);
    outGain.connect(destDry);

    let dlyGain = null;
    if (destDly) {
      dlyGain = ctx.createGain();
      dlyGain.gain.value = state.dly / 100;
      outGain.connect(dlyGain);
      dlyGain.connect(destDly);
    }
    let revGain = null;
    if (destRev) {
      revGain = ctx.createGain();
      revGain.gain.value = state.rev / 100;
      outGain.connect(revGain);
      revGain.connect(destRev);
    }

    ringOsc.start(startTime);
    gateOsc.start(startTime);

    return {
      in: input,
      drivePre,
      driveShaper,
      drivePost,
      crushShaper,
      ringVca,
      ringOsc,
      ringDepth,
      hpf,
      lpf,
      gateVca,
      gateOsc,
      gateDepth,
      outGain,
      dlyGain,
      revGain,
      stop(t) {
        try { ringOsc.stop(t); } catch (_) {}
        try { gateOsc.stop(t); } catch (_) {}
      },
    };
  }

  // ---------- Working Buffer State ----------
  let originalBuffer = null;
  let workBuffer = null;
  let loadedId = '';
  let loadedName = '';
  let activePlay = null; // { src, graph, ctx, startTime, durationSec, loop }
  let nativePlaying = false;
  let rafId = null;

  function sendVocalBufferToNative(buf) {
    if (!isNative || !buf) return;
    engine.send('vocal.loadBuffer', {
      id: loadedId || 'vocal',
      b64Wav: engine.audioBufferToBase64Wav(buf),
    });
  }

  if (isNative) {
    engine.on('vocalPlayProgress', (ev) => {
      if (ev.ended) {
        nativePlaying = false;
        syncToolbarUI();
        drawWaveform(null);
      } else if (nativePlaying) {
        drawWaveform(typeof ev.pct === 'number' ? ev.pct : null);
      }
    });
  }
  let dragMode = null; // null | 'start' | 'end' | 'move'
  let dragAnchorPct = 0;
  let dragInitStart = 0;
  let dragInitEnd = 1;

  // ---------- Build UI ----------
  mount.innerHTML = `
    <div class="vocal-toolbar">
      <select class="surge-select vocal-select" id="vocalSelect" title="Select an extracted vocal from samples/vocals/"></select>
      <button type="button" class="btn-mini vocal-load-btn" title="Load any local audio file into Vocal Lab">LOAD FILE</button>
      <input type="file" id="vocalFileInput" accept="audio/*" hidden />
      <button type="button" class="btn-mini vocal-play-btn">▶ PLAY CUT</button>
      <button type="button" class="seg-btn vocal-loop-btn" title="Loop selected cut">LOOP</button>
      <button type="button" class="seg-btn vocal-rev-btn" title="Reverse selected cut">REV</button>
      <button type="button" class="btn-mini vocal-trim-btn" title="Auto-trim silence to selection">TRIM</button>
      <button type="button" class="btn-mini vocal-crop-btn" title="Crop waveform to selection">CROP</button>
      <button type="button" class="btn-mini vocal-undo-btn" title="Undo crop back to full vocal" disabled>UNDO</button>
      <button type="button" class="btn-mini vocal-resetcut-btn" title="Select full vocal">RESET CUT</button>
    </div>
    <div class="vocal-presets">
      <span class="arr-pal-label">PRESET:</span>
      <button type="button" class="btn-mini" data-preset="clean">CLEAN</button>
      <button type="button" class="btn-mini" data-preset="megaphone">MEGAPHONE</button>
      <button type="button" class="btn-mini" data-preset="acid_crush">ACID CRUSH</button>
      <button type="button" class="btn-mini" data-preset="dark_robot">DARK ROBOT</button>
      <button type="button" class="btn-mini" data-preset="ghost_dub">GHOST DUB</button>
      <span class="vocal-time-readout" id="vocalTimeReadout">No vocal loaded</span>
    </div>
    <div class="vocal-wave-box" id="vocalWaveBox" title="Drag handles to cut · drag inside to move window · drop any audio file here">
      <canvas class="vocal-wave-canvas" id="vocalWaveCanvas" width="960" height="92"></canvas>
      <div class="vocal-wave-empty" id="vocalWaveEmpty">Drop any audio file here, click <b>LOAD FILE</b>, or put songs in <code>samples/vocals/inbox/</code> and run <code>npm run process:vocals</code>.</div>
    </div>
    <div class="synth-grid vocal-grid" id="vocalGrid"></div>
    <div class="vocal-export-row">
      <span class="arr-pal-label">SLICE:</span>
      <input type="text" class="sseq-name-input vocal-name-input" placeholder="Slice name…" maxlength="24" />
      <div class="seg-group vocal-loopsteps-group" title="Loop length when sending to Synth Loops / Arrangement">
        <button type="button" class="seg-btn" data-steps="8">8 ST</button>
        <button type="button" class="seg-btn" data-steps="16">16 ST</button>
        <button type="button" class="seg-btn" data-steps="32">32 ST</button>
      </div>
      <button type="button" class="btn-mini vocal-send-kit" title="Render processed cut and add as a Drum Sequencer pad">→ DRUM PAD</button>
      <button type="button" class="btn-mini vocal-send-loop" title="Render BPM-synced loop and add to Synth Loops / Arrangement View">→ LOOP / ARR</button>
      <button type="button" class="btn-export vocal-export-wav" title="Download processed vocal cut as WAV">⬇ WAV</button>
    </div>
  `;

  const selectEl = mount.querySelector('#vocalSelect');
  const loadBtn = mount.querySelector('.vocal-load-btn');
  const fileInput = mount.querySelector('#vocalFileInput');
  const playBtn = mount.querySelector('.vocal-play-btn');
  const loopBtn = mount.querySelector('.vocal-loop-btn');
  const revBtn = mount.querySelector('.vocal-rev-btn');
  const trimBtn = mount.querySelector('.vocal-trim-btn');
  const cropBtn = mount.querySelector('.vocal-crop-btn');
  const undoBtn = mount.querySelector('.vocal-undo-btn');
  const resetCutBtn = mount.querySelector('.vocal-resetcut-btn');
  const timeReadoutEl = mount.querySelector('#vocalTimeReadout');
  const waveBox = mount.querySelector('#vocalWaveBox');
  const canvas = mount.querySelector('#vocalWaveCanvas');
  const emptyEl = mount.querySelector('#vocalWaveEmpty');
  const gridEl = mount.querySelector('#vocalGrid');
  const nameInput = mount.querySelector('.vocal-name-input');
  const loopStepsGroup = mount.querySelector('.vocal-loopsteps-group');
  const sendKitBtn = mount.querySelector('.vocal-send-kit');
  const sendLoopBtn = mount.querySelector('.vocal-send-loop');
  const exportWavBtn = mount.querySelector('.vocal-export-wav');

  const sliderRefs = {};

  const SECTIONS = [
    ['TIME & PITCH', [
      ['rng', 'pitch', 'PITCH', -24, 24, 1, (v) => `${v > 0 ? '+' : ''}${v} st`],
      ['rng', 'fadeMs', 'FADE', 0, 120, 1, (v) => `${v} ms`],
      ['rng', 'vol', 'VOLUME', 0, 150, 1, (v) => `${v}%`],
    ]],
    ['DISTORT & MANGLE', [
      ['rng', 'drive', 'DRIVE', 0, 100, 1, (v) => `${v}%`],
      ['rng', 'crush', 'BITCRUSH', 0, 100, 1, (v) => (v === 0 ? 'OFF' : `${v}%`)],
      ['rng', 'ring', 'RING MOD', 0, 100, 1, (v) => `${v}%`],
      ['rng', 'ringHz', 'RING FREQ', 30, 800, 1, (v) => `${v} Hz`],
    ]],
    ['FILTER & GATE', [
      ['rng', 'hpf', 'HPF', 0, 100, 1, (v) => fmtHz(hpfHz(v))],
      ['rng', 'lpf', 'LPF', 0, 100, 1, (v) => fmtHz(lpfHz(v))],
      ['rng', 'res', 'RES', 0, 100, 1, (v) => resQ(v).toFixed(1)],
      ['rng', 'gate', 'GATE', 0, 100, 1, (v) => (v === 0 ? 'OFF' : `${v}%`)],
      ['seg', 'gateDiv', 'GATE RATE', [[8, '1/8'], [16, '1/16']]],
    ]],
    ['SENDS', [
      ['rng', 'dly', 'DUB DELAY', 0, 100, 1, (v) => `${v}%`],
      ['rng', 'rev', 'REVERB', 0, 100, 1, (v) => `${v}%`],
    ]],
  ];

  function renderControls() {
    gridEl.innerHTML = '';
    SECTIONS.forEach(([title, ctrls]) => {
      const sec = document.createElement('div');
      sec.className = 'synth-sec';
      sec.innerHTML = `<div class="synth-sec-title">${title}</div>`;
      ctrls.forEach((c) => {
        const [type, key, label] = c;
        const row = document.createElement('div');
        row.className = 'synth-row';
        if (type === 'rng') {
          const [, , , min, max, step, fmt] = c;
          row.innerHTML = `<label>${label} <span></span></label><input type="range" min="${min}" max="${max}" step="${step}" />`;
          const inp = row.querySelector('input');
          const val = row.querySelector('span');
          inp.value = String(fx[key]);
          val.textContent = fmt(fx[key]);
          inp.addEventListener('input', () => {
            fx[key] = Number(inp.value);
            val.textContent = fmt(fx[key]);
            syncLiveFx();
            updateTimeReadout();
            saveFxState();
          });
          inp.addEventListener('dblclick', () => {
            inp.value = String(DEFAULTS[key]);
            inp.dispatchEvent(new Event('input'));
          });
          sliderRefs[key] = { type: 'rng', inp, val, fmt };
        } else if (type === 'seg') {
          row.innerHTML = `<label>${label}</label><div class="seg-group"></div>`;
          const grp = row.querySelector('.seg-group');
          const btns = [];
          c[3].forEach(([v, text]) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'seg-btn' + (fx[key] === v ? ' active' : '');
            b.textContent = text;
            b.addEventListener('click', () => {
              fx[key] = v;
              btns.forEach((x) => x.b.classList.toggle('active', x.v === v));
              syncLiveFx();
              saveFxState();
            });
            grp.appendChild(b);
            btns.push({ b, v });
          });
          sliderRefs[key] = { type: 'seg', btns };
        }
        sec.appendChild(row);
      });
      gridEl.appendChild(sec);
    });
  }

  function syncToolbarUI() {
    const playing = Boolean(activePlay || nativePlaying);
    playBtn.textContent = playing ? '■ STOP' : '▶ PLAY CUT';
    playBtn.classList.toggle('playing', playing);
    loopBtn.classList.toggle('active', fx.loop);
    revBtn.classList.toggle('active', fx.reverse);
    undoBtn.disabled = !originalBuffer || workBuffer === originalBuffer;
    loopStepsGroup.querySelectorAll('[data-steps]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.steps) === fx.loopSteps);
    });
    if (badgeEl) {
      badgeEl.hidden = !playing;
      badgeEl.textContent = 'PLAYING';
    }
    if (summaryEl) {
      summaryEl.textContent = loadedName
        ? `${loadedName} · ${workBuffer ? workBuffer.duration.toFixed(2) + 's' : ''} · cut & distort`
        : 'cut · pitch · distort · crush · gate · send to kit / arrangement';
    }
    if (emptyEl) emptyEl.hidden = Boolean(workBuffer);
    if (window.__teknoTouchBar && window.__teknoTouchBar.requestSync) {
      window.__teknoTouchBar.requestSync();
    }
  }

  function syncControlsUI() {
    Object.entries(sliderRefs).forEach(([key, ref]) => {
      if (ref.type === 'rng') {
        ref.inp.value = String(fx[key]);
        ref.val.textContent = ref.fmt(fx[key]);
      } else if (ref.type === 'seg') {
        ref.btns.forEach(({ b, v }) => b.classList.toggle('active', fx[key] === v));
      }
    });
    syncToolbarUI();
  }

  function syncLiveFx() {
    if (isNative) {
      if (nativePlaying) {
        engine.send('vocal.updateLiveFx', { fx: { ...fx }, bpm: tekno.getBpm() });
      }
      return;
    }
    if (!activePlay) return;
    const { graph, src, ctx } = activePlay;
    const now = ctx.currentTime;
    const bpm = tekno.getBpm();
    src.playbackRate.setTargetAtTime(pitchRate(fx.pitch), now, 0.015);
    graph.drivePre.gain.setTargetAtTime(1 + (fx.drive / 100) * 4.5, now, 0.015);
    graph.driveShaper.curve = makeDriveCurve(fx.drive);
    graph.drivePost.gain.setTargetAtTime(1 / (1 + (fx.drive / 100) * 0.45), now, 0.015);
    graph.crushShaper.curve = makeCrushCurve(fx.crush);
    const ringAmt = fx.ring / 100;
    graph.ringVca.gain.setTargetAtTime(1 - ringAmt, now, 0.015);
    graph.ringOsc.frequency.setTargetAtTime(fx.ringHz, now, 0.015);
    graph.ringDepth.gain.setTargetAtTime(ringAmt, now, 0.015);
    graph.hpf.frequency.setTargetAtTime(hpfHz(fx.hpf), now, 0.015);
    graph.hpf.Q.setTargetAtTime(resQ(fx.res), now, 0.015);
    graph.lpf.frequency.setTargetAtTime(lpfHz(fx.lpf), now, 0.015);
    graph.lpf.Q.setTargetAtTime(resQ(fx.res), now, 0.015);
    const gateAmt = fx.gate / 100;
    graph.gateVca.gain.setTargetAtTime(1 - gateAmt * 0.5, now, 0.015);
    graph.gateOsc.frequency.setTargetAtTime((bpm / 60) * (fx.gateDiv === 8 ? 2 : 4), now, 0.015);
    graph.gateDepth.gain.setTargetAtTime(gateAmt * 0.5, now, 0.015);
    graph.outGain.gain.setTargetAtTime(fx.vol / 100, now, 0.015);
    if (graph.dlyGain) graph.dlyGain.gain.setTargetAtTime(fx.dly / 100, now, 0.015);
    if (graph.revGain) graph.revGain.gain.setTargetAtTime(fx.rev / 100, now, 0.015);
  }

  function updateTimeReadout() {
    if (!workBuffer) {
      timeReadoutEl.textContent = 'No vocal loaded';
      return;
    }
    const dur = workBuffer.duration;
    const s = fx.startPct * dur;
    const e = fx.endPct * dur;
    const cutLen = Math.max(0.01, e - s);
    const effLen = cutLen / pitchRate(fx.pitch);
    timeReadoutEl.textContent = `${s.toFixed(2)}s – ${e.toFixed(2)}s (${effLen.toFixed(2)}s @ ${fx.pitch >= 0 ? '+' : ''}${fx.pitch}st)`;
  }

  function drawWaveform(playPct = null) {
    const g = canvas.getContext && canvas.getContext('2d');
    if (!g) return;
    const w = canvas.width || 960;
    const h = canvas.height || 92;
    g.clearRect(0, 0, w, h);
    if (!workBuffer) return;

    const data = workBuffer.getChannelData(0);
    const len = data.length;
    const mid = h / 2;
    const bins = Math.min(w, 480);
    const step = Math.max(1, Math.floor(len / bins));
    const bw = w / bins;

    for (let i = 0; i < bins; i++) {
      const start = i * step;
      const end = Math.min(len, start + step);
      let peak = 0;
      for (let j = start; j < end; j++) {
        const a = Math.abs(data[j]);
        if (a > peak) peak = a;
      }
      const pct = i / bins;
      const inCut = pct >= fx.startPct && pct <= fx.endPct;
      g.fillStyle = inCut ? 'rgba(194, 120, 255, 0.88)' : 'rgba(194, 120, 255, 0.2)';
      const bh = Math.max(2, peak * (h - 10));
      g.fillRect(i * bw, mid - bh / 2, Math.max(1, bw - 0.5), bh);
    }

    const sx = fx.startPct * w;
    const ex = fx.endPct * w;

    // Dim exterior regions
    g.fillStyle = 'rgba(0, 0, 0, 0.48)';
    g.fillRect(0, 0, sx, h);
    g.fillRect(ex, 0, w - ex, h);

    // Selection frame & draggable handles
    g.strokeStyle = '#c278ff';
    g.lineWidth = 2;
    g.strokeRect(sx + 1, 1, Math.max(2, ex - sx - 2), h - 2);
    g.fillStyle = '#f2a93b';
    g.fillRect(sx, 0, 5, h);
    g.fillRect(Math.max(0, ex - 5), 0, 5, h);

    if (playPct !== null && playPct >= 0 && playPct <= 1) {
      const px = playPct * w;
      g.fillStyle = '#ffffff';
      g.fillRect(px - 1, 0, 2, h);
    }
  }

  function stopPlayback() {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (isNative) {
      if (nativePlaying) {
        nativePlaying = false;
        engine.send('vocal.stopPreview', {});
      }
      syncToolbarUI();
      drawWaveform(null);
      return;
    }
    if (!activePlay) {
      syncToolbarUI();
      return;
    }
    const { src, graph, ctx } = activePlay;
    activePlay = null;
    try { src.onended = null; src.stop(); } catch (_) {}
    graph.stop(ctx.currentTime);
    syncToolbarUI();
    drawWaveform(null);
  }

  function startPlayheadLoop() {
    if (typeof requestAnimationFrame !== 'function') return;
    const tick = () => {
      if (!activePlay) return;
      const elapsed = Math.max(0, activePlay.ctx.currentTime - activePlay.startTime);
      const effDur = Math.max(0.01, activePlay.durationSec / pitchRate(fx.pitch));
      let norm = elapsed / effDur;
      if (activePlay.loop) norm = norm % 1;
      else norm = Math.min(1, norm);
      const pct = fx.reverse
        ? fx.endPct - norm * (fx.endPct - fx.startPct)
        : fx.startPct + norm * (fx.endPct - fx.startPct);
      drawWaveform(pct);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  async function playCut() {
    if (!workBuffer) {
      tekno.setStatus('Load a vocal sample first (or run npm run process:vocals)');
      return;
    }
    if (isNative) {
      if (nativePlaying) {
        stopPlayback();
        return;
      }
      await tekno.ensureAudio();
      sendVocalBufferToNative(workBuffer);
      nativePlaying = true;
      engine.send('vocal.playPreview', { fx: { ...fx }, bpm: tekno.getBpm() });
      syncToolbarUI();
      return;
    }
    if (activePlay) {
      stopPlayback();
      return;
    }
    await tekno.ensureAudio();
    const ctx = tekno.ctx();
    const cutBuf = buildCutBuffer(ctx, workBuffer, fx.startPct, fx.endPct, fx.reverse, fx.fadeMs);
    const now = ctx.currentTime + 0.01;
    const graph = buildVocalFxGraph(ctx, fx, tekno.getBpm(), tekno.drive(), tekno.delay(), tekno.reverb(), now);
    const src = ctx.createBufferSource();
    src.buffer = cutBuf;
    src.playbackRate.value = pitchRate(fx.pitch);
    src.loop = fx.loop;
    src.connect(graph.in);
    src.onended = () => {
      if (activePlay && activePlay.src === src) stopPlayback();
    };
    activePlay = { src, graph, ctx, startTime: now, durationSec: cutBuf.duration, loop: fx.loop };
    src.start(now);
    syncToolbarUI();
    startPlayheadLoop();
  }

  function loadBuffer(buffer, name = 'Vocal', id = '') {
    stopPlayback();
    originalBuffer = buffer;
    workBuffer = buffer;
    loadedName = name;
    loadedId = id || name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    fx.startPct = 0;
    fx.endPct = 1;
    if (nameInput && !nameInput.value.trim()) nameInput.value = name.slice(0, 20);
    sendVocalBufferToNative(buffer);
    saveFxState();
    syncToolbarUI();
    updateTimeReadout();
    drawWaveform(null);
  }

  async function loadLibraryEntry(entryId) {
    const lib = Array.isArray(window.VOCAL_LIBRARY) ? window.VOCAL_LIBRARY : [];
    const entry = lib.find((v) => v.id === entryId);
    if (!entry) return;
    await tekno.ensureAudio();
    const ab = base64ToArrayBuffer(entry.b64);
    const buf = isNative ? await engine.decodeWavArrayBuffer(ab, 48000) : await tekno.ctx().decodeAudioData(ab);
    nameInput.value = entry.label.slice(0, 20);
    loadBuffer(buf, entry.label, entry.id);
    tekno.setStatus(`Loaded vocal "${entry.label}" (${buf.duration.toFixed(2)}s)`);
  }

  async function loadLocalFile(file) {
    if (!file) return;
    try {
      await tekno.ensureAudio();
      const ab = await file.arrayBuffer();
      const buf = isNative ? await engine.decodeWavArrayBuffer(ab, 48000) : await tekno.ctx().decodeAudioData(ab);
      const label = file.name.replace(/\.[^.]+$/, '').slice(0, 24);
      nameInput.value = label.slice(0, 20);
      loadBuffer(buf, label, '');
      tekno.setStatus(`Loaded local file "${label}" (${buf.duration.toFixed(2)}s)`);
    } catch (err) {
      tekno.setStatus('Could not decode audio file: ' + err.message);
    }
  }

  function populateLibrarySelect() {
    const lib = Array.isArray(window.VOCAL_LIBRARY) ? window.VOCAL_LIBRARY : [];
    selectEl.innerHTML = '';
    if (lib.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No extracted vocals yet (samples/vocals/inbox/)';
      selectEl.appendChild(opt);
      return;
    }
    lib.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = `${v.label} (${v.durationSec}s)`;
      selectEl.appendChild(opt);
    });
  }

  function autoTrimSelection() {
    if (!workBuffer) return;
    const data = workBuffer.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
    if (peak < 1e-5) return;
    const thr = peak * 0.05;
    let s = 0;
    let e = data.length - 1;
    while (s < e && Math.abs(data[s]) < thr) s += 1;
    while (e > s && Math.abs(data[e]) < thr) e -= 1;
    const pad = Math.round(workBuffer.sampleRate * 0.015);
    fx.startPct = Math.max(0, (s - pad) / data.length);
    fx.endPct = Math.min(1, (e + pad) / data.length);
    if (fx.endPct - fx.startPct < 0.01) fx.endPct = Math.min(1, fx.startPct + 0.01);
    saveFxState();
    updateTimeReadout();
    drawWaveform(null);
  }

  function cropToSelection() {
    if (!workBuffer) return;
    stopPlayback();
    const ctx = isNative ? engine.getOfflineCtx() : tekno.ctx();
    if (!ctx) return;
    workBuffer = buildCutBuffer(ctx, workBuffer, fx.startPct, fx.endPct, false, 4);
    fx.startPct = 0;
    fx.endPct = 1;
    sendVocalBufferToNative(workBuffer);
    saveFxState();
    syncToolbarUI();
    updateTimeReadout();
    drawWaveform(null);
    tekno.setStatus(`Cropped vocal to ${workBuffer.duration.toFixed(2)}s (UNDO restores full stem)`);
  }

  function undoCrop() {
    if (!originalBuffer || workBuffer === originalBuffer) return;
    stopPlayback();
    workBuffer = originalBuffer;
    fx.startPct = 0;
    fx.endPct = 1;
    sendVocalBufferToNative(workBuffer);
    saveFxState();
    syncToolbarUI();
    updateTimeReadout();
    drawWaveform(null);
  }

  function applyPreset(presetKey) {
    const p = PRESETS[presetKey];
    if (!p) return;
    Object.assign(fx, p);
    syncControlsUI();
    syncLiveFx();
    updateTimeReadout();
    saveFxState();
  }

  // ---------- Offline Rendering & Export ----------
  async function renderCutOffline({ withMasterFx = false, targetSteps = null } = {}) {
    if (!workBuffer) throw new Error('Load a vocal sample first');
    await tekno.ensureAudio();
    const sr = workBuffer.sampleRate || 48000;
    const bpm = tekno.getBpm();
    const rate = pitchRate(fx.pitch);

    const tmpCtx = tekno.ctx();
    const cutBuf = buildCutBuffer(tmpCtx, workBuffer, fx.startPct, fx.endPct, fx.reverse, fx.fadeMs);
    const effCutDur = Math.max(0.02, cutBuf.duration / rate);

    let totalDur = effCutDur;
    let shouldLoop = false;
    if (targetSteps !== null) {
      totalDur = 0;
      for (let s = 0; s < targetSteps; s++) totalDur += tekno.stepDuration(s);
      shouldLoop = true;
    } else if (withMasterFx && (fx.dly > 0 || fx.rev > 0)) {
      totalDur = effCutDur + 1.5;
    } else {
      totalDur = effCutDur + 0.06;
    }

    const numCh = withMasterFx || targetSteps !== null ? 2 : cutBuf.numberOfChannels;
    const off = new OfflineAudioContext(numCh, Math.max(1, Math.ceil(totalDur * sr)), sr);

    const offBuf = off.createBuffer(cutBuf.numberOfChannels, cutBuf.length, cutBuf.sampleRate);
    for (let ch = 0; ch < cutBuf.numberOfChannels; ch++) {
      offBuf.getChannelData(ch).set(cutBuf.getChannelData(ch));
    }

    let destDry = off.destination;
    let destDly = null;
    let destRev = null;
    if (withMasterFx && tekno.buildOfflineMasterBus) {
      const bus = tekno.buildOfflineMasterBus(off);
      destDry = bus.drive;
      destDly = bus.delay;
      destRev = bus.reverb;
    }

    const graph = buildVocalFxGraph(off, fx, bpm, destDry, destDly, destRev, 0);
    const src = off.createBufferSource();
    src.buffer = offBuf;
    src.playbackRate.value = rate;
    src.loop = shouldLoop;
    src.connect(graph.in);
    src.start(0);
    if (shouldLoop) src.stop(totalDur);
    graph.stop(totalDur);

    const rendered = await off.startRendering();
    // Soft peak clamp to prevent harsh clipping when sending into kit/loops
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      const d = rendered.getChannelData(ch);
      for (let i = 0; i < d.length; i++) {
        if (d[i] > 0.99) d[i] = 0.99;
        else if (d[i] < -0.99) d[i] = -0.99;
      }
    }
    return rendered;
  }

  function currentSliceName(fallback = 'Vocal Slice') {
    return (nameInput.value.trim() || loadedName || fallback).slice(0, 24);
  }

  async function sendToKit() {
    if (!workBuffer || !tekno.samples || !tekno.samples.addCustomSample) {
      tekno.setStatus('Load a vocal sample first before sending to Drum Pad');
      return null;
    }
    sendKitBtn.disabled = true;
    try {
      let buf;
      if (isNative) {
        await tekno.ensureAudio();
        const res = await engine.invoke('vocal.renderOffline', {
          mode: 'pad',
          fx: { ...fx },
          bpm: tekno.getBpm(),
          loopSteps: fx.loopSteps,
        });
        buf = await engine.fetchAudioBuffer(res.blobUrl);
      } else {
        buf = await renderCutOffline({ withMasterFx: false });
      }
      const label = currentSliceName('Vocal Cut');
      const item = tekno.samples.addCustomSample({ label, group: 'perc', buffer: buf });
      tekno.setStatus(`Added vocal slice "${item.label}" to Drum Sequencer`);
      return item;
    } catch (err) {
      tekno.setStatus('Send to Drum Pad error: ' + err.message);
      return null;
    } finally {
      sendKitBtn.disabled = false;
    }
  }

  async function sendToLoop() {
    if (!workBuffer || !window.__synthLoops) {
      tekno.setStatus('Load a vocal sample first before sending to Synth Loops / Arrangement');
      return null;
    }
    sendLoopBtn.disabled = true;
    try {
      const steps = fx.loopSteps;
      let buf;
      if (isNative) {
        await tekno.ensureAudio();
        const res = await engine.invoke('vocal.renderOffline', {
          mode: 'loop',
          fx: { ...fx },
          bpm: tekno.getBpm(),
          loopSteps: steps,
        });
        buf = await engine.fetchAudioBuffer(res.blobUrl);
      } else {
        buf = await renderCutOffline({ withMasterFx: false, targetSteps: steps });
      }
      const name = currentSliceName(window.__synthLoops.nextName('vocal'));
      const loop = window.__synthLoops.addLoop({
        name,
        source: 'vocal',
        buffer: buf,
        steps,
        bpm: tekno.getBpm(),
      });
      tekno.setStatus(`Saved vocal loop "${loop.name}" (${steps}st) — ready in Synth Loops & Arrangement View`);
      return loop;
    } catch (err) {
      tekno.setStatus('Send to Loop error: ' + err.message);
      return null;
    } finally {
      sendLoopBtn.disabled = false;
    }
  }

  async function exportWav() {
    if (!workBuffer) {
      tekno.setStatus('Load a vocal sample first before exporting WAV');
      return null;
    }
    exportWavBtn.disabled = true;
    try {
      let blob;
      if (isNative) {
        await tekno.ensureAudio();
        const res = await engine.invoke('vocal.renderOffline', {
          mode: 'wav',
          fx: { ...fx },
          bpm: tekno.getBpm(),
          loopSteps: fx.loopSteps,
        });
        blob = await engine.fetchWavBlob(res.blobUrl);
      } else {
        const buf = await renderCutOffline({ withMasterFx: fx.dly > 0 || fx.rev > 0 });
        blob = tekno.audioBufferToWavBlob(buf);
      }
      const safe = currentSliceName('Vocal').replace(/[^a-z0-9]+/gi, '_');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `TEkno_Vocal_${safe}.wav`;
      a.click();
      tekno.setStatus(`Exported processed vocal "${safe}.wav"`);
      return blob;
    } catch (err) {
      tekno.setStatus('Vocal WAV export error: ' + err.message);
      return null;
    } finally {
      exportWavBtn.disabled = false;
    }
  }

  // ---------- Waveform Pointer Interaction ----------
  function pctFromPointer(e) {
    const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, width: canvas.width || 960 };
    const w = rect.width || 1;
    const x = (e.clientX || 0) - rect.left;
    return Math.max(0, Math.min(1, x / w));
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!workBuffer) return;
    e.preventDefault();
    const pct = pctFromPointer(e);
    const tol = 0.025;
    if (Math.abs(pct - fx.startPct) <= tol) {
      dragMode = 'start';
    } else if (Math.abs(pct - fx.endPct) <= tol) {
      dragMode = 'end';
    } else if (pct > fx.startPct && pct < fx.endPct) {
      dragMode = 'move';
      dragAnchorPct = pct;
      dragInitStart = fx.startPct;
      dragInitEnd = fx.endPct;
    } else {
      if (Math.abs(pct - fx.startPct) < Math.abs(pct - fx.endPct)) {
        fx.startPct = Math.min(pct, fx.endPct - 0.01);
        dragMode = 'start';
      } else {
        fx.endPct = Math.max(pct, fx.startPct + 0.01);
        dragMode = 'end';
      }
      updateTimeReadout();
      drawWaveform(null);
    }
  });

  window.addEventListener('pointermove', (e) => {
    if (!dragMode || !workBuffer) return;
    const pct = pctFromPointer(e);
    const minSpan = Math.min(0.5, 0.01 / Math.max(0.02, workBuffer.duration));
    if (dragMode === 'start') {
      fx.startPct = Math.max(0, Math.min(fx.endPct - minSpan, pct));
    } else if (dragMode === 'end') {
      fx.endPct = Math.min(1, Math.max(fx.startPct + minSpan, pct));
    } else if (dragMode === 'move') {
      const span = dragInitEnd - dragInitStart;
      const nextStart = Math.max(0, Math.min(1 - span, dragInitStart + (pct - dragAnchorPct)));
      fx.startPct = nextStart;
      fx.endPct = nextStart + span;
    }
    updateTimeReadout();
    drawWaveform(null);
  });

  window.addEventListener('pointerup', () => {
    if (dragMode) {
      dragMode = null;
      saveFxState();
    }
  });

  // Drag-and-drop audio files directly onto waveform box
  ['dragenter', 'dragover'].forEach((ev) => {
    waveBox.addEventListener(ev, (e) => {
      e.preventDefault();
      waveBox.classList.add('vocal-drop-active');
    });
  });
  ['dragleave', 'drop'].forEach((ev) => {
    waveBox.addEventListener(ev, (e) => {
      e.preventDefault();
      waveBox.classList.remove('vocal-drop-active');
    });
  });
  waveBox.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) loadLocalFile(file);
  });

  // ---------- Event Wiring ----------
  if (toggleBtn && bodyEl && sectionEl) {
    toggleBtn.addEventListener('click', () => {
      const open = bodyEl.hidden;
      bodyEl.hidden = !open;
      sectionEl.classList.toggle('open', open);
      toggleBtn.setAttribute('aria-expanded', String(open));
      if (open && !workBuffer && selectEl.value) {
        loadLibraryEntry(selectEl.value).catch(() => {});
      }
    });
  }

  selectEl.addEventListener('change', () => {
    if (selectEl.value) loadLibraryEntry(selectEl.value).catch((err) => tekno.setStatus('Vocal load error: ' + err.message));
  });
  loadBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (file) loadLocalFile(file);
  });
  playBtn.addEventListener('click', playCut);
  loopBtn.addEventListener('click', () => {
    fx.loop = !fx.loop;
    if (activePlay) {
      activePlay.loop = fx.loop;
      activePlay.src.loop = fx.loop;
    }
    syncToolbarUI();
    saveFxState();
  });
  revBtn.addEventListener('click', () => {
    fx.reverse = !fx.reverse;
    syncToolbarUI();
    saveFxState();
  });
  trimBtn.addEventListener('click', autoTrimSelection);
  cropBtn.addEventListener('click', cropToSelection);
  undoBtn.addEventListener('click', undoCrop);
  resetCutBtn.addEventListener('click', () => {
    fx.startPct = 0;
    fx.endPct = 1;
    saveFxState();
    updateTimeReadout();
    drawWaveform(null);
  });

  mount.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });

  loopStepsGroup.querySelectorAll('[data-steps]').forEach((btn) => {
    btn.addEventListener('click', () => {
      fx.loopSteps = Number(btn.dataset.steps);
      syncToolbarUI();
      saveFxState();
    });
  });

  sendKitBtn.addEventListener('click', sendToKit);
  sendLoopBtn.addEventListener('click', sendToLoop);
  exportWavBtn.addEventListener('click', exportWav);

  tekno.onStop(() => stopPlayback());
  if (tekno.onBpmChange) tekno.onBpmChange(() => syncLiveFx());

  populateLibrarySelect();
  renderControls();
  syncToolbarUI();
  updateTimeReadout();

  window.__vocalLab = {
    getState: () => ({ ...fx, loadedId, loadedName, hasBuffer: Boolean(workBuffer), durationSec: workBuffer ? workBuffer.duration : 0 }),
    applyPreset,
    loadBuffer,
    autoTrimSelection,
    cropToSelection,
    undoCrop,
    playCut,
    stop: stopPlayback,
    renderCutOffline,
    sendToKit,
    sendToLoop,
    exportWav,
  };
  window.__vocalLab = {
    getTouchBarSound: () => (activePlay ? {
      id: 'vocal:lab',
      kind: 'vocal',
      rawId: 'lab',
      label: (loadedName || 'Vocal').slice(0, 18),
      group: 'vocal',
      mute: fx.vol <= 0.001,
      vol: Math.max(0, Math.min(1.2, fx.vol / 100)),
    } : null),
    setMute: (mute) => {
      if (mute) {
        if (fx.vol > 0) fx._prevVol = fx.vol;
        fx.vol = 0;
      } else {
        fx.vol = fx._prevVol || 100;
      }
      saveState();
      syncControlsUI();
      syncLiveFx();
    },
    setVol: (vol) => {
      fx.vol = Math.round(Math.max(0, Math.min(1.2, Number(vol) || 0)) * 100);
      if (fx.vol > 0) fx._prevVol = fx.vol;
      saveState();
      syncControlsUI();
      syncLiveFx();
    },
  };
})();
