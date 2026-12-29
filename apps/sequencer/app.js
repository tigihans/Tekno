/* ==========================================================================
   TEkno FS-16 — Sample-Accurate Web Audio Engine, FX Rack, WAV & MIDI Export
   ========================================================================== */

(() => {
  const KIT = window.FOUND_SOUND_KIT || [];
  const BUILTIN_KIT_IDS = new Set(KIT.map((t) => t.id));
  const BUILTIN_KIT_B64 = Object.fromEntries(KIT.map((t) => [t.id, t.b64]));
  const STORAGE_KEY = 'tekno_fs16_state_v1';
  const engine = window.__teknoEngine;
  const isNative = Boolean(engine && engine.isNative);
  let nativeInitPromise = null;

  // Velocity mapping: 0=off, 1=ghost, 2=normal, 3=accent
  const VEL_GAIN = [0, 0.42, 0.82, 1.0];
  const VEL_MIDI = [0, 58, 98, 124];

  // Factory Patterns (32 steps each, 16 tracks)
  function emptyGrid() {
    const g = {};
    KIT.forEach((t) => (g[t.id] = new Array(32).fill(0)));
    return g;
  }

  function ensureGridTracks(grid) {
    const g = grid && typeof grid === 'object' ? grid : {};
    KIT.forEach((t) => {
      if (!Array.isArray(g[t.id]) || g[t.id].length < 32) {
        g[t.id] = new Array(32).fill(0);
      }
    });
    return g;
  }

  function makePattern(name, entries) {
    const g = emptyGrid();
    for (const [id, steps] of Object.entries(entries)) {
      if (!g[id]) continue;
      for (const item of steps) {
        if (Array.isArray(item)) g[id][item[0]] = item[1];
        else g[id][item] = 2;
      }
    }
    return { name, grid: g };
  }

  function buildFactoryBank() {
    return [
      makePattern('A1 · Driving', {
        oven_kick_1:   [[0,3],[4,2],[8,3],[12,2],[16,3],[20,2],[24,3],[28,2]],
        sub_base:      [[3,1],[11,1],[19,1],[27,1]],
        toilet_snare:  [[4,2],[12,2],[20,2],[28,3]],
        hihat_closed:  [[2,2],[6,2],[7,1],[10,2],[14,2],[15,1],[18,2],[22,2],[23,1],[26,2],[30,2],[31,1]],
        hihat_foot:    [[1,1],[9,1],[17,1],[25,1]],
        click_sharp:   [[1,2],[7,2],[13,2],[17,2],[23,2],[29,3]],
        bottle_1:      [[3,2],[10,2],[19,3],[26,2]],
        bottle_2:      [[15,2],[30,2]],
        chrrtt_glitch: [[31,3]],
      }),
      makePattern('A2 · Minimal', {
        sub_base:      [[0,3],[4,2],[8,3],[12,2],[16,3],[20,2],[24,3],[28,2]],
        hihat_foot:    [[2,1],[6,1],[10,1],[14,1],[18,1],[22,1],[26,1],[30,1]],
        click_sharp:   [[1,2],[6,2],[11,3],[17,2],[22,2],[27,3]],
        click_soft:    [[3,1],[9,2],[14,1],[19,1],[25,2]],
        click_short:   [[5,2],[13,2],[21,2],[29,3]],
        bottle_1:      [[3,2],[6,1],[12,2],[19,2],[24,3]],
        bottle_2:      [[9,2],[21,2],[30,2]],
        chrrtt_glitch: [[15,2],[31,3]],
      }),
      makePattern('A3 · Industrial', {
        oven_kick_1:   [[0,3],[4,2],[8,3],[12,2],[16,3],[20,2],[24,3],[28,2]],
        oven_kick_2:   [[7,2],[23,2]],
        toilet_snare:  [[4,3],[12,3],[20,3],[28,3]],
        bucket_clap:   [[3,2],[9,2],[19,2],[25,3]],
        bucket_tom:    [[6,2],[14,2],[22,2],[29,3],[31,3]],
        toilet_rim:    [[1,2],[11,2],[17,2],[27,2]],
        bottle_1:      [[2,3],[10,2],[18,3],[26,3]],
        chrrtt_glitch: [[15,3],[30,3]],
        crash_cymbal:  [[0,2]],
      }),
      makePattern('A4 · Empty', {}),
      makePattern('B1 · Blank', {}),
      makePattern('B2 · Blank', {}),
      buildFieldKitPattern(),
    ];
  }

  function buildFieldKitPattern() {
    return makePattern('B3 · Field Kit', {
      schiedhaldenstrasse_14: [[0,3],[4,2],[8,3],[12,2],[16,3],[20,2],[24,3],[28,2]],
      schiedhaldenstrasse_13: [[3,2],[11,1],[19,2],[27,2],[30,3]],
      schiedhaldenstrasse_9:  [[4,2],[12,2],[20,2],[28,3]],
      schiedhaldenstrasse_10: [[6,2],[14,2],[22,2],[29,2]],
      schiedhaldenstrasse_11: [[2,1],[10,2],[18,1],[26,2],[31,2]],
      schiedhaldenstrasse_12: [[7,2],[15,1],[23,2]],
      schiedhaldenstrasse_15: [[0,2],[16,2]],
      treppe_1:               [[2,2],[6,1],[10,2],[14,1],[18,2],[22,1],[26,2],[30,2]],
    });
  }

  // Sample Library Organization (selection, group overrides & soft-delete)
  const SAMPLE_ORG_KEY = 'tekno_sample_org_v1';
  const GROUPS_ORDER = ['kick', 'perc', 'hat', 'click'];
  const orgListeners = new Set();
  let sampleOrg = { hidden: {}, deleted: {}, groups: {} };
  try {
    const rawOrg = JSON.parse(localStorage.getItem(SAMPLE_ORG_KEY) || 'null');
    if (rawOrg && typeof rawOrg === 'object') {
      if (rawOrg.hidden && typeof rawOrg.hidden === 'object') sampleOrg.hidden = rawOrg.hidden;
      if (rawOrg.deleted && typeof rawOrg.deleted === 'object') sampleOrg.deleted = rawOrg.deleted;
      if (rawOrg.groups && typeof rawOrg.groups === 'object') sampleOrg.groups = rawOrg.groups;
    }
  } catch (_) {}

  const manualShownByBank = {};
  function getManualShownSet(bankIdx = state.activeBank) {
    if (!manualShownByBank[bankIdx]) manualShownByBank[bankIdx] = new Set();
    return manualShownByBank[bankIdx];
  }
  function hasStepsInPattern(id, bankIdx = state.activeBank) {
    const pat = state.bank && state.bank[bankIdx];
    const row = pat && pat.grid && pat.grid[id];
    if (!Array.isArray(row)) return false;
    return row.some((v) => v > 0);
  }
  function saveSampleOrg() {
    try { localStorage.setItem(SAMPLE_ORG_KEY, JSON.stringify(sampleOrg)); } catch (_) {}
  }
  function getEffectiveGroup(item) {
    return sampleOrg.groups[item.id] || item.group;
  }
  function isSampleDeleted(id) {
    return Boolean(sampleOrg.deleted[id]);
  }
  function isSampleInKit(id) {
    return !sampleOrg.deleted[id] && !sampleOrg.hidden[id] && (hasStepsInPattern(id) || getManualShownSet().has(id));
  }
  function getVisibleKit() {
    return KIT.filter((t) => isSampleInKit(t.id)).map((t) => ({ ...t, group: getEffectiveGroup(t) }));
  }
  function notifyOrgChanged() {
    renderSequencer();
    orgListeners.forEach((fn) => fn());
  }

  // Persistent State
  let state = {
    bpm: 132,
    swing: 8,
    stepsLen: 32,
    page: 0, // 0 = steps 0..15, 1 = steps 16..31
    activeBank: 0,
    fx: { filter: 96, res: 15, drive: 18, delay: 34, reverb: 28, master: 85 },
    tracks: {},
    bank: buildFactoryBank(),
  };

  KIT.forEach((t) => {
    state.tracks[t.id] = {
      vol: t.vol,
      pitch: t.pitch,
      decay: 100,
      mute: false,
      solo: false,
      delayOn: t.delay > 0.14,
      revOn: t.rev > 0.18,
    };
  });

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (!saved || !saved.bank) return;
      state.bpm = saved.bpm ?? state.bpm;
      state.swing = saved.swing ?? state.swing;
      state.stepsLen = saved.stepsLen ?? state.stepsLen;
      state.activeBank = Math.min(saved.activeBank ?? 0, saved.bank.length - 1);
      if (saved.fx) Object.assign(state.fx, saved.fx);
      if (saved.tracks) {
        for (const id of Object.keys(state.tracks)) {
          if (saved.tracks[id]) Object.assign(state.tracks[id], saved.tracks[id]);
        }
      }
      state.bank = saved.bank.map((pat) => ({
        ...pat,
        grid: ensureGridTracks(pat && pat.grid),
      }));
      if (!state.bank.some((p) => p && p.name === 'B3 · Field Kit')) {
        state.bank.push(buildFieldKitPattern());
      }
    } catch (_) {}
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  loadState();

  // Audio Engine
  let audioCtx = null;
  let buffers = {};
  let masterFilter = null;
  let driveNode = null;
  let kickBus = null;
  let delayNode = null;
  let delayFeedback = null;
  let delayWet = null;
  let reverbConvolver = null;
  let reverbWet = null;
  let masterGain = null;
  let activeChoke = {}; // chokeGroup -> [sourceNode]

  function base64ToArrayBuffer(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function makeDriveCurve(amount) {
    const k = amount * 1.4;
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = k === 0 ? x : Math.tanh(x * (1 + k * 0.08)) / Math.tanh(1 + k * 0.08);
    }
    return curve;
  }

  function makeImpulseResponse(ctx, duration = 2.1, decay = 2.8) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * duration);
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, decay);
        const white = Math.random() * 2 - 1;
        // Dark warehouse lowpass coloration
        lp = lp * 0.62 + white * 0.38;
        data[i] = lp * env;
      }
    }
    return buf;
  }

  function makeSoftClipCurve(drive = 1.45) {
    const n = 2048;
    const curve = new Float32Array(n);
    const norm = Math.tanh(drive);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = Math.tanh(x * drive) / norm;
    }
    return curve;
  }

  function buildKickPunchBus(ctx, dest) {
    const inGain = ctx.createGain();
    inGain.gain.value = 1.12;

    const subShelf = ctx.createBiquadFilter();
    subShelf.type = 'lowshelf';
    subShelf.frequency.value = 72;
    subShelf.gain.value = 4.0;

    const mudCut = ctx.createBiquadFilter();
    mudCut.type = 'peaking';
    mudCut.frequency.value = 230;
    mudCut.Q.value = 1.2;
    mudCut.gain.value = -2.5;

    const smackPeak = ctx.createBiquadFilter();
    smackPeak.type = 'peaking';
    smackPeak.frequency.value = 2400;
    smackPeak.Q.value = 1.0;
    smackPeak.gain.value = 2.8;

    const softClip = ctx.createWaveShaper();
    softClip.curve = makeSoftClipCurve(1.45);
    softClip.oversample = '2x';

    inGain.connect(subShelf);
    subShelf.connect(mudCut);
    mudCut.connect(smackPeak);
    smackPeak.connect(softClip);
    softClip.connect(dest);
    return inGain;
  }

  function filterSliderToHz(val) {
    return 180 * Math.pow(100, val / 100); // 180 Hz -> 18,000 Hz
  }

  function nativeTrackPayload(id) {
    const item = KIT.find((t) => t.id === id);
    const ts = state.tracks[id];
    if (!item || !ts) return null;
    return {
      id,
      vol: ts.vol,
      pitch: ts.pitch,
      decay: ts.decay !== undefined ? ts.decay : 100,
      mute: Boolean(ts.mute),
      solo: Boolean(ts.solo),
      delayOn: Boolean(ts.delayOn),
      revOn: Boolean(ts.revOn),
      group: getEffectiveGroup(item),
      inKit: isSampleInKit(id),
    };
  }

  function buildAllNativeTracks() {
    const tracks = {};
    KIT.forEach((t) => {
      const p = nativeTrackPayload(t.id);
      if (p) tracks[t.id] = p;
    });
    return tracks;
  }

  function syncTrackToNative(id) {
    if (!isNative) return;
    const p = nativeTrackPayload(id);
    if (p) engine.send('drums.setTrackParams', p);
  }

  function syncAllTracksToNative() {
    if (!isNative) return;
    engine.send('drums.setTrackParams', { tracks: buildAllNativeTracks() });
  }

  function syncGridToNative(bankIdx = state.activeBank) {
    if (!isNative) return;
    const pat = state.bank[bankIdx];
    if (!pat) return;
    engine.send('drums.setGrid', {
      bankIndex: bankIdx,
      grid: pat.grid,
      activeBank: state.activeBank,
    });
  }

  function syncActiveBankToNative() {
    if (!isNative) return;
    engine.send('drums.setActiveBank', { activeBank: state.activeBank });
  }

  function syncCustomSampleToNative(item) {
    if (!isNative || !item || !item.b64) return;
    engine.send('samples.register', {
      id: item.id,
      label: item.label,
      group: getEffectiveGroup(item),
      choke: item.choke || 0,
      delay: item.delay || 0,
      rev: item.rev || 0,
      vol: item.vol !== undefined ? item.vol : 0.9,
      pitch: item.pitch || 0,
      b64Wav: item.b64,
    });
  }

  async function ensureAudio() {
    if (isNative) {
      if (!nativeInitPromise) {
        setStatus('Initializing native Tracktion Engine...');
        nativeInitPromise = (async () => {
          await engine.invoke('engine.init', {
            bpm: state.bpm,
            swing: state.swing,
            stepsLen: state.stepsLen,
            fx: { ...state.fx },
            tracks: buildAllNativeTracks(),
            activeBank: state.activeBank,
            bank: state.bank,
            simpleSynth: { ...synthState },
            synthSeq: window.__synthSeq ? window.__synthSeq.getState() : null,
          });
          KIT.forEach((item) => {
            if (!BUILTIN_KIT_IDS.has(item.id) && item.b64) {
              syncCustomSampleToNative(item);
            }
          });
          if (window.__synthLoops && window.__synthLoops.syncNative) window.__synthLoops.syncNative();
          if (window.__arrangement && window.__arrangement.syncNative) window.__arrangement.syncNative();
          setStatus('Native Tracktion Engine ready — 48 kHz studio bus active');
        })().catch((err) => {
          nativeInitPromise = null;
          throw err;
        });
      }
      return nativeInitPromise;
    }
    if (audioCtx) {
      if (audioCtx.state === 'suspended') await audioCtx.resume();
      return;
    }
    audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });

    masterFilter = audioCtx.createBiquadFilter();
    masterFilter.type = 'lowpass';

    driveNode = audioCtx.createWaveShaper();
    driveNode.oversample = '2x';
    kickBus = buildKickPunchBus(audioCtx, driveNode);

    const comp = audioCtx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 6;
    comp.ratio.value = 4;
    comp.attack.value = 0.020;
    comp.release.value = 0.10;

    masterGain = audioCtx.createGain();

    // Dub Delay bus
    delayNode = audioCtx.createDelay(2.0);
    const delayFilter = audioCtx.createBiquadFilter();
    delayFilter.type = 'bandpass';
    delayFilter.frequency.value = 1600;
    delayFilter.Q.value = 0.7;
    delayFeedback = audioCtx.createGain();
    delayFeedback.gain.value = 0.44;
    delayWet = audioCtx.createGain();

    delayNode.connect(delayFilter);
    delayFilter.connect(delayFeedback);
    delayFeedback.connect(delayNode);
    delayFilter.connect(delayWet);

    // Warehouse Reverb bus
    reverbConvolver = audioCtx.createConvolver();
    reverbConvolver.buffer = makeImpulseResponse(audioCtx, 2.2, 2.7);
    reverbWet = audioCtx.createGain();
    reverbConvolver.connect(reverbWet);

    // Routing: dry + wet -> drive -> filter -> comp -> master -> out
    driveNode.connect(masterFilter);
    masterFilter.connect(comp);
    comp.connect(masterGain);
    masterGain.connect(audioCtx.destination);
    delayWet.connect(masterFilter);
    reverbWet.connect(masterFilter);

    applyMasterFx();

    setStatus(`Decoding ${KIT.length} found-sound samples...`);
    await Promise.all(
      KIT.map(async (t) => {
        const ab = base64ToArrayBuffer(t.b64);
        buffers[t.id] = await audioCtx.decodeAudioData(ab);
      })
    );
    setStatus('Audio engine ready — 48 kHz studio bus active');
  }

  function applyMasterFx() {
    if (isNative) {
      engine.send('fx.setMaster', { ...state.fx });
      return;
    }
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const hz = filterSliderToHz(state.fx.filter);
    masterFilter.frequency.setTargetAtTime(hz, now, 0.015);
    masterFilter.Q.setTargetAtTime(0.7 + (state.fx.res / 100) * 11, now, 0.015);
    driveNode.curve = makeDriveCurve(state.fx.drive);
    // Dotted 8th note dub delay synced to BPM
    const dottedEighth = (60 / state.bpm) * 0.75;
    delayNode.delayTime.setTargetAtTime(Math.min(1.8, dottedEighth), now, 0.03);
    delayWet.gain.setTargetAtTime((state.fx.delay / 100) * 0.75, now, 0.02);
    reverbWet.gain.setTargetAtTime((state.fx.reverb / 100) * 0.8, now, 0.02);
    masterGain.gain.setTargetAtTime(state.fx.master / 100, now, 0.015);
  }

  function isTrackAudible(tid) {
    if (!isSampleInKit(tid)) return false;
    const anySolo = Object.values(state.tracks).some((t) => t.solo);
    const ts = state.tracks[tid];
    if (anySolo) return ts.solo && !ts.mute;
    return !ts.mute;
  }

  function triggerTrack(kitItem, time, velLevel = 2, ctx = audioCtx, nodes = null) {
    const buf = buffers[kitItem.id];
    if (!buf || !ctx) return;
    const ts = state.tracks[kitItem.id];

    // Choke group handling (live only)
    if (ctx === audioCtx && kitItem.choke > 0) {
      const prev = activeChoke[kitItem.choke] || [];
      prev.forEach(({ src, gain }) => {
        try {
          gain.gain.cancelScheduledValues(time);
          gain.gain.setTargetAtTime(0.0001, time, 0.008);
          src.stop(time + 0.03);
        } catch (_) {}
      });
      activeChoke[kitItem.choke] = [];
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.pow(2, (ts.pitch || 0) / 12);

    const g = ctx.createGain();
    const peak = ts.vol * (VEL_GAIN[velLevel] || 0.85);
    const decayVal = ts.decay !== undefined ? ts.decay : 100;
    let stopAt = null;
    if (decayVal < 100) {
      const decaySec = 0.02 + Math.pow(decayVal / 100, 2.2) * 1.48;
      g.gain.setValueAtTime(Math.max(0.0001, peak), time);
      g.gain.exponentialRampToValueAtTime(0.0001, time + decaySec);
      stopAt = time + decaySec + 0.02;
    } else {
      g.gain.value = peak;
    }

    const isKick = getEffectiveGroup(kitItem) === 'kick';
    const dstDry = isKick ? (nodes ? nodes.kickBus : kickBus) : (nodes ? nodes.drive : driveNode);
    const dstDly = nodes ? nodes.delay : delayNode;
    const dstRev = nodes ? nodes.reverb : reverbConvolver;

    src.connect(g);
    g.connect(dstDry);

    if (ts.delayOn) {
      const dg = ctx.createGain();
      dg.gain.value = Math.max(0.28, kitItem.delay);
      g.connect(dg);
      dg.connect(dstDly);
    }
    if (ts.revOn) {
      const rg = ctx.createGain();
      rg.gain.value = Math.max(0.25, kitItem.rev);
      g.connect(rg);
      rg.connect(dstRev);
    }

    src.start(time);
    if (stopAt !== null) {
      src.stop(stopAt);
    }
    if (ctx === audioCtx && kitItem.choke > 0) {
      activeChoke[kitItem.choke].push({ src, gain: g });
    }
  }

  // Scheduler (Lookahead)
  let isPlaying = false;
  let currentStep = 0;
  let nextNoteTime = 0;
  let schedTimer = null;
  const stepListeners = new Set();
  const stopListeners = new Set();
  const beforePlayListeners = new Set();
  const playheadListeners = new Set();
  const synthOctaveListeners = new Set();
  const bpmListeners = new Set();

  function stepDuration(stepIdx) {
    const base = 60 / state.bpm / 4; // 16th note
    const swingAmt = (state.swing / 100) * 0.5;
    return stepIdx % 2 === 0 ? base * (1 + swingAmt) : base * (1 - swingAmt);
  }

  function triggerDrumGridStep(grid, stepIdx, time, ctx = audioCtx, nodes = null, opts = {}) {
    if (!grid) return;
    KIT.forEach((kitItem) => {
      const v = (grid[kitItem.id] && grid[kitItem.id][stepIdx]) || 0;
      if (v <= 0) return;
      const audible = opts && opts.ignoreMute ? Boolean(buffers[kitItem.id]) : isTrackAudible(kitItem.id);
      if (audible) {
        triggerTrack(kitItem, time, v, ctx, nodes);
        if (ctx === audioCtx && opts.flash !== false) {
          const delayMs = Math.max(0, (time - audioCtx.currentTime) * 1000);
          setTimeout(() => flashPad(kitItem.id), delayMs);
        }
      }
    });
  }

  function triggerDrumPatternStep(patIdx, stepIdx, time, ctx = audioCtx, nodes = null, opts = {}) {
    const bankPat = state.bank[patIdx];
    if (!bankPat) return;
    triggerDrumGridStep(bankPat.grid, stepIdx, time, ctx, nodes, opts);
  }

  function scheduleStep(stepIdx, time) {
    triggerDrumPatternStep(state.activeBank, stepIdx, time);

    const dur = stepDuration(stepIdx);
    stepListeners.forEach((fn) => fn(stepIdx, time, dur));

    const delayMs = Math.max(0, (time - audioCtx.currentTime) * 1000);
    setTimeout(() => highlightPlayhead(stepIdx), delayMs);
  }

  function schedulerLoop() {
    while (nextNoteTime < audioCtx.currentTime + 0.11) {
      scheduleStep(currentStep, nextNoteTime);
      nextNoteTime += stepDuration(currentStep);
      currentStep = (currentStep + 1) % state.stepsLen;
    }
  }

  function stopPlay() {
    if (!isPlaying) return;
    if (isNative) {
      engine.send('transport.stop', {});
      isPlaying = false;
      stopAllSynthVoices();
      stopListeners.forEach((fn) => fn());
      clearPlayhead();
      updatePlayBtn();
      return;
    }
    clearInterval(schedTimer);
    isPlaying = false;
    stopAllSynthVoices();
    stopListeners.forEach((fn) => fn());
    clearPlayhead();
    updatePlayBtn();
  }

  async function togglePlay() {
    await ensureAudio();
    if (isPlaying) {
      stopPlay();
    } else {
      beforePlayListeners.forEach((fn) => fn());
      isPlaying = true;
      if (isNative) {
        engine.send('transport.play', { mode: 'pattern' });
        updatePlayBtn();
        return;
      }
      currentStep = 0;
      nextNoteTime = audioCtx.currentTime + 0.04;
      schedTimer = setInterval(schedulerLoop, 22);
      updatePlayBtn();
    }
  }

  if (isNative) {
    engine.on('step', (ev) => {
      if (ev.mode !== 'pattern') return;
      if (Number.isFinite(ev.step)) highlightPlayhead(ev.step);
      if (Array.isArray(ev.firedPads)) {
        ev.firedPads.forEach((id) => flashPad(id));
      }
    });
    engine.on('transportStopped', (ev) => {
      if (ev.mode !== 'pattern' || !isPlaying) return;
      isPlaying = false;
      stopListeners.forEach((fn) => fn());
      clearPlayhead();
      updatePlayBtn();
    });
  }

  // UI Rendering
  const seqEl = document.getElementById('sequencer');
  const rulerEl = document.getElementById('stepRuler');
  const bankEl = document.getElementById('bankSlots');
  const playBtn = document.getElementById('playBtn');
  const statusEl = document.getElementById('statusMsg');

  let isPainting = false;
  let paintValue = 2;

  function setStatus(msg) {
    statusEl.textContent = msg;
  }

  function updatePlayBtn() {
    playBtn.classList.toggle('playing', isPlaying);
    playBtn.querySelector('.play-icon').textContent = isPlaying ? '■' : '▶';
    playBtn.querySelector('.play-label').textContent = isPlaying ? 'STOP' : 'PLAY';
    pushTouchBarState();
  }

  function renderRuler() {
    rulerEl.innerHTML = '';
    const offset = state.page * 16;
    for (let i = 0; i < 16; i++) {
      const d = document.createElement('div');
      d.className = 'ruler-num' + (i % 4 === 0 ? ' downbeat' : '');
      d.dataset.col = String(i);
      d.textContent = String(offset + i + 1);
      rulerEl.appendChild(d);
    }
  }

  const undoStack = [];
  const MAX_UNDO = 40;
  const undoBtn = document.getElementById('undoBtn');

  function updateUndoBtn() {
    if (undoBtn) undoBtn.disabled = undoStack.length === 0;
  }

  function snapshotForUndo() {
    const manual = {};
    Object.keys(manualShownByBank).forEach((k) => {
      manual[k] = Array.from(manualShownByBank[k]);
    });
    return JSON.stringify({
      activeBank: state.activeBank,
      bank: state.bank,
      tracks: state.tracks,
      sampleOrg,
      manual,
    });
  }

  function pushUndo() {
    const snap = snapshotForUndo();
    if (undoStack.length && undoStack[undoStack.length - 1] === snap) return;
    undoStack.push(snap);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    updateUndoBtn();
  }

  function undo() {
    if (!undoStack.length) return setStatus('Nothing to undo');
    try {
      const snap = JSON.parse(undoStack.pop());
      state.activeBank = snap.activeBank;
      state.bank = snap.bank.map((p) => ({ ...p, grid: ensureGridTracks(p && p.grid) }));
      state.tracks = snap.tracks;
      sampleOrg = snap.sampleOrg;
      Object.keys(manualShownByBank).forEach((k) => delete manualShownByBank[k]);
      Object.entries(snap.manual || {}).forEach(([k, arr]) => {
        manualShownByBank[k] = new Set(arr);
      });
      saveState();
      saveSampleOrg();
      renderBank();
      notifyOrgChanged();
      syncGridFromState();
      syncActiveBankToNative();
      syncGridToNative();
      syncAllTracksToNative();
      pushTouchBarState();
      setStatus(`Undid last change (${undoStack.length} step${undoStack.length === 1 ? '' : 's'} left)`);
    } catch (_) {}
    updateUndoBtn();
  }

  if (undoBtn) undoBtn.addEventListener('click', undo);

  function renderBank() {
    bankEl.innerHTML = '';
    state.bank.forEach((p, idx) => {
      const b = document.createElement('button');
      b.className = 'pat-btn' + (idx === state.activeBank ? ' active' : '');
      b.textContent = p.name;
      b.addEventListener('click', () => {
        state.activeBank = idx;
        saveState();
        renderBank();
        notifyOrgChanged();
        syncGridFromState();
        syncActiveBankToNative();
        syncAllTracksToNative();
        setStatus(`Pattern switched to ${p.name}`);
      });
      bankEl.appendChild(b);
    });
  }

  let tbSelectedTrackId = null;
  let tbSelectedSoundId = null;

  function postTouchBar(msg) {
    const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.teknoTouchBar;
    if (handler) {
      try { handler.postMessage(msg); } catch (_) {}
    }
  }

  function getTouchBarSounds() {
    const sounds = [];
    const visible = getVisibleKit();
    const grid = ensureGridTracks(state.bank[state.activeBank] && state.bank[state.activeBank].grid);
    const len = Math.max(16, state.stepsLen || 32);
    visible.forEach((t) => {
      const row = grid[t.id] || [];
      let hasSteps = false;
      for (let i = 0; i < len; i++) {
        if ((row[i] || 0) > 0) { hasSteps = true; break; }
      }
      if (!hasSteps) return;
      const ts = state.tracks[t.id] || { mute: false, vol: 1.0 };
      sounds.push({
        id: `drum:${t.id}`,
        kind: 'drum',
        rawId: t.id,
        label: t.label,
        group: t.group,
        mute: Boolean(ts.mute),
        vol: Number.isFinite(ts.vol) ? ts.vol : 1.0,
      });
    });

    const loops = window.__synthLoops && window.__synthLoops.getLoops ? window.__synthLoops.getLoops() : [];
    loops.forEach((l) => {
      sounds.push({
        id: `loop:${l.id}`,
        kind: 'loop',
        rawId: l.id,
        label: l.name,
        group: l.source === 'vocal' ? 'vocal' : 'synth',
        mute: Boolean(l.mute),
        vol: Number.isFinite(l.vol) ? l.vol : 0.9,
      });
    });

    const vSound = window.__vocalLab && window.__vocalLab.getTouchBarSound && window.__vocalLab.getTouchBarSound();
    if (vSound) sounds.push(vSound);

    if (window.__synthSeq) {
      [
        ['simple', 'Simple Synth'],
        ['surge', 'Surge XT'],
      ].forEach(([sid, label]) => {
        if (window.__synthSeq.hasNotes && window.__synthSeq.hasNotes(sid)) {
          const seq = window.__synthSeq.getSeq(sid);
          if (seq && seq.enabled) {
            sounds.push({
              id: `synthseq:${sid}`,
              kind: 'synthseq',
              rawId: sid,
              label,
              group: 'synth',
              mute: false,
              vol: 1.0,
            });
          }
        }
      });
    }

    return sounds;
  }

  function updateSynthTabBadge() {
    const synthTab = document.querySelector('#pageTabs [data-page-tab="synth"]');
    if (!synthTab) return;
    const hasLoop = Boolean(window.__synthLoops && window.__synthLoops.getLoops().some((l) => !l.mute));
    const hasSeq = Boolean(
      window.__synthSeq &&
      (window.__synthSeq.isAudible('simple') || window.__synthSeq.isAudible('surge'))
    );
    synthTab.classList.toggle('has-active', hasLoop || hasSeq);
  }

  function renderDrumsSynthLoops() {
    const bar = document.getElementById('drumsSynthLoops');
    if (!bar) return;
    const loops = window.__synthLoops && window.__synthLoops.getLoops ? window.__synthLoops.getLoops() : [];
    bar.classList.toggle('empty', loops.length === 0);
    bar.innerHTML = '';
    if (loops.length === 0) return;

    const lbl = document.createElement('span');
    lbl.className = 'strip-label';
    lbl.textContent = 'SYNTH LOOPS';
    bar.appendChild(lbl);

    const pills = document.createElement('div');
    pills.className = 'drums-loops-pills';
    loops.forEach((loop, idx) => {
      const keyLabel = idx < LIVE_KEYS.length ? LIVE_KEYS[idx].toUpperCase() : '';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'drums-loop-pill' +
        (loop.mute ? ' muted' : '') +
        (loop.source === 'surge' ? ' src-surge' : loop.source === 'vocal' ? ' src-vocal' : '');
      btn.title = keyLabel
        ? `Toggle ${loop.name} (${isLiveMode ? 'click' : `Shift+${keyLabel}`})`
        : `Toggle ${loop.name}`;

      if (keyLabel) {
        const keyEl = document.createElement('span');
        keyEl.className = 'dl-key';
        keyEl.textContent = `⇧${keyLabel}`;
        btn.appendChild(keyEl);
      }

      const dotEl = document.createElement('span');
      dotEl.className = 'dl-dot';
      btn.appendChild(dotEl);

      const nameEl = document.createElement('span');
      nameEl.className = 'dl-name';
      nameEl.textContent = loop.name;
      btn.appendChild(nameEl);

      const stateEl = document.createElement('span');
      stateEl.className = 'dl-state';
      stateEl.textContent = loop.mute ? 'OFF' : 'ON';
      btn.appendChild(stateEl);

      btn.addEventListener('click', () => {
        if (!window.__synthLoops || !window.__synthLoops.setMute) return;
        const nextMute = !loop.mute;
        window.__synthLoops.setMute(loop.id, nextMute);
        setStatus(`Synth Loop "${loop.name}" ${nextMute ? 'MUTED' : 'ON'}`);
      });

      pills.appendChild(btn);
    });
    bar.appendChild(pills);
  }

  const LIVE_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
  const LIVE_CODES = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'];
  let isLiveMode = false;
  const liveModeBtn = document.getElementById('liveModeBtn');
  const liveTargetVol = {};
  const activeFades = {};
  let shiftDownAt = null;
  let shiftFadeSec = null;
  let shiftStatusTimer = null;

  let targetedGroup = null;
  const groupTargetBarEl = document.getElementById('groupTargetBar');

  function getTargetedTracks(group) {
    if (!group) return [];
    return getVisibleKit().filter((t) => t.group === group);
  }

  function syncGroupTargetHighlights() {
    document.querySelectorAll('.track-row').forEach((r) => {
      const tid = r.dataset.tid;
      const item = KIT.find((t) => t.id === tid);
      const grp = item ? getEffectiveGroup(item) : null;
      r.classList.toggle('grp-targeted', Boolean(targetedGroup && grp === targetedGroup));
    });
  }

  function setTargetedGroup(group) {
    targetedGroup = targetedGroup === group ? null : group;
    renderGroupTargetBar();
    syncGroupTargetHighlights();
    if (targetedGroup) {
      const count = getTargetedTracks(targetedGroup).length;
      setStatus(`Group target: ${targetedGroup.toUpperCase()} (${count} active) — M/S/D/R, Vol, Pitch & Decay linked`);
    } else {
      setStatus('Group target cleared');
    }
  }

  function renderGroupTargetBar() {
    if (!groupTargetBarEl) return;
    const visible = getVisibleKit();
    const counts = {};
    GROUPS_ORDER.forEach((g) => { counts[g] = 0; });
    visible.forEach((t) => { counts[t.group] = (counts[t.group] || 0) + 1; });

    if (targetedGroup && !counts[targetedGroup]) targetedGroup = null;

    const availableGroups = GROUPS_ORDER.filter((g) => counts[g] > 0);
    if (availableGroups.length === 0) {
      groupTargetBarEl.hidden = true;
      return;
    }
    groupTargetBarEl.hidden = false;

    const pillsHtml = availableGroups
      .map(
        (g) =>
          `<button type="button" class="gt-pill grp-${g}${targetedGroup === g ? ' active' : ''}" data-gt-group="${g}" title="Target all active ${g.toUpperCase()} tracks (${counts[g]})">` +
          `${g.toUpperCase()} <span class="gt-count">${counts[g]}</span></button>`
      )
      .join('');

    const tTracks = targetedGroup ? getTargetedTracks(targetedGroup) : [];
    const allMuted = tTracks.length > 0 && tTracks.every((t) => state.tracks[t.id]?.mute);
    const allSolo = tTracks.length > 0 && tTracks.every((t) => state.tracks[t.id]?.solo);

    const actionsHtml = targetedGroup
      ? `<div class="gt-actions">
          <button type="button" class="tiny-btn ${allMuted ? 'mute-on' : ''}" data-gt-mute title="Mute/Unmute all ${targetedGroup.toUpperCase()}">M</button>
          <button type="button" class="tiny-btn ${allSolo ? 'solo-on' : ''}" data-gt-solo title="Solo/Unsolo all ${targetedGroup.toUpperCase()}">S</button>
          <button type="button" class="btn-mini" data-gt-clear title="Clear group target">OFF</button>
        </div>`
      : `<span class="gt-hint">click group or colored dot to link all active tracks of that kind</span>`;

    groupTargetBarEl.innerHTML = `
      <span class="strip-label">TARGET</span>
      <div class="gt-pills">${pillsHtml}</div>
      ${actionsHtml}
    `;

    groupTargetBarEl.querySelectorAll('[data-gt-group]').forEach((btn) => {
      btn.addEventListener('click', () => setTargetedGroup(btn.dataset.gtGroup));
    });
    const gtMute = groupTargetBarEl.querySelector('[data-gt-mute]');
    if (gtMute) {
      gtMute.addEventListener('click', () => {
        const nextMute = !allMuted;
        tTracks.forEach((t) => {
          if (state.tracks[t.id]) {
            cancelTrackFade(t.id);
            state.tracks[t.id].mute = nextMute;
            syncTrackRowDOM(t.id);
            syncTrackToNative(t.id);
          }
        });
        saveState();
        pushTouchBarState();
        renderGroupTargetBar();
      });
    }
    const gtSolo = groupTargetBarEl.querySelector('[data-gt-solo]');
    if (gtSolo) {
      gtSolo.addEventListener('click', () => {
        const nextSolo = !allSolo;
        tTracks.forEach((t) => {
          if (state.tracks[t.id]) {
            state.tracks[t.id].solo = nextSolo;
            syncTrackRowDOM(t.id);
            syncTrackToNative(t.id);
          }
        });
        saveState();
        pushTouchBarState();
        renderGroupTargetBar();
      });
    }
    const gtClear = groupTargetBarEl.querySelector('[data-gt-clear]');
    if (gtClear) {
      gtClear.addEventListener('click', () => setTargetedGroup(null));
    }
  }

  function syncTrackRowDOM(tid) {
    const ts = state.tracks[tid];
    const row = document.querySelector(`.track-row[data-tid="${tid}"]`);
    if (!ts || !row) return;
    row.classList.toggle('muted', ts.mute);
    row.classList.toggle('fading', Boolean(activeFades[tid]));
    const muteBtn = row.querySelector('[data-mute]');
    if (muteBtn) muteBtn.classList.toggle('mute-on', ts.mute);
    const soloBtn = row.querySelector('[data-solo]');
    if (soloBtn) soloBtn.classList.toggle('solo-on', ts.solo);
    const dlyBtn = row.querySelector('[data-dly]');
    if (dlyBtn) dlyBtn.classList.toggle('fx-on', ts.delayOn);
    const revBtn = row.querySelector('[data-rev]');
    if (revBtn) revBtn.classList.toggle('rev-on', ts.revOn);
    const volInp = row.querySelector('[data-vol]');
    if (volInp) volInp.value = String(Math.round(ts.vol * 100));
    const pitchInp = row.querySelector('[data-pitch]');
    if (pitchInp) pitchInp.value = String(ts.pitch);
    const pitchLbl = row.querySelector('[data-pitch-lbl]');
    if (pitchLbl) pitchLbl.textContent = (ts.pitch >= 0 ? '+' : '') + ts.pitch + 'st';
    const decayVal = ts.decay !== undefined ? ts.decay : 100;
    const decayInp = row.querySelector('[data-decay]');
    if (decayInp) decayInp.value = String(decayVal);
    const decayLbl = row.querySelector('[data-decay-lbl]');
    if (decayLbl) decayLbl.textContent = decayVal < 100 ? decayVal + '%' : 'FULL';
  }

  function cancelTrackFade(tid) {
    if (activeFades[tid]) {
      cancelAnimationFrame(activeFades[tid]);
      delete activeFades[tid];
      syncTrackRowDOM(tid);
    }
  }

  function startLiveFade(item, durationSec) {
    const ts = state.tracks[item.id];
    if (!ts) return;
    cancelTrackFade(item.id);

    const fadeIn = ts.mute || ts.vol <= 0.001;
    const targetVol = fadeIn
      ? (liveTargetVol[item.id] > 0.001 ? liveTargetVol[item.id] : (ts.vol > 0.001 ? ts.vol : 1.0))
      : 0;
    const startVol = fadeIn ? 0 : ts.vol;

    if (fadeIn) {
      liveTargetVol[item.id] = targetVol;
      ts.mute = false;
      ts.vol = 0;
    } else {
      liveTargetVol[item.id] = startVol;
    }

    const durMs = Math.max(150, durationSec * 1000);
    const t0 = performance.now();
    let lastTbSync = 0;
    setStatus(
      fadeIn
        ? `Fading ${item.label} IN → ${Math.round(targetVol * 100)}% over ${durationSec.toFixed(1)}s`
        : `Fading ${item.label} OUT → 0% over ${durationSec.toFixed(1)}s`
    );

    const step = (now) => {
      const p = Math.min(1, (now - t0) / durMs);
      ts.vol = startVol + (targetVol - startVol) * p;
      syncTrackRowDOM(item.id);
      syncTrackToNative(item.id);
      if (now - lastTbSync > 85) {
        lastTbSync = now;
        pushTouchBarState();
      }
      if (p < 1) {
        activeFades[item.id] = requestAnimationFrame(step);
      } else {
        delete activeFades[item.id];
        ts.vol = targetVol;
        if (!fadeIn) ts.mute = true;
        syncTrackRowDOM(item.id);
        syncTrackToNative(item.id);
        saveState();
        pushTouchBarState();
      }
    };
    activeFades[item.id] = requestAnimationFrame(step);
    syncTrackRowDOM(item.id);
    syncTrackToNative(item.id);
    pushTouchBarState();
  }

  function clearShiftTimer() {
    shiftDownAt = null;
    shiftFadeSec = null;
    if (shiftStatusTimer) {
      clearInterval(shiftStatusTimer);
      shiftStatusTimer = null;
    }
  }

  function setLiveMode(on) {
    isLiveMode = Boolean(on);
    if (!isLiveMode) clearShiftTimer();
    if (isLiveMode) setActivePage('drums');
    document.body.classList.toggle('live-mode', isLiveMode);
    if (liveModeBtn) liveModeBtn.classList.toggle('active', isLiveMode);
    setStatus(
      isLiveMode
        ? 'Live Mode ON — 1–0: toggle · hold Shift (Ns) + 1–0: fade in/out over Ns · Touch Bar: Vol & Filter'
        : 'Live Mode OFF'
    );
    pushTouchBarState();
  }

  if (liveModeBtn) {
    liveModeBtn.addEventListener('click', () => setLiveMode(!isLiveMode));
  }

  function pushTouchBarState() {
    const visible = getVisibleKit();
    if (!visible.some((t) => t.id === tbSelectedTrackId)) {
      tbSelectedTrackId = visible[0] ? visible[0].id : null;
    }
    const sounds = getTouchBarSounds();
    if (!sounds.some((s) => s.id === tbSelectedSoundId)) {
      tbSelectedSoundId = sounds[0] ? sounds[0].id : null;
    }
    postTouchBar({
      type: 'syncState',
      playing: isPlaying,
      liveMode: isLiveMode,
      filter: Number.isFinite(state.fx.filter) ? state.fx.filter : 96,
      selectedSoundId: tbSelectedSoundId || '',
      sounds,
    });
  }

  function selectTouchBarTrack(tid, audition = false) {
    const visible = getVisibleKit();
    const item = visible.find((t) => t.id === tid) || visible[0];
    if (!item) return;
    tbSelectedTrackId = item.id;
    tbSelectedSoundId = `drum:${item.id}`;
    document.querySelectorAll('.track-row').forEach((r) => {
      r.classList.toggle('tb-selected', r.dataset.tid === tbSelectedTrackId);
    });
    if (audition) {
      ensureAudio().then(() => {
        if (isNative) engine.send('samples.audition', { id: item.id, velLevel: 2 });
        else triggerTrack(item, audioCtx.currentTime, 2);
        flashPad(item.id);
      }).catch(() => {});
    }
    pushTouchBarState();
  }

  function renderSequencer() {
    seqEl.innerHTML = '';
    const visibleKit = getVisibleKit();
    renderGroupTargetBar();
    if (!visibleKit.some((t) => t.id === tbSelectedTrackId)) {
      tbSelectedTrackId = visibleKit[0] ? visibleKit[0].id : null;
    }
    if (visibleKit.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'seq-empty';
      empty.textContent = 'No sounds in this pattern yet — click + LIBRARY to add drum sounds (or ⌘Z to undo).';
      seqEl.appendChild(empty);
      return;
    }
    let prevGroup = null;
    visibleKit.forEach((item, idx) => {
      const ts = state.tracks[item.id];
      const liveKey = idx < LIVE_KEYS.length ? LIVE_KEYS[idx].toUpperCase() : '';
      const row = document.createElement('div');
      row.className =
        `track-row grp-${item.group}` +
        (ts.mute ? ' muted' : '') +
        (targetedGroup === item.group ? ' grp-targeted' : '') +
        (item.id === tbSelectedTrackId ? ' tb-selected' : '') +
        (prevGroup && prevGroup !== item.group ? ' group-sep' : '');
      row.dataset.tid = item.id;
      prevGroup = item.group;

      const meta = document.createElement('div');
      meta.className = 'track-meta';
      meta.innerHTML = `
        <button class="pad-trigger" data-audition title="Audition ${item.label}">
          <span class="group-dot"></span>
          <span>${item.label}</span>
          ${liveKey ? `<span class="live-key-badge" title="Live key: ${liveKey}">${liveKey}</span>` : ''}
        </button>
        <div class="ms-btns">
          <button class="tiny-btn ${ts.mute ? 'mute-on' : ''}" data-mute title="Mute">M</button>
          <button class="tiny-btn ${ts.solo ? 'solo-on' : ''}" data-solo title="Solo">S</button>
          <button class="tiny-btn ${ts.delayOn ? 'fx-on' : ''}" data-dly title="Dub Delay Send">D</button>
          <button class="tiny-btn ${ts.revOn ? 'rev-on' : ''}" data-rev title="Reverb Send">R</button>
        </div>
        <div class="mini-slider-wrap">
          <input type="range" min="0" max="120" value="${Math.round(ts.vol * 100)}" data-vol title="Volume" />
          <span>VOL</span>
        </div>
        <div class="mini-slider-wrap">
          <input type="range" min="-12" max="12" value="${ts.pitch}" step="1" data-pitch title="Pitch (semitones)" />
          <span data-pitch-lbl>${ts.pitch >= 0 ? '+' + ts.pitch : ts.pitch}st</span>
        </div>
        <div class="mini-slider-wrap">
          <input type="range" min="5" max="100" value="${ts.decay !== undefined ? ts.decay : 100}" step="1" data-decay title="Decay (Ableton-style)" />
          <span data-decay-lbl>${ts.decay !== undefined && ts.decay < 100 ? ts.decay + '%' : 'FULL'}</span>
        </div>
        <button type="button" class="tiny-btn track-remove-btn" data-remove title="Remove ${item.label} from active kit (re-add in Library)">×</button>
      `;

      meta.querySelector('[data-remove]').addEventListener('click', () => {
        pushUndo();
        const grid = ensureGridTracks(state.bank[state.activeBank].grid);
        if (grid[item.id]) grid[item.id].fill(0);
        getManualShownSet().delete(item.id);
        saveState();
        notifyOrgChanged();
        syncGridToNative();
        syncTrackToNative(item.id);
        pushTouchBarState();
        setStatus(`Removed ${item.label} from ${state.bank[state.activeBank].name} (⌘Z to undo)`);
      });

      // Audition click & Touch Bar selection (clicking group dot toggles group target)
      meta.querySelector('.group-dot').addEventListener('click', (e) => {
        e.stopPropagation();
        setTargetedGroup(item.group);
      });

      meta.querySelector('[data-audition]').addEventListener('click', async () => {
        selectTouchBarTrack(item.id, false);
        await ensureAudio();
        if (isNative) engine.send('samples.audition', { id: item.id, velLevel: 2 });
        else triggerTrack(item, audioCtx.currentTime, 2);
        flashPad(item.id);
      });

      const applyGroupBool = (prop, nextVal) => {
        if (targetedGroup === item.group) {
          getTargetedTracks(item.group).forEach((t) => {
            if (state.tracks[t.id]) {
              state.tracks[t.id][prop] = nextVal;
              syncTrackRowDOM(t.id);
              syncTrackToNative(t.id);
            }
          });
          renderGroupTargetBar();
        } else {
          ts[prop] = nextVal;
          syncTrackRowDOM(item.id);
          syncTrackToNative(item.id);
        }
      };

      const applyGroupDelta = (prop, delta, min, max, fallback = 0) => {
        if (targetedGroup !== item.group) return;
        getTargetedTracks(item.group).forEach((t) => {
          if (t.id === item.id || !state.tracks[t.id]) return;
          const cur = state.tracks[t.id][prop] !== undefined ? state.tracks[t.id][prop] : fallback;
          state.tracks[t.id][prop] = Math.max(min, Math.min(max, cur + delta));
          if (prop === 'vol' && state.tracks[t.id].vol > 0.001) {
            liveTargetVol[t.id] = state.tracks[t.id].vol;
          }
          syncTrackRowDOM(t.id);
          syncTrackToNative(t.id);
        });
      };

      meta.querySelector('[data-mute]').addEventListener('click', () => {
        applyGroupBool('mute', !ts.mute);
        saveState();
        pushTouchBarState();
      });

      meta.querySelector('[data-solo]').addEventListener('click', () => {
        applyGroupBool('solo', !ts.solo);
        saveState();
        pushTouchBarState();
      });

      meta.querySelector('[data-dly]').addEventListener('click', () => {
        applyGroupBool('delayOn', !ts.delayOn);
        saveState();
      });

      meta.querySelector('[data-rev]').addEventListener('click', () => {
        applyGroupBool('revOn', !ts.revOn);
        saveState();
      });

      meta.querySelector('[data-vol]').addEventListener('input', (e) => {
        cancelTrackFade(item.id);
        const prev = ts.vol;
        ts.vol = Number(e.target.value) / 100;
        if (ts.vol > 0.001) liveTargetVol[item.id] = ts.vol;
        applyGroupDelta('vol', ts.vol - prev, 0, 1.2, 1.0);
        syncTrackToNative(item.id);
        saveState();
        pushTouchBarState();
      });

      const pLbl = meta.querySelector('[data-pitch-lbl]');
      meta.querySelector('[data-pitch]').addEventListener('input', (e) => {
        const prev = ts.pitch || 0;
        ts.pitch = Number(e.target.value);
        pLbl.textContent = (ts.pitch >= 0 ? '+' : '') + ts.pitch + 'st';
        applyGroupDelta('pitch', ts.pitch - prev, -12, 12, 0);
        syncTrackToNative(item.id);
        saveState();
      });

      const dLbl = meta.querySelector('[data-decay-lbl]');
      meta.querySelector('[data-decay]').addEventListener('input', (e) => {
        const prev = ts.decay !== undefined ? ts.decay : 100;
        ts.decay = Number(e.target.value);
        dLbl.textContent = ts.decay < 100 ? ts.decay + '%' : 'FULL';
        applyGroupDelta('decay', ts.decay - prev, 5, 100, 100);
        syncTrackToNative(item.id);
        saveState();
      });

      const stepsRow = document.createElement('div');
      stepsRow.className = 'steps-row';

      for (let col = 0; col < 16; col++) {
        const cell = document.createElement('div');
        cell.className = 'step-cell' + (Math.floor(col / 4) % 2 === 1 ? ' beat-group' : '');
        cell.dataset.tid = item.id;
        cell.dataset.col = String(col);

        cell.addEventListener('mousedown', (e) => {
          e.preventDefault();
          pushUndo();
          const stepIdx = state.page * 16 + col;
          const rowSteps = ensureGridTracks(state.bank[state.activeBank].grid)[item.id];
          const cur = rowSteps[stepIdx] || 0;
          if (e.button === 2 || e.shiftKey) {
            // Cycle Ghost -> Normal -> Accent -> Off
            const next = cur === 0 ? 3 : cur === 3 ? 1 : cur === 1 ? 2 : 0;
            setStep(item.id, stepIdx, next, cell);
            return;
          }
          isPainting = true;
          paintValue = cur > 0 ? 0 : 2;
          setStep(item.id, stepIdx, paintValue, cell);
        });

        cell.addEventListener('mouseenter', () => {
          if (!isPainting) return;
          const stepIdx = state.page * 16 + col;
          setStep(item.id, stepIdx, paintValue, cell);
        });

        cell.addEventListener('contextmenu', (e) => e.preventDefault());
        stepsRow.appendChild(cell);
      }

      row.appendChild(meta);
      row.appendChild(stepsRow);
      seqEl.appendChild(row);
    });

    syncGridFromState();
  }

  document.addEventListener('mouseup', () => {
    if (isPainting) {
      isPainting = false;
      saveState();
    }
  });

  function setStep(tid, stepIdx, val, cellEl) {
    const grid = ensureGridTracks(state.bank[state.activeBank].grid);
    grid[tid][stepIdx] = val;
    cellEl.classList.remove('v1', 'v2', 'v3');
    if (val > 0) cellEl.classList.add('v' + val);
    syncGridToNative();
    syncTrackToNative(tid);
    saveState();
    pushTouchBarState();
  }

  function syncGridFromState() {
    const grid = state.bank[state.activeBank].grid;
    const offset = state.page * 16;
    document.querySelectorAll('.step-cell').forEach((cell) => {
      const v = (grid[cell.dataset.tid] && grid[cell.dataset.tid][offset + Number(cell.dataset.col)]) || 0;
      cell.classList.remove('v1', 'v2', 'v3');
      if (v > 0) cell.classList.add('v' + v);
    });
    pushTouchBarState();
  }

  function flashPad(tid) {
    const btn = document.querySelector(`.track-row[data-tid="${tid}"] .pad-trigger`);
    if (!btn) return;
    btn.classList.add('fired');
    setTimeout(() => btn.classList.remove('fired'), 110);
  }

  function clearPlayhead(silent = false) {
    document.querySelectorAll('.playhead').forEach((el) => el.classList.remove('playhead'));
    document.querySelectorAll('.ruler-num.now').forEach((el) => el.classList.remove('now'));
    playheadListeners.forEach((fn) => fn(null));
    if (!silent) postTouchBar({ type: 'playhead', col: -1 });
  }

  function highlightPlayhead(stepIdx) {
    clearPlayhead(true);
    playheadListeners.forEach((fn) => fn(stepIdx));
    const pageOfStep = Math.floor(stepIdx / 16);
    if (pageOfStep !== state.page) {
      postTouchBar({ type: 'playhead', col: -1 });
      return;
    }
    const col = stepIdx % 16;
    const r = rulerEl.querySelector(`.ruler-num[data-col="${col}"]`);
    if (r) r.classList.add('now');
    document.querySelectorAll(`.step-cell[data-col="${col}"]`).forEach((c) => c.classList.add('playhead'));
    postTouchBar({ type: 'playhead', col });
  }

  // Controls Wiring
  playBtn.addEventListener('click', togglePlay);

  const bpmInput = document.getElementById('bpmInput');
  bpmInput.value = state.bpm;
  bpmInput.addEventListener('input', () => {
    const v = Math.max(80, Math.min(180, Number(bpmInput.value) || 132));
    state.bpm = v;
    if (isNative) engine.send('transport.setBpm', { bpm: state.bpm });
    applyMasterFx();
    saveState();
    bpmListeners.forEach((fn) => fn(state.bpm));
  });

  // Tap Tempo
  let tapTimes = [];
  document.getElementById('tapBtn').addEventListener('click', () => {
    const now = performance.now();
    if (tapTimes.length && now - tapTimes[tapTimes.length - 1] > 2000) tapTimes = [];
    tapTimes.push(now);
    if (tapTimes.length > 5) tapTimes.shift();
    if (tapTimes.length >= 2) {
      let sum = 0;
      for (let i = 1; i < tapTimes.length; i++) sum += tapTimes[i] - tapTimes[i - 1];
      const bpm = Math.round(60000 / (sum / (tapTimes.length - 1)));
      if (bpm >= 80 && bpm <= 180) {
        state.bpm = bpm;
        bpmInput.value = bpm;
        if (isNative) engine.send('transport.setBpm', { bpm: state.bpm });
        applyMasterFx();
        saveState();
        bpmListeners.forEach((fn) => fn(state.bpm));
      }
    }
  });

  document.addEventListener('keyup', (e) => {
    if (e.key === 'Shift') clearShiftTimer();
  });
  window.addEventListener('blur', clearShiftTimer);

  const swingSlider = document.getElementById('swingSlider');
  const swingVal = document.getElementById('swingVal');
  swingSlider.value = state.swing;
  swingVal.textContent = `${state.swing}%`;
  swingSlider.addEventListener('input', () => {
    state.swing = Number(swingSlider.value);
    swingVal.textContent = `${state.swing}%`;
    if (isNative) engine.send('transport.setSwing', { swing: state.swing });
    saveState();
  });

  const len16Btn = document.getElementById('len16Btn');
  const len32Btn = document.getElementById('len32Btn');
  const pageABtn = document.getElementById('pageABtn');
  const pageBBtn = document.getElementById('pageBBtn');
  const pageBox = document.getElementById('pageBox');

  function syncLenPageUI() {
    len16Btn.classList.toggle('active', state.stepsLen === 16);
    len32Btn.classList.toggle('active', state.stepsLen === 32);
    pageBox.style.opacity = state.stepsLen === 32 ? '1' : '0.35';
    pageBox.style.pointerEvents = state.stepsLen === 32 ? 'auto' : 'none';
    if (state.stepsLen === 16) state.page = 0;
    pageABtn.classList.toggle('active', state.page === 0);
    pageBBtn.classList.toggle('active', state.page === 1);
    renderRuler();
    syncGridFromState();
  }

  function setBarPage(nextPage) {
    if (state.stepsLen !== 32) return false;
    const target = nextPage ? 1 : 0;
    if (state.page === target) return false;
    state.page = target;
    syncLenPageUI();
    setStatus(target === 0 ? 'Bar page: A (1–16)' : 'Bar page: B (17–32)');
    return true;
  }

  len16Btn.addEventListener('click', () => { state.stepsLen = 16; if (isNative) engine.send('transport.setStepsLen', { stepsLen: 16 }); saveState(); syncLenPageUI(); });
  len32Btn.addEventListener('click', () => { state.stepsLen = 32; if (isNative) engine.send('transport.setStepsLen', { stepsLen: 32 }); saveState(); syncLenPageUI(); });
  pageABtn.addEventListener('click', () => setBarPage(0));
  pageBBtn.addEventListener('click', () => setBarPage(1));

  // Trackpad / Magic Mouse horizontal swipe to switch Bar Page A/B
  let wheelAccumX = 0;
  let lastWheelMs = 0;
  let lastSwipeMs = 0;
  const onBarPageWheel = (e) => {
    if (state.stepsLen !== 32) return;
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.2 || Math.abs(e.deltaX) < 1) return;
    e.preventDefault();
    const now = performance.now();
    if (now - lastWheelMs > 180) wheelAccumX = 0;
    lastWheelMs = now;
    wheelAccumX += e.deltaX;
    if (Math.abs(wheelAccumX) >= 36 && now - lastSwipeMs > 280) {
      const target = wheelAccumX > 0 ? 1 : 0;
      wheelAccumX = 0;
      if (setBarPage(target)) lastSwipeMs = now;
    }
  };
  [seqEl, document.querySelector('.grid-header'), pageBox].forEach((el) => {
    if (el) el.addEventListener('wheel', onBarPageWheel, { passive: false });
  });

  // Master FX Sliders
  const fxSyncFns = [];
  function bindFx(id, key, fmt) {
    const el = document.getElementById(id);
    const lbl = document.getElementById(id + 'Val');
    el.value = state.fx[key];
    lbl.textContent = fmt(state.fx[key]);
    fxSyncFns.push(() => {
      el.value = state.fx[key];
      lbl.textContent = fmt(state.fx[key]);
    });
    el.addEventListener('input', () => {
      state.fx[key] = Number(el.value);
      lbl.textContent = fmt(state.fx[key]);
      applyMasterFx();
      saveState();
      if (key === 'filter') pushTouchBarState();
    });
  }

  bindFx('fxFilter', 'filter', (v) => {
    const hz = filterSliderToHz(v);
    return hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${Math.round(hz)} Hz`;
  });
  bindFx('fxRes', 'res', (v) => (0.7 + (v / 100) * 11).toFixed(1));
  bindFx('fxDrive', 'drive', (v) => `${v}%`);
  bindFx('fxDelay', 'delay', (v) => `${v}%`);
  bindFx('fxReverb', 'reverb', (v) => `${v}%`);
  bindFx('fxMaster', 'master', (v) => `${v}%`);

  // Generate Hypnotic Clicks & Bottle Opener Polyrhythm
  document.getElementById('genClicksBtn').addEventListener('click', () => {
    pushUndo();
    const grid = state.bank[state.activeBank].grid;
    const clickTracks = ['click_sharp', 'click_soft', 'click_short', 'bottle_1', 'bottle_2', 'chrrtt_glitch'];
    const offbeats = [1, 2, 3, 5, 6, 7, 9, 10, 11, 13, 14, 15];
    clickTracks.forEach((tid, idx) => {
      grid[tid].fill(0);
      const density = tid === 'chrrtt_glitch' ? 2 : tid.startsWith('bottle') ? 3 : 4;
      const chosen = new Set();
      while (chosen.size < density) {
        chosen.add(offbeats[Math.floor(Math.random() * offbeats.length)]);
      }
      chosen.forEach((s) => {
        const vel = Math.random() > 0.65 ? 3 : Math.random() > 0.35 ? 2 : 1;
        grid[tid][s] = vel;
        // Mirror with slight variation into bar 2
        const s2 = (s + (Math.random() > 0.8 ? 2 : 0)) % 16;
        grid[tid][16 + s2] = vel;
      });
    });
    saveState();
    notifyOrgChanged();
    syncGridFromState();
    syncGridToNative();
    syncAllTracksToNative();
    setStatus('Generated fresh Techno click & bottle-opener groove!');
  });

  // Clear / Copy / Paste / Reset
  document.getElementById('clearBtn').addEventListener('click', () => {
    pushUndo();
    state.bank[state.activeBank].grid = emptyGrid();
    getManualShownSet().clear();
    saveState();
    notifyOrgChanged();
    syncGridFromState();
    syncGridToNative();
    syncAllTracksToNative();
    setStatus(`Cleared ${state.bank[state.activeBank].name}`);
  });

  let clipboardGrid = null;
  document.getElementById('copyPatBtn').addEventListener('click', () => {
    clipboardGrid = JSON.parse(JSON.stringify(state.bank[state.activeBank].grid));
    setStatus(`Copied ${state.bank[state.activeBank].name}`);
  });

  document.getElementById('pastePatBtn').addEventListener('click', () => {
    if (!clipboardGrid) return setStatus('Copy a pattern first');
    pushUndo();
    state.bank[state.activeBank].grid = ensureGridTracks(JSON.parse(JSON.stringify(clipboardGrid)));
    saveState();
    notifyOrgChanged();
    syncGridFromState();
    syncGridToNative();
    syncAllTracksToNative();
    setStatus(`Pasted into ${state.bank[state.activeBank].name}`);
  });

  document.getElementById('resetPatBtn').addEventListener('click', () => {
    pushUndo();
    state.bank = buildFactoryBank();
    state.activeBank = 0;
    Object.keys(manualShownByBank).forEach((k) => delete manualShownByBank[k]);
    saveState();
    renderBank();
    notifyOrgChanged();
    syncGridFromState();
    if (isNative) {
      state.bank.forEach((_, idx) => syncGridToNative(idx));
      syncActiveBankToNative();
      syncAllTracksToNative();
    }
    setStatus('Restored factory Techno patterns');
  });

  // Export 4-Bar Stereo WAV Loop via OfflineAudioContext
  function audioBufferToWavBlob(buffer) {
    const numCh = buffer.numberOfChannels;
    const sr = buffer.sampleRate;
    const len = buffer.length;
    const byteLen = len * numCh * 2;
    const ab = new ArrayBuffer(44 + byteLen);
    const view = new DataView(ab);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + byteLen, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numCh, true);
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * numCh * 2, true);
    view.setUint16(32, numCh * 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, byteLen, true);

    const chans = [];
    for (let c = 0; c < numCh; c++) chans.push(buffer.getChannelData(c));
    let offset = 44;
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < numCh; c++) {
        const s = Math.max(-1, Math.min(1, chans[c][i]));
        view.setInt16(offset, s < 0 ? s * 32768 : s * 32767, true);
        offset += 2;
      }
    }
    return new Blob([ab], { type: 'audio/wav' });
  }

  function buildOfflineMasterBus(off) {
    const oFilter = off.createBiquadFilter();
    oFilter.type = 'lowpass';
    oFilter.frequency.value = filterSliderToHz(state.fx.filter);
    oFilter.Q.value = 0.7 + (state.fx.res / 100) * 11;

    const oDrive = off.createWaveShaper();
    oDrive.curve = makeDriveCurve(state.fx.drive);
    oDrive.oversample = '2x';
    const oKickBus = buildKickPunchBus(off, oDrive);

    const oComp = off.createDynamicsCompressor();
    oComp.threshold.value = -10;
    oComp.knee.value = 6;
    oComp.ratio.value = 4;
    oComp.attack.value = 0.020;
    oComp.release.value = 0.10;

    const oMaster = off.createGain();
    oMaster.gain.value = state.fx.master / 100;

    const oDelay = off.createDelay(2.0);
    oDelay.delayTime.value = Math.min(1.8, (60 / state.bpm) * 0.75);
    const oDF = off.createBiquadFilter();
    oDF.type = 'bandpass';
    oDF.frequency.value = 1600;
    const oDFb = off.createGain();
    oDFb.gain.value = 0.44;
    const oDWet = off.createGain();
    oDWet.gain.value = (state.fx.delay / 100) * 0.75;
    oDelay.connect(oDF);
    oDF.connect(oDFb);
    oDFb.connect(oDelay);
    oDF.connect(oDWet);

    const oRev = off.createConvolver();
    oRev.buffer = makeImpulseResponse(off, 2.2, 2.7);
    const oRWet = off.createGain();
    oRWet.gain.value = (state.fx.reverb / 100) * 0.8;
    oRev.connect(oRWet);

    oDrive.connect(oFilter);
    oDWet.connect(oFilter);
    oRWet.connect(oFilter);
    oFilter.connect(oComp);
    oComp.connect(oMaster);
    oMaster.connect(off.destination);

    return { drive: oDrive, kickBus: oKickBus, delay: oDelay, reverb: oRev };
  }

  // Live master stereo recorder
  let recNode = null;
  let recSilent = null;
  let recChunksL = [];
  let recChunksR = [];

  async function startLiveRecording() {
    await ensureAudio();
    if (recNode) return;
    recChunksL = [];
    recChunksR = [];
    recNode = audioCtx.createScriptProcessor(4096, 2, 2);
    recSilent = audioCtx.createGain();
    recSilent.gain.value = 0;
    recNode.onaudioprocess = (e) => {
      recChunksL.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      recChunksR.push(new Float32Array(e.inputBuffer.getChannelData(1)));
    };
    masterGain.connect(recNode);
    recNode.connect(recSilent);
    recSilent.connect(audioCtx.destination);
  }

  function stopLiveRecording() {
    if (!recNode) return null;
    try { masterGain.disconnect(recNode); } catch (_) {}
    try { recNode.disconnect(); } catch (_) {}
    try { recSilent.disconnect(); } catch (_) {}
    recNode = null;
    recSilent = null;

    const totalLen = recChunksL.reduce((acc, c) => acc + c.length, 0);
    if (!totalLen || !audioCtx) return null;
    const buf = audioCtx.createBuffer(2, totalLen, audioCtx.sampleRate);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    let off = 0;
    for (let i = 0; i < recChunksL.length; i++) {
      outL.set(recChunksL[i], off);
      outR.set(recChunksR[i], off);
      off += recChunksL[i].length;
    }
    recChunksL = [];
    recChunksR = [];
    return { blob: audioBufferToWavBlob(buf), durationSec: totalLen / audioCtx.sampleRate };
  }

  document.getElementById('exportWavBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    setStatus('Rendering 4-bar stereo WAV loop with FX...');
    try {
      await ensureAudio();
      let wavBlob;
      if (isNative) {
        const res = await engine.invoke('export.patternWav', { totalSteps: 64 });
        wavBlob = await engine.fetchWavBlob(res.blobUrl);
      } else {
        const sr = 48000;
        const totalSteps = 64; // 4 bars
        let totalDur = 0;
        for (let s = 0; s < totalSteps; s++) totalDur += stepDuration(s);

        const off = new OfflineAudioContext(2, Math.ceil(totalDur * sr), sr);
        const nodes = buildOfflineMasterBus(off);
        const pat = state.bank[state.activeBank].grid;

        let t = 0;
        for (let s = 0; s < totalSteps; s++) {
          const idx = s % state.stepsLen;
          KIT.forEach((kitItem) => {
            const v = pat[kitItem.id][idx] || 0;
            if (v > 0 && isTrackAudible(kitItem.id)) {
              triggerTrack(kitItem, t, v, off, nodes);
            }
          });
          t += stepDuration(s);
        }

        if (window.__synthLoops && window.__synthLoops.renderOffline) {
          window.__synthLoops.renderOffline(off, nodes, totalSteps, stepDuration, state.bpm);
        }

        const rendered = await off.startRendering();
        wavBlob = audioBufferToWavBlob(rendered);
      }
      const a = document.createElement('a');
      const safeName = state.bank[state.activeBank].name.replace(/[^a-z0-9]+/gi, '_');
      a.href = URL.createObjectURL(wavBlob);
      a.download = `TEkno_${safeName}_${state.bpm}BPM.wav`;
      a.click();
      setStatus(`Exported 4-bar WAV loop (${state.bpm} BPM)`);
    } catch (err) {
      setStatus('WAV export error: ' + err.message);
    } finally {
      btn.disabled = false;
    }
  });

  // Export Standard MIDI File (.mid) mapped to C1–D#2
  function writeVarLen(val) {
    const out = [val & 0x7f];
    val >>= 7;
    while (val > 0) {
      out.unshift((val & 0x7f) | 0x80);
      val >>= 7;
    }
    return out;
  }

  document.getElementById('exportMidiBtn').addEventListener('click', () => {
    const ppq = 480;
    const stepTicks = ppq / 4; // 120 ticks per 16th note
    const pat = state.bank[state.activeBank].grid;
    const events = [];

    // Tempo meta event
    const usPerBeat = Math.round(60000000 / state.bpm);
    events.push({ tick: 0, bytes: [0xff, 0x51, 0x03, (usPerBeat >> 16) & 255, (usPerBeat >> 8) & 255, usPerBeat & 255] });

    for (let s = 0; s < state.stepsLen; s++) {
      const swingShift = s % 2 === 1 ? Math.round((state.swing / 100) * 0.5 * stepTicks) : 0;
      const tick = s * stepTicks + swingShift;
      KIT.forEach((kitItem) => {
        const v = pat[kitItem.id][s] || 0;
        if (v > 0 && isTrackAudible(kitItem.id)) {
          events.push({ tick, bytes: [0x90, kitItem.midi, VEL_MIDI[v]] });
          events.push({ tick: tick + 60, bytes: [0x80, kitItem.midi, 0] });
        }
      });
    }

    events.sort((a, b) => a.tick - b.tick);
    const trackBytes = [];
    let lastTick = 0;
    events.forEach((ev) => {
      const delta = Math.max(0, ev.tick - lastTick);
      lastTick = ev.tick;
      trackBytes.push(...writeVarLen(delta), ...ev.bytes);
    });
    trackBytes.push(0x00, 0xff, 0x2f, 0x00); // End of track

    const header = [
      0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6,
      0, 0, 0, 1, (ppq >> 8) & 255, ppq & 255,
      0x4d, 0x54, 0x72, 0x6b,
      (trackBytes.length >> 24) & 255,
      (trackBytes.length >> 16) & 255,
      (trackBytes.length >> 8) & 255,
      trackBytes.length & 255,
    ];

    const blob = new Blob([new Uint8Array([...header, ...trackBytes])], { type: 'audio/midi' });
    const a = document.createElement('a');
    const safeName = state.bank[state.activeBank].name.replace(/[^a-z0-9]+/gi, '_');
    a.href = URL.createObjectURL(blob);
    a.download = `TEkno_${safeName}_${state.bpm}BPM.mid`;
    a.click();
    setStatus(`Exported MIDI pattern (mapped to C1–D#2, ${state.bpm} BPM)`);
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
    } else if (e.code === 'Space') {
      e.preventDefault();
      if (window.__arrangement && window.__arrangement.isPlaying()) {
        window.__arrangement.stop();
      } else {
        togglePlay();
      }
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'ArrowLeft') {
      if (state.stepsLen === 32) {
        e.preventDefault();
        setBarPage(0);
      }
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'ArrowRight') {
      if (state.stepsLen === 32) {
        e.preventDefault();
        setBarPage(1);
      }
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const idx = PAGES_ORDER.indexOf(activeWorkspacePage);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const next = PAGES_ORDER[(idx + step + PAGES_ORDER.length) % PAGES_ORDER.length];
      setActivePage(next);
      setStatus(`Page: ${next.toUpperCase()}`);
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'Tab') {
      if (state.stepsLen === 32) {
        e.preventDefault();
        setBarPage(state.page === 0 ? 1 : 0);
      }
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setLiveMode(!isLiveMode);
    } else if (isLiveMode && e.key === 'Shift' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('[data-page="drums"]')?.hidden) {
      if (shiftDownAt === null) {
        shiftDownAt = performance.now();
        shiftFadeSec = null;
        if (shiftStatusTimer) clearInterval(shiftStatusTimer);
        shiftStatusTimer = setInterval(() => {
          if (shiftDownAt === null) return;
          const sec = ((performance.now() - shiftDownAt) / 1000).toFixed(1);
          setStatus(`Shift held: ${sec}s — press 1–0 to fade instruments in/out over ${sec}s`);
        }, 100);
      }
    } else if (isLiveMode && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('[data-page="drums"]')?.hidden) {
      const cIdx = LIVE_CODES.indexOf(e.code);
      const kIdx = cIdx !== -1 ? cIdx : LIVE_KEYS.indexOf(e.key.toLowerCase());
      if (kIdx !== -1) {
        const visible = getVisibleKit();
        const item = visible[kIdx];
        if (item && state.tracks[item.id]) {
          e.preventDefault();
          if (e.shiftKey) {
            if (shiftDownAt === null) shiftDownAt = performance.now();
            if (shiftFadeSec === null) {
              shiftFadeSec = Math.max(0.2, (performance.now() - shiftDownAt) / 1000);
            }
            if (shiftStatusTimer) {
              clearInterval(shiftStatusTimer);
              shiftStatusTimer = null;
            }
            startLiveFade(item, shiftFadeSec);
          } else {
            cancelTrackFade(item.id);
            const ts = state.tracks[item.id];
            ts.mute = !ts.mute;
            if (!ts.mute && ts.vol <= 0.001) {
              ts.vol = liveTargetVol[item.id] > 0.001 ? liveTargetVol[item.id] : 0.85;
            }
            syncTrackRowDOM(item.id);
            syncTrackToNative(item.id);
            saveState();
            selectTouchBarTrack(item.id, false);
          }
        }
      }
    } else if (!isLiveMode && e.shiftKey && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && activeWorkspacePage === 'drums') {
      const cIdx = LIVE_CODES.indexOf(e.code);
      if (cIdx !== -1 && window.__synthLoops && window.__synthLoops.getLoops) {
        const loop = window.__synthLoops.getLoops()[cIdx];
        if (loop) {
          e.preventDefault();
          const nextMute = !loop.mute;
          window.__synthLoops.setMute(loop.id, nextMute);
          setStatus(`Synth Loop "${loop.name}" ${nextMute ? 'MUTED' : 'ON'} (⇧${LIVE_KEYS[cIdx]})`);
        }
      }
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && ['1', '2', '3', '4', '5', '6', '7'].includes(e.key)) {
      const idx = Number(e.key) - 1;
      if (idx < state.bank.length) {
        state.activeBank = idx;
        saveState();
        renderBank();
        notifyOrgChanged();
        syncGridFromState();
        syncActiveBankToNative();
        syncAllTracksToNative();
      }
    }
  });

  document.addEventListener('keyup', (e) => {
    if (e.key === 'Shift') clearShiftTimer();
  });
  window.addEventListener('blur', clearShiftTimer);

  // Simple Synth (Ableton Simpler-style: Osc / Filter / Amp+Filter Env / LFO / Global)
  const SYNTH_DEFAULT = {
    wave: 'sawtooth', mono: false, transpose: 0, octave: 2, detune: 0, glide: 0,
    uni: 1, uniSpread: 30, o2Wave: 'square', o2Semi: 0, o2Fine: 8, o2Level: 0,
    ftype: 'lowpass', cutoff: 62, res: 28, fenv: 40, drive: 20,
    aA: 2, aD: 320, aS: 0, aR: 120,
    fA: 2, fD: 260, fS: 0, fR: 120,
    lfoShape: 'sine', lfoRate: 40, lfoPitch: 0, lfoFilter: 0, lfoVol: 0,
    vol: 75, pan: 0, dly: 35, rev: 30,
  };
  const synthState = Object.assign({}, SYNTH_DEFAULT);
  try { Object.assign(synthState, JSON.parse(localStorage.getItem('teknoSynth') || '{}')); } catch (_) {}
  function syncSimpleSynthToNative() {
    if (!isNative) return;
    engine.send('simpleSynth.setParams', { params: { ...synthState } });
  }
  const saveSynth = () => {
    try { localStorage.setItem('teknoSynth', JSON.stringify(synthState)); } catch (_) {}
    syncSimpleSynthToNative();
  };

  const cutHz = (v) => 40 * Math.pow(18000 / 40, v / 100);
  const tms = (v) => 1 + Math.pow(v / 100, 3) * 5000; // slider 0-100 -> 1ms..5s (shown values are ms)
  const lfoHz = (v) => 0.1 * Math.pow(200, v / 100);
  const fmtMs = (ms) => (ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : Math.round(ms) + ' ms');

  // Panel spec: [section, [ [type, key, label, min, max, step, formatter, options] ... ]]
  const WAVES = [['sawtooth', 'SAW'], ['square', 'SQR'], ['triangle', 'TRI'], ['sine', 'SIN']];
  const SYNTH_SECTIONS = [
    ['OSCILLATOR', [
      ['seg', 'wave', 'WAVE', WAVES],
      ['seg', 'mono', 'VOICES', [[false, 'POLY'], [true, 'MONO']]],
      ['rng', 'transpose', 'TRANSPOSE', -24, 24, 1, (v) => (v > 0 ? '+' : '') + v + ' st'],
      ['rng', 'detune', 'DETUNE', -50, 50, 1, (v) => (v > 0 ? '+' : '') + v + ' ct'],
      ['rng', 'uni', 'UNISON', 1, 7, 1, (v) => v + (v === 1 ? ' voice' : ' voices')],
      ['rng', 'uniSpread', 'UNI SPREAD', 0, 100, 1, (v) => Math.round(v / 100 * 50) + ' ct'],
      ['rng', 'glide', 'GLIDE', 0, 100, 1, (v) => Math.round(Math.pow(v / 100, 2) * 600) + ' ms'],
    ]],
    ['OSCILLATOR 2', [
      ['rng', 'o2Level', 'LEVEL', 0, 100, 1, (v) => (v === 0 ? 'OFF' : v + '%')],
      ['seg', 'o2Wave', 'WAVE', WAVES],
      ['rng', 'o2Semi', 'SEMI', -24, 24, 1, (v) => (v > 0 ? '+' : '') + v + ' st'],
      ['rng', 'o2Fine', 'FINE', -50, 50, 1, (v) => (v > 0 ? '+' : '') + v + ' ct'],
    ]],
    ['FILTER', [
      ['seg', 'ftype', 'TYPE', [['lowpass', 'LP'], ['highpass', 'HP'], ['bandpass', 'BP']]],
      ['rng', 'cutoff', 'FREQ', 0, 100, 1, (v) => { const h = cutHz(v); return h >= 1000 ? (h / 1000).toFixed(1) + ' kHz' : Math.round(h) + ' Hz'; }],
      ['rng', 'res', 'RES', 0, 100, 1, (v) => (0.5 + v / 100 * 18).toFixed(1)],
      ['rng', 'drive', 'DRIVE', 0, 100, 1, (v) => v + '%'],
      ['rng', 'fenv', 'ENV AMT', -100, 100, 1, (v) => v + '%'],
    ]],
    ['AMP ENVELOPE', [
      ['rng', 'aA', 'ATTACK', 0, 100, 1, (v) => fmtMs(tms(v))],
      ['rng', 'aD', 'DECAY', 0, 100, 1, (v) => fmtMs(tms(v))],
      ['rng', 'aS', 'SUSTAIN', 0, 100, 1, (v) => v + '%'],
      ['rng', 'aR', 'RELEASE', 0, 100, 1, (v) => fmtMs(tms(v))],
    ]],
    ['FILTER ENVELOPE', [
      ['rng', 'fA', 'ATTACK', 0, 100, 1, (v) => fmtMs(tms(v))],
      ['rng', 'fD', 'DECAY', 0, 100, 1, (v) => fmtMs(tms(v))],
      ['rng', 'fS', 'SUSTAIN', 0, 100, 1, (v) => v + '%'],
      ['rng', 'fR', 'RELEASE', 0, 100, 1, (v) => fmtMs(tms(v))],
    ]],
    ['LFO', [
      ['seg', 'lfoShape', 'SHAPE', [['sine', 'SIN'], ['triangle', 'TRI'], ['square', 'SQR'], ['sawtooth', 'SAW']]],
      ['rng', 'lfoRate', 'RATE', 0, 100, 1, (v) => lfoHz(v).toFixed(1) + ' Hz'],
      ['rng', 'lfoPitch', '→ PITCH', 0, 100, 1, (v) => v + '%'],
      ['rng', 'lfoFilter', '→ FILTER', 0, 100, 1, (v) => v + '%'],
      ['rng', 'lfoVol', '→ VOLUME', 0, 100, 1, (v) => v + '%'],
    ]],
    ['GLOBAL', [
      ['rng', 'vol', 'VOLUME', 0, 100, 1, (v) => v + '%'],
      ['rng', 'pan', 'PAN', -100, 100, 1, (v) => (v === 0 ? 'C' : v < 0 ? 'L' + -v : 'R' + v)],
      ['rng', 'dly', 'DLY SEND', 0, 100, 1, (v) => v + '%'],
      ['rng', 'rev', 'REV SEND', 0, 100, 1, (v) => v + '%'],
      ['oct', 'octave', 'OCTAVE'],
    ]],
  ];

  // Band-limited waves (512 harmonics) + 4x-oversampled tanh saturator
  const synthWavesByCtx = new WeakMap();
  function getSynthWave(type, ctx = audioCtx) {
    let map = synthWavesByCtx.get(ctx);
    if (!map) {
      map = {};
      synthWavesByCtx.set(ctx, map);
    }
    if (map[type]) return map[type];
    const N = 512, re = new Float32Array(N), im = new Float32Array(N);
    for (let k = 1; k < N; k++) {
      if (type === 'sawtooth') im[k] = (2 / Math.PI) / k * (k % 2 ? 1 : -1) * -1;
      else if (type === 'square') im[k] = k % 2 ? 4 / (Math.PI * k) : 0;
      else if (type === 'triangle') im[k] = k % 2 ? (8 / (Math.PI * Math.PI * k * k)) * (((k - 1) / 2) % 2 ? -1 : 1) : 0;
      else if (type === 'sine') im[k] = k === 1 ? 1 : 0;
    }
    return (map[type] = ctx.createPeriodicWave(re, im, { disableNormalization: false }));
  }
  let synthSatCurve = null;
  function getSynthSatCurve() {
    if (synthSatCurve) return synthSatCurve;
    const n = 2048, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(x * 2) / Math.tanh(2); }
    return (synthSatCurve = c);
  }

  const synthVoices = new Set();
  const scheduledSynthTimers = new Set();
  let synthLastFreq = null;

  function releaseVoice(v, t) {
    if (v.released) return;
    v.released = true;
    const s = synthState;
    const aR = tms(s.aR) / 1000, fR = tms(s.fR) / 1000;
    const hold = (p) => (p.cancelAndHoldAtTime ? p.cancelAndHoldAtTime(t) : p.cancelScheduledValues(t));
    hold(v.amp.gain);
    v.amp.gain.setTargetAtTime(0, t, aR / 4);
    hold(v.fmod.offset);
    v.fmod.offset.setTargetAtTime(0, t, fR / 4);
    const end = t + aR + 0.1;
    v.oscs.forEach((o) => o.stop(end));
    v.lfo.stop(end);
    v.fmod.stop(end);
    const set = v.voiceSet || synthVoices;
    v.oscs[0].onended = () => set.delete(v);
  }

  function triggerSynthVoice(semi, startTime, vel = 1, ctx = audioCtx, offlineOpts = null, customDest = null) {
    const s = synthState;
    const now = startTime;
    const voiceSet = offlineOpts ? offlineOpts.activeVoices : synthVoices;
    if (s.mono) voiceSet.forEach((v) => releaseVoice(v, now));
    const midi = 12 * (s.octave + 1) + semi + s.transpose;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const lastFreq = offlineOpts ? offlineOpts.lastFreqRef.val : synthLastFreq;

    const glideSec = Math.pow(s.glide / 100, 2) * 0.6;
    const oscs = [];
    const mix = ctx.createGain();
    const n = Math.max(1, s.uni), spread = (s.uniSpread / 100) * 50;
    const addOsc = (type, f, cents, level) => {
      for (let i = 0; i < n; i++) {
        const o = ctx.createOscillator();
        o.setPeriodicWave(getSynthWave(type, ctx));
        o.detune.value = (Math.random() - 0.5) * 6 + cents + (n > 1 ? spread * (i / (n - 1) * 2 - 1) : 0);
        if (glideSec > 0.001 && lastFreq) {
          o.frequency.setValueAtTime(lastFreq * f / freq, now);
          o.frequency.exponentialRampToValueAtTime(f, now + glideSec);
        } else o.frequency.setValueAtTime(f, now);
        const g = ctx.createGain();
        g.gain.value = level / Math.sqrt(n);
        o.connect(g); g.connect(mix);
        oscs.push(o);
      }
    };
    addOsc(s.wave, freq, s.detune, 1);
    if (s.o2Level > 0) addOsc(s.o2Wave, freq * Math.pow(2, s.o2Semi / 12), s.detune + s.o2Fine, s.o2Level / 100);
    if (offlineOpts) offlineOpts.lastFreqRef.val = freq;
    else synthLastFreq = freq;

    // 24 dB/oct filter: two cascaded biquads, saturation in front (drive)
    const flt = ctx.createBiquadFilter(), flt2 = ctx.createBiquadFilter();
    const resDb = (s.res / 100) * 14;
    [flt, flt2].forEach((f) => {
      f.type = s.ftype;
      f.frequency.value = cutHz(s.cutoff);
      f.Q.value = s.ftype === 'bandpass' ? 0.7 + s.res / 100 * 10 : 0.5 + resDb / 2;
    });
    const driveG = ctx.createGain();
    driveG.gain.value = 0.4 + (s.drive / 100) * 2.2;
    const sat = ctx.createWaveShaper();
    sat.curve = getSynthSatCurve(); sat.oversample = '4x';
    const comp = ctx.createGain();
    comp.gain.value = 1 / (0.7 + (s.drive / 100) * 0.6) * (1 + (s.res / 100) * 0.5);

    const amp = ctx.createGain();
    const peak = 0.4 * vel;
    const aA = tms(s.aA) / 1000, aD = tms(s.aD) / 1000;
    const aAc = Math.max(aA, 0.004); // anti-click
    amp.gain.setValueAtTime(0, now);
    amp.gain.setTargetAtTime(peak, now, aAc / 3.5);
    amp.gain.setTargetAtTime(peak * s.aS / 100, now + aA, aD / 4);

    // Filter envelope (cents): up to +/- 6000 ct at 100%
    const fAmt = (s.fenv / 100) * 6000, fA = tms(s.fA) / 1000, fD = tms(s.fD) / 1000;
    const fmod = ctx.createConstantSource();
    fmod.offset.setValueAtTime(0, now);
    fmod.offset.linearRampToValueAtTime(fAmt, now + fA);
    fmod.offset.setTargetAtTime(fAmt * s.fS / 100, now + fA, fD / 4);
    fmod.connect(flt.detune); fmod.connect(flt2.detune);

    // LFO -> pitch / filter / volume
    const lfo = ctx.createOscillator();
    lfo.type = s.lfoShape;
    lfo.frequency.value = lfoHz(s.lfoRate);
    const lp = ctx.createGain(); lp.gain.value = (s.lfoPitch / 100) * 100;   // +/-100 ct
    const lf = ctx.createGain(); lf.gain.value = (s.lfoFilter / 100) * 2400;  // +/-2 oct
    const trem = ctx.createGain(); trem.gain.value = 1 - s.lfoVol / 200;
    const lv = ctx.createGain(); lv.gain.value = s.lfoVol / 200;
    lfo.connect(lp); oscs.forEach((o) => lp.connect(o.detune));
    lfo.connect(lf); lf.connect(flt.detune); lf.connect(flt2.detune);
    lfo.connect(lv); lv.connect(trem.gain);

    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) pan.pan.value = s.pan / 100;
    const out = ctx.createGain(); out.gain.value = s.vol / 100;

    mix.connect(driveG); driveG.connect(sat); sat.connect(flt); flt.connect(flt2); flt2.connect(comp); comp.connect(amp); amp.connect(trem); trem.connect(out);
    const dst = pan ? (out.connect(pan), pan) : out;
    if (offlineOpts) {
      dst.connect(offlineOpts.dest);
      if (offlineOpts.delay && s.dly > 0) { const d = ctx.createGain(); d.gain.value = s.dly / 100; dst.connect(d); d.connect(offlineOpts.delay); }
      if (offlineOpts.reverb && s.rev > 0) { const r = ctx.createGain(); r.gain.value = s.rev / 100; dst.connect(r); r.connect(offlineOpts.reverb); }
    } else {
      const dstDry = customDest ? customDest.drive : driveNode;
      const dstDly = customDest ? customDest.delay : delayNode;
      const dstRev = customDest ? customDest.reverb : reverbConvolver;
      dst.connect(dstDry);
      if (s.dly > 0) { const d = ctx.createGain(); d.gain.value = s.dly / 100; dst.connect(d); d.connect(dstDly); }
      if (s.rev > 0) { const r = ctx.createGain(); r.gain.value = s.rev / 100; dst.connect(r); r.connect(dstRev); }
    }

    oscs.forEach((o) => o.start(now)); lfo.start(now); fmod.start(now);
    const voice = { oscs, lfo, fmod, amp, flt, semi, released: false, voiceSet };
    voiceSet.add(voice);
    if (offlineOpts) {
      releaseVoice(voice, now + Math.max(0.02, offlineOpts.gateSec));
    }
    return voice;
  }

  async function renderSynthLoopOffline({ grid, length, gate }) {
    await ensureAudio();
    if (isNative) {
      const res = await engine.invoke('synthSeq.renderLoop', {
        id: 'simple',
        length,
        gate,
        grid,
        bpm: state.bpm,
      });
      const buffer = await engine.fetchAudioBuffer(res.blobUrl, res.sampleRate || 48000);
      return { buffer, bpm: res.bpm || state.bpm, steps: res.steps || length };
    }
    const sr = audioCtx.sampleRate;
    let loopDur = 0;
    for (let s = 0; s < length; s++) loopDur += stepDuration(s);
    const loopSamples = Math.max(1, Math.round(loopDur * sr));
    const tailSec = Math.min(2.5, tms(synthState.aR) / 1000 + 0.25);
    const off = new OfflineAudioContext(2, Math.ceil((loopDur + tailSec) * sr), sr);

    const activeVoices = new Set();
    const lastFreqRef = { val: null };
    let t = 0;
    for (let s = 0; s < length; s++) {
      const dur = stepDuration(s);
      const gateSec = dur * (gate / 100);
      for (let semi = 0; semi <= 12; semi++) {
        const v = grid[semi] ? grid[semi][s] : 0;
        if (v > 0) {
          triggerSynthVoice(semi, t, v === 2 ? 1.15 : 0.85, off, {
            dest: off.destination,
            gateSec,
            activeVoices,
            lastFreqRef,
          });
        }
      }
      t += dur;
    }

    const rendered = await off.startRendering();
    const loopBuf = audioCtx.createBuffer(2, loopSamples, sr);
    for (let ch = 0; ch < 2; ch++) {
      const src = rendered.getChannelData(ch);
      const dst = loopBuf.getChannelData(ch);
      for (let i = 0; i < loopSamples && i < src.length; i++) dst[i] = src[i];
      for (let i = loopSamples; i < src.length; i++) {
        const idx = i % loopSamples;
        dst[idx] = Math.max(-1, Math.min(1, dst[idx] + src[i]));
      }
    }
    return { buffer: loopBuf, bpm: state.bpm, steps: length };
  }

  async function synthNoteOn(semi) {
    await ensureAudio();
    if (isNative) {
      const midi = 12 * (synthState.octave + 1) + semi + synthState.transpose;
      engine.send('simpleSynth.noteOn', { semi, vel: 1, midiNote: midi });
      return { semi, midiNote: midi, isNative: true };
    }
    return triggerSynthVoice(semi, audioCtx.currentTime, 1);
  }

  function synthPlayScheduled(semi, startTime, gateSec, vel = 0.85, customDest = null) {
    if (isNative || !audioCtx) return;
    const voice = triggerSynthVoice(semi, startTime, vel, audioCtx, null, customDest);
    const offTime = startTime + Math.max(0.02, gateSec);
    const delayMs = Math.max(0, (offTime - audioCtx.currentTime) * 1000 - 15);
    const tid = setTimeout(() => {
      scheduledSynthTimers.delete(tid);
      releaseVoice(voice, Math.max(offTime, audioCtx.currentTime));
    }, delayMs);
    scheduledSynthTimers.add(tid);
  }

  function stopAllSynthVoices() {
    if (isNative) {
      engine.send('simpleSynth.allOff', {});
      return;
    }
    scheduledSynthTimers.forEach((tid) => clearTimeout(tid));
    scheduledSynthTimers.clear();
    const now = audioCtx ? audioCtx.currentTime : 0;
    synthVoices.forEach((v) => releaseVoice(v, now));
  }

  async function synthAudition(semi) {
    await ensureAudio();
    if (isNative) {
      engine.send('simpleSynth.audition', { semi });
      return;
    }
    synthPlayScheduled(semi, audioCtx.currentTime, 0.18, 0.85);
  }

  function synthNoteOff(voice) {
    if (!voice) return;
    if (isNative || voice.isNative) {
      engine.send('simpleSynth.noteOff', { semi: voice.semi, midiNote: voice.midiNote });
      return;
    }
    releaseVoice(voice, audioCtx.currentTime);
  }

  const midiVoices = {};
  window.__webSynthMidi = {
    isOpen: () => !document.getElementById('synthBody').hidden,
    on: async (note) => { midiVoices[note] = true; const v = await synthNoteOn(note - 12 * (synthState.octave + 1)); if (midiVoices[note]) midiVoices[note] = v; else synthNoteOff(v); },
    off: (note) => { const v = midiVoices[note]; delete midiVoices[note]; if (v && v !== true) synthNoteOff(v); },
    allOff: () => { Object.keys(midiVoices).forEach((n) => { const v = midiVoices[n]; delete midiVoices[n]; if (v && v !== true) synthNoteOff(v); }); },
    bend: (v) => { synthState.detune = Math.round(v * 50); syncSimpleSynthToNative(); },
    mod: (v) => { synthState.cutoff = Math.round(v * 100); syncSimpleSynthToNative(); },
  };

  const SYNTH_KEYS = [
    ['a', 0, 0], ['w', 1, 1], ['s', 2, 0], ['e', 3, 1], ['d', 4, 0], ['f', 5, 0], ['t', 6, 1],
    ['g', 7, 0], ['y', 8, 1], ['h', 9, 0], ['u', 10, 1], ['j', 11, 0], ['k', 12, 0],
  ];

  let synthOctValEl = null;

  function setSynthOctave(oct) {
    const next = Math.max(0, Math.min(6, Math.round(oct)));
    if (synthState.octave === next) return;
    synthState.octave = next;
    if (synthOctValEl) synthOctValEl.textContent = synthState.octave;
    saveSynth();
    synthOctaveListeners.forEach((fn) => fn(synthState.octave));
  }

  function renderSynthGrid() {
    const grid = document.getElementById('synthGrid');
    if (!grid) return;
    grid.innerHTML = '';
    synthOctValEl = null;
    SYNTH_SECTIONS.forEach(([title, ctrls]) => {
      const sec = document.createElement('div');
      sec.className = 'synth-sec';
      sec.innerHTML = `<div class="synth-sec-title">${title}</div>`;
      ctrls.forEach((c) => {
        const [type, key, label] = c;
        const row = document.createElement('div');
        row.className = 'synth-row';
        if (type === 'rng') {
          const [, , , min, max, step, fmt] = c;
          row.innerHTML = `<label>${label} <span></span></label><input type="range" min="${min}" max="${max}" step="${step}">`;
          const inp = row.querySelector('input'), val = row.querySelector('span');
          inp.value = synthState[key]; val.textContent = fmt(synthState[key]);
          inp.addEventListener('input', () => { synthState[key] = Number(inp.value); val.textContent = fmt(synthState[key]); saveSynth(); });
          inp.addEventListener('dblclick', () => { inp.value = SYNTH_DEFAULT[key]; inp.dispatchEvent(new Event('input')); });
        } else if (type === 'seg') {
          row.innerHTML = `<label>${label}</label><div class="seg-group"></div>`;
          const grp = row.querySelector('.seg-group');
          c[3].forEach(([v, t]) => {
            const b = document.createElement('button');
            b.className = 'seg-btn' + (synthState[key] === v ? ' active' : '');
            b.textContent = t;
            b.addEventListener('click', () => {
              synthState[key] = v; saveSynth();
              grp.querySelectorAll('.seg-btn').forEach((x) => x.classList.remove('active'));
              b.classList.add('active');
            });
            grp.appendChild(b);
          });
        } else if (type === 'oct') {
          row.innerHTML = `<label>${label}</label><div class="seg-group"><button class="seg-btn">-</button><span class="oct-val"></span><button class="seg-btn">+</button></div>`;
          const [dn, up] = row.querySelectorAll('.seg-btn'), ov = row.querySelector('.oct-val');
          synthOctValEl = ov;
          ov.textContent = synthState.octave;
          const set = (d) => setSynthOctave(synthState.octave + d);
          dn.addEventListener('click', () => set(-1)); up.addEventListener('click', () => set(1));
        }
        sec.appendChild(row);
      });
      grid.appendChild(sec);
    });
  }

  function syncAllUIFromState() {
    bpmInput.value = state.bpm;
    swingSlider.value = state.swing;
    swingVal.textContent = `${state.swing}%`;
    fxSyncFns.forEach((fn) => fn());
    applyMasterFx();
    syncLenPageUI();
    renderBank();
    renderSequencer();
    renderSynthGrid();
    pushTouchBarState();
    bpmListeners.forEach((fn) => fn(state.bpm));
    synthOctaveListeners.forEach((fn) => fn(synthState.octave));
  }

  function ensureTrackDefaultsForKit() {
    KIT.forEach((t) => {
      if (!state.tracks[t.id]) {
        state.tracks[t.id] = {
          vol: t.vol,
          pitch: t.pitch,
          decay: 100,
          mute: false,
          solo: false,
          delayOn: t.delay > 0.14,
          revOn: t.rev > 0.18,
        };
      }
    });
  }

  function initSynthUI() {
    const rack = document.getElementById('synthRack');
    if (!rack) return;
    const toggle = document.getElementById('synthToggle');
    const body = document.getElementById('synthBody');
    toggle.addEventListener('click', () => {
      const open = body.hidden;
      body.hidden = !open;
      if (open && window.__surgePanelClose) window.__surgePanelClose();
      window.__webSynthClose = () => { body.hidden = true; rack.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); };
      rack.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', String(open));
    });

    // Build sections
    renderSynthGrid();

    // Keyboard
    const kbd = document.getElementById('synthKbd');
    const held = {};
    const keyEls = {};
    const down = async (semi) => {
      if (held[semi]) return;
      held[semi] = true;
      keyEls[semi].classList.add('active');
      const v = await synthNoteOn(semi);
      if (!held[semi]) synthNoteOff(v); else held[semi] = v;
    };
    const up = (semi) => {
      const v = held[semi];
      delete held[semi];
      keyEls[semi].classList.remove('active');
      if (v && v !== true) synthNoteOff(v);
    };
    SYNTH_KEYS.forEach(([k, semi, black]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'kbd-key' + (black ? ' black' : '');
      b.textContent = k.toUpperCase();
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); down(semi); });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => b.addEventListener(ev, () => up(semi)));
      keyEls[semi] = b;
      kbd.appendChild(b);
    });
    const keyMap = Object.fromEntries(SYNTH_KEYS.map(([k, s]) => [k, s]));
    window.addEventListener('keydown', (e) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (isLiveMode || body.hidden || body.closest('[data-page]')?.hidden) return;
      const s = keyMap[e.key.toLowerCase()];
      if (s !== undefined) down(s);
    });
    window.addEventListener('keyup', (e) => {
      const s = keyMap[e.key.toLowerCase()];
      if (s !== undefined) up(s);
    });
  }

  function audioBufferToBase64Wav(buffer) {
    const numCh = buffer.numberOfChannels;
    const sr = buffer.sampleRate;
    const len = buffer.length;
    const byteLen = len * numCh * 2;
    const ab = new ArrayBuffer(44 + byteLen);
    const view = new DataView(ab);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + byteLen, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numCh, true);
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * numCh * 2, true);
    view.setUint16(32, numCh * 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, byteLen, true);

    const chans = [];
    for (let c = 0; c < numCh; c++) chans.push(buffer.getChannelData(c));
    let offset = 44;
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < numCh; c++) {
        const s = Math.max(-1, Math.min(1, chans[c][i]));
        view.setInt16(offset, s < 0 ? s * 32768 : s * 32767, true);
        offset += 2;
      }
    }
    const u8 = new Uint8Array(ab);
    const CHUNK = 0x8000;
    let bin = '';
    for (let i = 0; i < u8.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  function addCustomSample({ id, label, group = 'perc', buffer }) {
    if (!buffer) return null;
    const baseSlug = String(id || label || 'vocal_slice')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'vocal_slice';
    let finalId = baseSlug;
    let n = 2;
    while (KIT.some((t) => t.id === finalId) && !id) {
      finalId = `${baseSlug}_${n++}`;
    }
    const b64 = audioBufferToBase64Wav(buffer);
    let item = KIT.find((t) => t.id === finalId);
    if (item) {
      item.b64 = b64;
      if (label) item.label = String(label).slice(0, 28);
      if (group) item.group = group;
    } else {
      const maxMidi = KIT.reduce((m, x) => Math.max(m, x.midi || 35), 35);
      item = {
        id: finalId,
        midi: Math.min(127, maxMidi + 1),
        label: String(label || finalId).slice(0, 28),
        group: GROUPS_ORDER.includes(group) ? group : 'perc',
        choke: 0,
        vol: 0.9,
        pitch: 0,
        delay: 0.1,
        rev: 0.15,
        b64,
      };
      KIT.push(item);
    }
    buffers[item.id] = buffer;
    ensureTrackDefaultsForKit();
    state.bank.forEach((p) => { p.grid = ensureGridTracks(p && p.grid); });
    delete sampleOrg.hidden[item.id];
    delete sampleOrg.deleted[item.id];
    saveSampleOrg();
    saveState();
    notifyOrgChanged();
    syncCustomSampleToNative(item);
    syncTrackToNative(item.id);
    pushTouchBarState();
    return item;
  }

  window.__tekno = {
    ensureAudio,
    ctx: () => audioCtx || (isNative ? engine.getOfflineCtx() : null),
    flashPad,
    drive: () => driveNode,
    delay: () => delayNode,
    reverb: () => reverbConvolver,
    getBpm: () => state.bpm,
    onBpmChange: (fn) => bpmListeners.add(fn),
    getStepsLen: () => state.stepsLen,
    getBank: () => state.bank,
    getActiveBank: () => state.activeBank,
    isTrackAudible,
    getKit: () => KIT,
    stepDuration,
    setStatus,
    audioBufferToWavBlob,
    isPlaying: () => isPlaying,
    stopPlay,
    onBeforePlay: (fn) => beforePlayListeners.add(fn),
    triggerDrumGridStep,
    triggerDrumPatternStep,
    buildOfflineMasterBus,
    startLiveRecording,
    stopLiveRecording,
    onStep: (fn) => stepListeners.add(fn),
    onStop: (fn) => stopListeners.add(fn),
    onPlayhead: (fn) => playheadListeners.add(fn),
    samples: {
      getAll: () => KIT.map((t) => ({
        id: t.id,
        label: t.label,
        group: getEffectiveGroup(t),
        inKit: isSampleInKit(t.id),
        deleted: isSampleDeleted(t.id),
      })),
      setInKit: (id, on) => {
        pushUndo();
        const grid = ensureGridTracks(state.bank[state.activeBank].grid);
        if (on) {
          delete sampleOrg.hidden[id];
          getManualShownSet().add(id);
        } else {
          if (grid[id]) grid[id].fill(0);
          getManualShownSet().delete(id);
          saveState();
        }
        saveSampleOrg();
        notifyOrgChanged();
        syncGridToNative();
        syncTrackToNative(id);
        pushTouchBarState();
      },
      setAllInKit: (on) => {
        pushUndo();
        const grid = ensureGridTracks(state.bank[state.activeBank].grid);
        KIT.forEach((t) => {
          if (isSampleDeleted(t.id)) return;
          if (on) {
            delete sampleOrg.hidden[t.id];
            getManualShownSet().add(t.id);
          } else {
            if (grid[t.id]) grid[t.id].fill(0);
            getManualShownSet().delete(t.id);
          }
        });
        saveState();
        saveSampleOrg();
        notifyOrgChanged();
        syncGridToNative();
        syncAllTracksToNative();
        pushTouchBarState();
      },
      deleteSample: (id) => {
        pushUndo();
        sampleOrg.deleted[id] = true;
        saveSampleOrg();
        notifyOrgChanged();
        syncTrackToNative(id);
        pushTouchBarState();
      },
      restoreDeleted: () => {
        pushUndo();
        sampleOrg.deleted = {};
        saveSampleOrg();
        notifyOrgChanged();
        syncAllTracksToNative();
        pushTouchBarState();
      },
      cycleGroup: (id) => {
        const item = KIT.find((t) => t.id === id);
        if (!item) return;
        const cur = getEffectiveGroup(item);
        const next = GROUPS_ORDER[(GROUPS_ORDER.indexOf(cur) + 1) % GROUPS_ORDER.length];
        sampleOrg.groups[id] = next;
        saveSampleOrg();
        notifyOrgChanged();
        syncTrackToNative(id);
      },
      audition: async (id) => {
        const item = KIT.find((t) => t.id === id);
        if (!item) return;
        await ensureAudio();
        if (isNative) engine.send('samples.audition', { id: item.id, velLevel: 2 });
        else triggerTrack(item, audioCtx.currentTime, 2);
        flashPad(item.id);
      },
      onOrgChange: (fn) => orgListeners.add(fn),
      addCustomSample,
    },
    synth: {
      playScheduled: synthPlayScheduled,
      triggerOfflineVoice: (semi, startTime, vel, offCtx, offlineOpts) => triggerSynthVoice(semi, startTime, vel, offCtx, offlineOpts),
      audition: synthAudition,
      stopAll: stopAllSynthVoices,
      renderLoopOffline: renderSynthLoopOffline,
      getOctave: () => synthState.octave,
      setOctave: setSynthOctave,
      onOctaveChange: (fn) => synthOctaveListeners.add(fn),
    },
    project: {
      getState: () => JSON.parse(JSON.stringify({
        sequencer: state,
        sampleOrg,
        simpleSynth: synthState,
      })),
      getKitItems: () => KIT,
      getUsedSampleIds: () => {
        const used = new Set();
        KIT.forEach((t) => {
          if (isSampleInKit(t.id)) used.add(t.id);
        });
        state.bank.forEach((pat) => {
          if (!pat || !pat.grid) return;
          KIT.forEach((t) => {
            const row = pat.grid[t.id];
            if (Array.isArray(row) && row.some((v) => v > 0)) used.add(t.id);
          });
        });
        const arrState = window.__arrangement && window.__arrangement.getState ? window.__arrangement.getState() : null;
        if (arrState && Array.isArray(arrState.drumClips)) {
          arrState.drumClips.forEach((clip) => {
            if (!clip || !clip.grid) return;
            KIT.forEach((t) => {
              const row = clip.grid[t.id];
              if (Array.isArray(row) && row.some((v) => v > 0)) used.add(t.id);
            });
          });
        }
        return KIT.filter((t) => used.has(t.id)).map((t) => t.id);
      },
      loadCollectedSample: async (meta, b64Wav) => {
        if (!meta || !meta.id || !b64Wav) return;
        let item = KIT.find((t) => t.id === meta.id);
        if (!item) {
          item = {
            id: meta.id,
            midi: Number.isFinite(meta.midi) ? meta.midi : 60,
            label: meta.label || meta.id,
            group: meta.group || 'perc',
            choke: Number.isFinite(meta.choke) ? meta.choke : 0,
            vol: Number.isFinite(meta.vol) ? meta.vol : 0.85,
            pitch: Number.isFinite(meta.pitch) ? meta.pitch : 0,
            delay: Number.isFinite(meta.delay) ? meta.delay : 0,
            rev: Number.isFinite(meta.rev) ? meta.rev : 0.1,
            b64: b64Wav,
          };
          KIT.push(item);
        } else {
          item.b64 = b64Wav;
          if (meta.label) item.label = meta.label;
          if (meta.group) item.group = meta.group;
        }
        ensureTrackDefaultsForKit();
        if (isNative) {
          syncCustomSampleToNative(item);
          syncTrackToNative(item.id);
        } else if (audioCtx) {
          try {
            const ab = base64ToArrayBuffer(b64Wav);
            buffers[item.id] = await audioCtx.decodeAudioData(ab);
          } catch (_) {}
        }
      },
      applyState: ({ sequencer, sampleOrg: nextOrg, simpleSynth } = {}) => {
        stopPlay();
        if (sequencer && typeof sequencer === 'object') {
          if (Number.isFinite(sequencer.bpm)) state.bpm = Math.max(80, Math.min(180, Math.round(sequencer.bpm)));
          if (Number.isFinite(sequencer.swing)) state.swing = Math.max(0, Math.min(45, Math.round(sequencer.swing)));
          state.stepsLen = sequencer.stepsLen === 16 ? 16 : 32;
          state.page = state.stepsLen === 32 && sequencer.page === 1 ? 1 : 0;
          if (sequencer.fx && typeof sequencer.fx === 'object') {
            Object.assign(state.fx, sequencer.fx);
          }
          ensureTrackDefaultsForKit();
          if (sequencer.tracks && typeof sequencer.tracks === 'object') {
            for (const id of Object.keys(state.tracks)) {
              if (sequencer.tracks[id] && typeof sequencer.tracks[id] === 'object') {
                Object.assign(state.tracks[id], sequencer.tracks[id]);
              }
            }
          }
          if (Array.isArray(sequencer.bank) && sequencer.bank.length > 0) {
            state.bank = sequencer.bank.map((pat, i) => ({
              name: (pat && pat.name) || `P${i + 1}`,
              grid: ensureGridTracks(pat && pat.grid),
            }));
          }
          state.activeBank = Math.max(0, Math.min(state.bank.length - 1, Number(sequencer.activeBank) || 0));
        }
        if (nextOrg && typeof nextOrg === 'object') {
          sampleOrg = {
            hidden: nextOrg.hidden && typeof nextOrg.hidden === 'object' ? { ...nextOrg.hidden } : {},
            deleted: nextOrg.deleted && typeof nextOrg.deleted === 'object' ? { ...nextOrg.deleted } : {},
            groups: nextOrg.groups && typeof nextOrg.groups === 'object' ? { ...nextOrg.groups } : {},
          };
        }
        if (simpleSynth && typeof simpleSynth === 'object') {
          Object.assign(synthState, SYNTH_DEFAULT, simpleSynth);
        }
        saveState();
        saveSampleOrg();
        saveSynth();
        syncAllUIFromState();
        notifyOrgChanged();
        if (isNative) {
          engine.send('transport.setBpm', { bpm: state.bpm });
          engine.send('transport.setSwing', { swing: state.swing });
          engine.send('transport.setStepsLen', { stepsLen: state.stepsLen });
          state.bank.forEach((_, idx) => syncGridToNative(idx));
          syncActiveBankToNative();
          syncAllTracksToNative();
        }
      },
      resetToNew: async () => {
        stopPlay();
        for (let i = KIT.length - 1; i >= 0; i--) {
          if (!BUILTIN_KIT_IDS.has(KIT[i].id)) {
            const removedId = KIT[i].id;
            delete buffers[removedId];
            delete state.tracks[removedId];
            KIT.splice(i, 1);
            if (isNative) engine.send('samples.remove', { id: removedId });
          } else {
            const origB64 = BUILTIN_KIT_B64[KIT[i].id];
            if (KIT[i].b64 !== origB64) {
              KIT[i].b64 = origB64;
              if (isNative) {
                syncCustomSampleToNative(KIT[i]);
              } else if (audioCtx) {
                try {
                  buffers[KIT[i].id] = await audioCtx.decodeAudioData(base64ToArrayBuffer(origB64));
                } catch (_) {}
              }
            }
          }
        }
        state.bpm = 132;
        state.swing = 8;
        state.stepsLen = 32;
        state.page = 0;
        state.activeBank = 0;
        state.fx = { filter: 96, res: 15, drive: 18, delay: 34, reverb: 28, master: 85 };
        state.tracks = {};
        ensureTrackDefaultsForKit();
        state.bank = [
          makePattern('A1 · Pattern 1', {}),
          makePattern('A2 · Pattern 2', {}),
          makePattern('A3 · Pattern 3', {}),
          makePattern('A4 · Pattern 4', {}),
          makePattern('B1 · Blank', {}),
          makePattern('B2 · Blank', {}),
          makePattern('B3 · Blank', {}),
        ];
        sampleOrg = { hidden: {}, deleted: {}, groups: {} };
        Object.assign(synthState, SYNTH_DEFAULT);
        saveState();
        saveSampleOrg();
        saveSynth();
        syncAllUIFromState();
        notifyOrgChanged();
        if (isNative) {
          engine.send('transport.setBpm', { bpm: state.bpm });
          engine.send('transport.setSwing', { swing: state.swing });
          engine.send('transport.setStepsLen', { stepsLen: state.stepsLen });
          state.bank.forEach((_, idx) => syncGridToNative(idx));
          syncActiveBankToNative();
          syncAllTracksToNative();
        }
      },
    },
  };

  window.__teknoTouchBar = {
    togglePlay,
    selectSound: (id) => {
      tbSelectedSoundId = id || null;
      pushTouchBarState();
    },
    toggleSoundMute: (id) => {
      const targetId = id || tbSelectedSoundId;
      if (!targetId) return;
      const [kind, rawId] = targetId.split(':');
      if (kind === 'drum') {
        const ts = state.tracks[rawId];
        if (!ts) return;
        ts.mute = !ts.mute;
        const row = document.querySelector(`.track-row[data-tid="${rawId}"]`);
        if (row) {
          row.classList.toggle('muted', ts.mute);
          const btn = row.querySelector('[data-mute]');
          if (btn) btn.classList.toggle('mute-on', ts.mute);
        }
        syncTrackToNative(rawId);
        saveState();
      } else if (kind === 'loop' && window.__synthLoops) {
        const loop = window.__synthLoops.getLoops().find((l) => l.id === rawId);
        if (loop) window.__synthLoops.setMute(rawId, !loop.mute);
      } else if (kind === 'vocal' && window.__vocalLab) {
        const cur = window.__vocalLab.getTouchBarSound();
        if (cur) window.__vocalLab.setMute(!cur.mute);
      } else if (kind === 'synthseq' && window.__synthSeq) {
        const seq = window.__synthSeq.getSeq(rawId);
        if (seq) window.__synthSeq.setEnabled(rawId, !seq.enabled);
      }
      pushTouchBarState();
    },
    setSoundVol: (id, vol) => {
      const targetId = id || tbSelectedSoundId;
      if (!targetId) return;
      const clamped = Math.max(0, Math.min(1.2, Number(vol) || 0));
      const [kind, rawId] = targetId.split(':');
      if (kind === 'drum') {
        const ts = state.tracks[rawId];
        if (!ts) return;
        ts.vol = clamped;
        const row = document.querySelector(`.track-row[data-tid="${rawId}"]`);
        const inp = row && row.querySelector('[data-vol]');
        if (inp) inp.value = String(Math.round(clamped * 100));
        syncTrackToNative(rawId);
        saveState();
      } else if (kind === 'loop' && window.__synthLoops) {
        window.__synthLoops.setVol(rawId, clamped);
      } else if (kind === 'vocal' && window.__vocalLab) {
        window.__vocalLab.setVol(clamped);
      }
      pushTouchBarState();
    },
    setFilter: (val) => {
      const clamped = Math.max(0, Math.min(100, Number(val) || 0));
      state.fx.filter = clamped;
      const el = document.getElementById('fxFilter');
      const lbl = document.getElementById('fxFilterVal');
      if (el) el.value = String(Math.round(clamped));
      if (lbl) {
        const hz = filterSliderToHz(clamped);
        lbl.textContent = hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${Math.round(hz)} Hz`;
      }
      applyMasterFx();
      saveState();
      pushTouchBarState();
    },
    requestSync: pushTouchBarState,
  };

  const PAGES_ORDER = ['drums', 'synth', 'vocals', 'arrange'];
  let activeWorkspacePage = 'drums';

  function setActivePage(page) {
    const target = PAGES_ORDER.includes(page) ? page : 'drums';
    activeWorkspacePage = target;
    document.querySelectorAll('[data-page]').forEach((el) => {
      el.hidden = el.dataset.page !== target;
    });
    document.querySelectorAll('#pageTabs [data-page-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.pageTab === target);
    });
    if (target === 'synth') {
      const sb = document.getElementById('synthBody');
      const sgb = document.getElementById('surgeBody');
      if (sb && sgb && sb.hidden && sgb.hidden) {
        document.getElementById('synthToggle')?.click();
      }
    } else if (target === 'vocals') {
      const vb = document.getElementById('vocalBody');
      if (vb && vb.hidden) document.getElementById('vocalToggle')?.click();
    } else if (target === 'arrange') {
      const ab = document.getElementById('arrBody');
      if (ab && ab.hidden) document.getElementById('arrToggle')?.click();
    }
  }

  function initPageAndLibraryUI() {
    document.querySelectorAll('#pageTabs [data-page-tab]').forEach((btn) => {
      btn.addEventListener('click', () => setActivePage(btn.dataset.pageTab));
    });
    window.__tekno.setPage = setActivePage;

    const modal = document.getElementById('sampleLibModal');
    const openBtn = document.getElementById('openLibraryBtn');
    const closeBtn = document.getElementById('sampleLibClose');
    const libBody = document.getElementById('sampleLibBody');
    const libSec = document.getElementById('sampleLibSection');
    const closeModal = () => {
      if (modal) modal.hidden = true;
    };
    if (openBtn && modal) {
      openBtn.addEventListener('click', () => {
        if (libBody) libBody.hidden = false;
        if (libSec) libSec.classList.add('open');
        modal.hidden = false;
      });
    }
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeModal();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal && !modal.hidden) closeModal();
    });
  }

  // Init
  renderBank();
  renderSequencer();
  syncLenPageUI();
  initSynthUI();
  initPageAndLibraryUI();
  setActivePage('drums');
  setTimeout(() => {
    const onSynthStateChanged = () => {
      updateSynthTabBadge();
      renderDrumsSynthLoops();
      pushTouchBarState();
    };
    if (window.__synthLoops && window.__synthLoops.onChange) {
      window.__synthLoops.onChange(onSynthStateChanged);
    }
    if (window.__synthSeq && window.__synthSeq.onChange) {
      window.__synthSeq.onChange(onSynthStateChanged);
    }
    updateSynthTabBadge();
    renderDrumsSynthLoops();
    pushTouchBarState();
  }, 0);
})();
