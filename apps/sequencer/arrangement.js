// Ableton-style Arrangement View — full-track timeline, per-lane mixer/filter buses, live synth lanes, quicksave & WAV export
(function () {
  const tekno = window.__tekno;
  const synthLoops = window.__synthLoops;
  const mount = document.getElementById('arrMount');
  if (!tekno || !mount) return;
  const engine = window.__teknoEngine;
  const isNative = Boolean(engine && engine.isNative);

  const STORAGE_KEY = 'tekno_arrangement_v1';
  const BAR_OPTIONS = [16, 32, 64, 128];
  const LIVE_SYNTHS = [
    { id: 'simple', laneKey: 'live:simple', label: 'SIMPLE SYNTH', sub: 'Live', dotCls: 'arr-dot-simple', clipCls: 'loop-c-simple', rackId: 'synthRack', toggleId: 'synthToggle', bodyId: 'synthBody' },
    { id: 'surge', laneKey: 'live:surge', label: 'SURGE XT', sub: 'Live', dotCls: 'arr-dot-surge', clipCls: 'loop-c-surge', rackId: 'surgeRack', toggleId: 'surgeToggle', bodyId: 'surgeBody' },
  ];
  const DEFAULT_FX = { vol: 1.0, filterType: 'lowpass', cutoff: 100, res: 0, dly: 0, rev: 0 };

  const sectionEl = document.getElementById('arrSection');
  const toggleBtn = document.getElementById('arrToggle');
  const bodyEl = document.getElementById('arrBody');
  const summaryEl = document.getElementById('arrSummary');
  const badgeEl = document.getElementById('arrStatusBadge');
  const quickTriggerBtn = document.getElementById('quickSaveToArrBtn');

  function getSynthSeq() {
    return window.__synthSeq || null;
  }

  function getSurgeSeq() {
    return window.__surgeSeq || null;
  }

  function makeEmptyState(bars = 32) {
    return {
      bars,
      selectedDrumPat: 0,
      loopSong: false,
      drums: new Array(bars).fill(null),
      drumClips: [],
      liveSynths: {
        simple: new Array(bars).fill(0),
        surge: new Array(bars).fill(0),
      },
      loops: {},
      laneFx: {},
      trackMute: {},
      trackSolo: {},
    };
  }

  function resizeArray(arr, len, fillVal) {
    const out = new Array(len).fill(fillVal);
    if (!Array.isArray(arr)) return out;
    const limit = Math.min(arr.length, len);
    for (let i = 0; i < limit; i++) out[i] = arr[i];
    return out;
  }

  function normalizeFx(raw, base = DEFAULT_FX) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      vol: Number.isFinite(src.vol) ? Math.max(0, Math.min(1.5, src.vol)) : base.vol,
      filterType: src.filterType === 'highpass' ? 'highpass' : 'lowpass',
      cutoff: Number.isFinite(src.cutoff) ? Math.max(0, Math.min(100, Math.round(src.cutoff))) : base.cutoff,
      res: Number.isFinite(src.res) ? Math.max(0, Math.min(100, Math.round(src.res))) : base.res,
      dly: Number.isFinite(src.dly) ? Math.max(0, Math.min(100, Math.round(src.dly))) : base.dly,
      rev: Number.isFinite(src.rev) ? Math.max(0, Math.min(100, Math.round(src.rev))) : base.rev,
    };
  }

  function normalizeDrumClips(rawClips) {
    if (!Array.isArray(rawClips)) return [];
    const out = [];
    for (const c of rawClips) {
      if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.grid || typeof c.grid !== 'object') continue;
      const stepsLen = c.stepsLen === 16 ? 16 : 32;
      const grid = {};
      const trackLabels = [];
      for (const [tid, row] of Object.entries(c.grid)) {
        if (!Array.isArray(row)) continue;
        const normRow = resizeArray(row, 32, 0).map((v) => {
          const n = Number(v);
          return n >= 1 && n <= 3 ? Math.round(n) : 0;
        });
        if (normRow.some((v) => v > 0)) {
          grid[tid] = normRow;
          trackLabels.push(tid);
        }
      }
      if (!trackLabels.length) continue;
      out.push({
        id: c.id,
        name: String(c.name || 'Snap').slice(0, 24),
        sourceName: String(c.sourceName || '').slice(0, 24),
        stepsLen,
        colorIdx: Number.isInteger(c.colorIdx) ? Math.max(0, c.colorIdx) % 7 : out.length % 7,
        trackCount: Number.isInteger(c.trackCount) && c.trackCount > 0 ? c.trackCount : trackLabels.length,
        trackLabels: Array.isArray(c.trackLabels) && c.trackLabels.length ? c.trackLabels.map(String) : trackLabels,
        grid,
      });
    }
    return out;
  }

  function normalizeState(raw) {
    const def = makeEmptyState(32);
    if (!raw || typeof raw !== 'object') return def;
    const bars = BAR_OPTIONS.includes(raw.bars) ? raw.bars : 32;
    const drumClips = normalizeDrumClips(raw.drumClips);
    const clipIds = new Set(drumClips.map((c) => c.id));
    const drums = resizeArray(raw.drums, bars, null).map((v) => {
      if (typeof v === 'string' && clipIds.has(v)) return v;
      if (Number.isInteger(v) && v >= 0 && v < 16) return v;
      return null;
    });
    const rawLive = raw.liveSynths && typeof raw.liveSynths === 'object' ? raw.liveSynths : {};
    const liveSynths = {
      simple: resizeArray(rawLive.simple, bars, 0).map((v) => (v ? 1 : 0)),
      surge: resizeArray(rawLive.surge, bars, 0).map((v) => (v ? 1 : 0)),
    };
    const loops = {};
    if (raw.loops && typeof raw.loops === 'object') {
      for (const [id, lane] of Object.entries(raw.loops)) {
        loops[id] = resizeArray(lane, bars, 0).map((v) => (v ? 1 : 0));
      }
    }
    const laneFx = {};
    if (raw.laneFx && typeof raw.laneFx === 'object') {
      for (const [k, v] of Object.entries(raw.laneFx)) {
        if (v && typeof v === 'object') laneFx[k] = normalizeFx(v);
      }
    }
    let selectedDrumPat = 0;
    if (typeof raw.selectedDrumPat === 'string' && clipIds.has(raw.selectedDrumPat)) {
      selectedDrumPat = raw.selectedDrumPat;
    } else if (Number.isInteger(raw.selectedDrumPat)) {
      selectedDrumPat = Math.max(0, raw.selectedDrumPat);
    }
    return {
      bars,
      selectedDrumPat,
      loopSong: Boolean(raw.loopSong),
      drums,
      drumClips,
      liveSynths,
      loops,
      laneFx,
      trackMute: raw.trackMute && typeof raw.trackMute === 'object' ? { ...raw.trackMute } : {},
      trackSolo: raw.trackSolo && typeof raw.trackSolo === 'object' ? { ...raw.trackSolo } : {},
    };
  }

  function loadState() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      return normalizeState(raw);
    } catch (_) {
      return makeEmptyState(32);
    }
  }

  const arr = loadState();
  function syncArrangementToNative() {
    if (!isNative) return;
    engine.send('arrangement.sync', {
      bars: arr.bars,
      loopSong: Boolean(arr.loopSong),
      drums: arr.drums,
      drumClips: arr.drumClips,
      liveSynths: arr.liveSynths,
      loops: arr.loops,
      laneFx: arr.laneFx,
      trackMute: arr.trackMute,
      trackSolo: arr.trackSolo,
    });
  }

  function syncLaneFxToNative(laneKey) {
    if (!isNative) return;
    engine.send('arrangement.setLaneFx', {
      laneKey,
      fx: getLaneFx(laneKey),
      mute: Boolean(arr.trackMute[laneKey]),
      solo: Boolean(arr.trackSolo[laneKey]),
    });
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
    } catch (_) {}
    syncArrangementToNative();
  }

  function getLoops() {
    return synthLoops ? synthLoops.getLoops() : [];
  }

  function findDrumClip(id) {
    return arr.drumClips.find((c) => c.id === id) || null;
  }

  function ensureLoopLane(loopId) {
    if (!Array.isArray(arr.loops[loopId]) || arr.loops[loopId].length !== arr.bars) {
      arr.loops[loopId] = resizeArray(arr.loops[loopId], arr.bars, 0);
    }
    return arr.loops[loopId];
  }

  function ensureLiveLane(id) {
    if (!Array.isArray(arr.liveSynths[id]) || arr.liveSynths[id].length !== arr.bars) {
      arr.liveSynths[id] = resizeArray(arr.liveSynths[id], arr.bars, 0);
    }
    return arr.liveSynths[id];
  }

  function getLastOccupiedBar() {
    let last = -1;
    for (let b = 0; b < arr.bars; b++) {
      if (arr.drums[b] !== null) last = Math.max(last, b);
    }
    LIVE_SYNTHS.forEach(({ id }) => {
      const lane = ensureLiveLane(id);
      for (let b = 0; b < arr.bars; b++) {
        if (lane[b]) last = Math.max(last, b);
      }
    });
    getLoops().forEach((loop) => {
      const lane = ensureLoopLane(loop.id);
      for (let b = 0; b < arr.bars; b++) {
        if (lane[b]) last = Math.max(last, b);
      }
    });
    return last + 1;
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function barDurationSec(bpm = tekno.getBpm()) {
    return (60 / bpm) * 4;
  }

  function isLaneAudible(laneKey) {
    const keys = ['drums', ...LIVE_SYNTHS.map((s) => s.laneKey), ...getLoops().map((l) => l.id)];
    const anySolo = keys.some((k) => Boolean(arr.trackSolo[k]));
    if (anySolo) return Boolean(arr.trackSolo[laneKey]) && !arr.trackMute[laneKey];
    return !arr.trackMute[laneKey];
  }

  function shortPatName(name, idx) {
    const first = String(name || `P${idx + 1}`).split('·')[0].trim();
    return first.slice(0, 6);
  }

  function downloadBlob(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
  }

  // ---------- Per-Lane Mixer & Filter Bus Engine ----------
  const laneFilterHz = (val) => 20 * Math.pow(900, val / 100); // 20 Hz -> 18 kHz
  const laneResToQ = (val) => 0.7 + (val / 100) * 14;
  const formatHz = (hz) => (hz >= 1000 ? `${(hz / 1000).toFixed(1)}k` : `${Math.round(hz)}`);

  function getLaneFx(laneKey, loopObj = null) {
    if (!arr.laneFx[laneKey]) {
      const base = loopObj
        ? {
            vol: Number.isFinite(loopObj.vol) ? Math.max(0, Math.min(1.5, loopObj.vol)) : 1.0,
            filterType: 'lowpass',
            cutoff: 100,
            res: 0,
            dly: loopObj.delayOn ? 45 : 0,
            rev: loopObj.revOn ? 38 : 0,
          }
        : DEFAULT_FX;
      arr.laneFx[laneKey] = { ...base };
    } else {
      arr.laneFx[laneKey] = normalizeFx(arr.laneFx[laneKey]);
    }
    return arr.laneFx[laneKey];
  }

  function createLaneBus(ctx, masterNodes, fx, audible) {
    const input = ctx.createGain();
    input.gain.value = 1;
    const filter = ctx.createBiquadFilter();
    filter.type = fx.filterType;
    filter.frequency.value = laneFilterHz(fx.cutoff);
    filter.Q.value = laneResToQ(fx.res);

    const gain = ctx.createGain();
    gain.gain.value = audible ? fx.vol : 0;

    const dlySend = ctx.createGain();
    dlySend.gain.value = (fx.dly / 100) * 0.75;
    const revSend = ctx.createGain();
    revSend.gain.value = (fx.rev / 100) * 0.75;

    const trackDly = ctx.createGain();
    trackDly.gain.value = audible ? fx.vol : 0;
    const trackRev = ctx.createGain();
    trackRev.gain.value = audible ? fx.vol : 0;

    input.connect(filter);
    filter.connect(gain);
    gain.connect(masterNodes.drive);
    gain.connect(dlySend);
    dlySend.connect(masterNodes.delay);
    gain.connect(revSend);
    revSend.connect(masterNodes.reverb);
    trackDly.connect(masterNodes.delay);
    trackRev.connect(masterNodes.reverb);

    return { ctx, in: input, filter, gain, dlySend, revSend, trackDly, trackRev };
  }

  const laneBusMap = new Map();

  function ensureLaneBus(laneKey, ctx, loopObj = null) {
    let bus = laneBusMap.get(laneKey);
    if (bus && bus.ctx === ctx) return bus;
    const fx = getLaneFx(laneKey, loopObj);
    const masterNodes = { drive: tekno.drive(), delay: tekno.delay(), reverb: tekno.reverb() };
    bus = createLaneBus(ctx, masterNodes, fx, isLaneAudible(laneKey));
    laneBusMap.set(laneKey, bus);
    return bus;
  }

  function syncLaneBus(laneKey) {
    const bus = laneBusMap.get(laneKey);
    if (!bus) return;
    const fx = getLaneFx(laneKey);
    const audible = isLaneAudible(laneKey);
    const now = bus.ctx.currentTime;
    const targetGain = audible ? fx.vol : 0;
    if (bus.filter.type !== fx.filterType) bus.filter.type = fx.filterType;
    bus.filter.frequency.setTargetAtTime(laneFilterHz(fx.cutoff), now, 0.015);
    bus.filter.Q.setTargetAtTime(laneResToQ(fx.res), now, 0.015);
    bus.gain.gain.setTargetAtTime(targetGain, now, 0.015);
    bus.dlySend.gain.setTargetAtTime((fx.dly / 100) * 0.75, now, 0.015);
    bus.revSend.gain.setTargetAtTime((fx.rev / 100) * 0.75, now, 0.015);
    bus.trackDly.gain.setTargetAtTime(targetGain, now, 0.015);
    bus.trackRev.gain.setTargetAtTime(targetGain, now, 0.015);
  }

  function syncAllLaneBuses() {
    for (const laneKey of laneBusMap.keys()) syncLaneBus(laneKey);
  }

  function laneMasterDest(bus) {
    return { drive: bus.in, delay: bus.trackDly, reverb: bus.trackRev };
  }

  // ---------- Static Shell ----------
  mount.innerHTML = `
    <div class="arr-toolbar">
      <button type="button" class="btn-mini arr-btn-play">▶ PLAY SONG</button>
      <button type="button" class="btn-mini arr-btn-rew" title="Rewind to Bar 1">⏮</button>
      <button type="button" class="seg-btn arr-btn-loop" title="Loop full arrangement">LOOP</button>
      <button type="button" class="btn-mini arr-btn-quicksave" title="Quicksave currently audible drums, synth loops &amp; live synths onto the next free bar(s)">⚡ QUICKSAVE</button>
      <button type="button" class="btn-mini arr-btn-rec" title="Record live master performance to WAV">● REC TRACK</button>
      <button type="button" class="btn-export arr-btn-export" title="Render full arrangement offline to WAV">⬇ EXPORT WAV</button>
      <div class="seg-group arr-len-group" title="Arrangement length in bars">
        ${BAR_OPTIONS.map((b) => `<button type="button" class="seg-btn" data-bars="${b}">${b}</button>`).join('')}
      </div>
      <span class="arr-timecode" id="arrTimecode">BAR 01 · 0:00 / 0:00</span>
      <button type="button" class="btn-mini arr-btn-clear">CLEAR</button>
    </div>
    <div class="arr-palette" id="arrPalette"></div>
    <div class="arr-scroll">
      <div class="arr-grid" id="arrGrid"></div>
    </div>
  `;

  const playSongBtn = mount.querySelector('.arr-btn-play');
  const rewBtn = mount.querySelector('.arr-btn-rew');
  const loopBtn = mount.querySelector('.arr-btn-loop');
  const quickSaveBtn = mount.querySelector('.arr-btn-quicksave');
  const recBtn = mount.querySelector('.arr-btn-rec');
  const exportBtn = mount.querySelector('.arr-btn-export');
  const lenGroup = mount.querySelector('.arr-len-group');
  const timecodeEl = mount.querySelector('#arrTimecode');
  const clearBtn = mount.querySelector('.arr-btn-clear');
  const paletteEl = mount.querySelector('#arrPalette');
  const scrollEl = mount.querySelector('.arr-scroll');
  const gridEl = mount.querySelector('#arrGrid');

  let isArrPlaying = false;
  let isArrRecording = false;
  let arrStep = 0;
  let arrEndStep = 0;
  let arrNextTime = 0;
  let arrTimer = null;
  let recTailTimer = null;
  let recElapsedTimer = null;
  let recStartMs = 0;
  let paintMode = null; // null | { kind: 'drum'|'live'|'loop', id?, val }

  function updateSummaryAndTimecode(curBar = Math.floor(arrStep / 16)) {
    const bpm = tekno.getBpm();
    const totalSec = arr.bars * barDurationSec(bpm);
    const curSec = Math.min(totalSec, curBar * barDurationSec(bpm));
    if (summaryEl) {
      summaryEl.textContent = `${arr.bars} bars · ${formatTime(totalSec)} @ ${bpm} BPM`;
    }
    timecodeEl.textContent = `BAR ${String(curBar + 1).padStart(2, '0')} · ${formatTime(curSec)} / ${formatTime(totalSec)}`;
  }

  function syncToolbarUI() {
    playSongBtn.textContent = isArrPlaying && !isArrRecording ? '■ STOP' : '▶ PLAY SONG';
    playSongBtn.classList.toggle('playing', isArrPlaying && !isArrRecording);
    loopBtn.classList.toggle('active', arr.loopSong);
    recBtn.textContent = isArrRecording ? '■ STOP REC' : '● REC TRACK';
    recBtn.classList.toggle('recording', isArrRecording);
    lenGroup.querySelectorAll('[data-bars]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.bars) === arr.bars);
    });
    if (badgeEl) {
      if (isArrRecording) {
        badgeEl.hidden = false;
        badgeEl.classList.add('recording');
        const elapsed = Math.floor((Date.now() - recStartMs) / 1000);
        badgeEl.textContent = `● REC ${formatTime(elapsed)}`;
      } else if (isArrPlaying) {
        badgeEl.hidden = false;
        badgeEl.classList.remove('recording');
        badgeEl.textContent = 'PLAYING';
      } else {
        badgeEl.hidden = true;
        badgeEl.classList.remove('recording');
      }
    }
  }

  function deleteDrumClip(clipId) {
    const idx = arr.drumClips.findIndex((c) => c.id === clipId);
    if (idx < 0) return;
    arr.drumClips.splice(idx, 1);
    for (let b = 0; b < arr.bars; b++) {
      if (arr.drums[b] === clipId) arr.drums[b] = null;
    }
    if (arr.selectedDrumPat === clipId) arr.selectedDrumPat = 0;
    saveState();
    renderPalette();
    refreshDrumRowVisuals();
  }

  function renderPalette() {
    const bank = tekno.getBank();
    paletteEl.innerHTML = '<span class="arr-pal-label">DRUM CLIP:</span>';
    bank.forEach((pat, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `arr-pat-chip pat-c${idx % 7}` + (arr.selectedDrumPat === idx ? ' active' : '');
      btn.textContent = pat.name;
      btn.title = `Select ${pat.name} to paint onto the DRUMS timeline`;
      btn.addEventListener('click', () => {
        arr.selectedDrumPat = idx;
        saveState();
        renderPalette();
      });
      paletteEl.appendChild(btn);
    });

    if (arr.drumClips.length > 0) {
      const sep = document.createElement('span');
      sep.className = 'arr-pal-label arr-pal-sep';
      sep.textContent = 'SAVED:';
      paletteEl.appendChild(sep);

      arr.drumClips.forEach((clip) => {
        const wrap = document.createElement('span');
        wrap.className = 'arr-chip-wrap';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `arr-pat-chip arr-snap-chip pat-c${clip.colorIdx % 7}` + (arr.selectedDrumPat === clip.id ? ' active' : '');
        btn.textContent = clip.name;
        btn.title = `${clip.sourceName || 'Snapshot'} (${clip.stepsLen}st) · Audible: ${clip.trackLabels.join(', ')}`;
        btn.addEventListener('click', () => {
          arr.selectedDrumPat = clip.id;
          saveState();
          renderPalette();
        });

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'arr-chip-del';
        del.textContent = '×';
        del.title = `Delete saved clip "${clip.name}"`;
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          deleteDrumClip(clip.id);
        });

        wrap.appendChild(btn);
        wrap.appendChild(del);
        paletteEl.appendChild(wrap);
      });
    }
  }

  function refreshMuteVisuals() {
    gridEl.querySelectorAll('.arr-track-head[data-lane]').forEach((head) => {
      const key = head.dataset.lane;
      head.classList.toggle('arr-lane-muted', !isLaneAudible(key));
    });
  }

  function makeTrackHeader(laneKey, dotCls, titleText, subText, opts = {}) {
    const fx = getLaneFx(laneKey, opts.loopObj || null);
    const head = document.createElement('div');
    head.className = 'arr-track-head' + (!isLaneAudible(laneKey) ? ' arr-lane-muted' : '');
    head.dataset.lane = laneKey;

    const top = document.createElement('div');
    top.className = 'arr-head-top';

    const titleEl = document.createElement('div');
    titleEl.className = 'arr-track-title' + (opts.onOpenSynth ? ' clickable' : '');
    const dot = document.createElement('span');
    dot.className = `group-dot ${dotCls}`;
    const nameSpan = document.createElement('span');
    nameSpan.textContent = titleText;
    titleEl.appendChild(dot);
    titleEl.appendChild(nameSpan);
    if (subText) {
      const subSpan = document.createElement('span');
      subSpan.className = 'arr-track-sub';
      subSpan.textContent = subText;
      titleEl.appendChild(subSpan);
    }
    if (opts.onOpenSynth) {
      titleEl.title = `Open ${titleText} panel to tweak oscillators, filters & envelopes`;
      titleEl.addEventListener('click', opts.onOpenSynth);
    }

    const btns = document.createElement('div');
    btns.className = 'ms-btns';
    const fltTypeBtn = document.createElement('button');
    fltTypeBtn.type = 'button';
    fltTypeBtn.className = 'tiny-btn arr-flt-btn' + (fx.filterType === 'highpass' ? ' hp-on' : '');
    fltTypeBtn.textContent = fx.filterType === 'highpass' ? 'HP' : 'LP';
    fltTypeBtn.title = 'Toggle lane filter mode (Low-Pass / High-Pass)';

    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'tiny-btn' + (arr.trackMute[laneKey] ? ' mute-on' : '');
    muteBtn.textContent = 'M';
    muteBtn.title = 'Mute Lane';

    const soloBtn = document.createElement('button');
    soloBtn.type = 'button';
    soloBtn.className = 'tiny-btn' + (arr.trackSolo[laneKey] ? ' solo-on' : '');
    soloBtn.textContent = 'S';
    soloBtn.title = 'Solo Lane';

    btns.appendChild(fltTypeBtn);
    btns.appendChild(muteBtn);
    btns.appendChild(soloBtn);
    top.appendChild(titleEl);
    top.appendChild(btns);

    const ctrls = document.createElement('div');
    ctrls.className = 'arr-lane-ctrls';

    function makeSlider(label, min, max, step, val, fmt, defVal, onInput) {
      const wrap = document.createElement('label');
      wrap.className = 'arr-mini-ctrl';
      wrap.title = `${label} (double-click to reset)`;
      const inp = document.createElement('input');
      inp.type = 'range';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(val);
      const cap = document.createElement('span');
      cap.textContent = fmt(val);
      inp.addEventListener('input', () => {
        const next = Number(inp.value);
        cap.textContent = fmt(next);
        onInput(next);
        syncLaneBus(laneKey);
        syncLaneFxToNative(laneKey);
        saveState();
      });
      inp.addEventListener('dblclick', () => {
        inp.value = String(defVal);
        inp.dispatchEvent(new Event('input'));
      });
      wrap.appendChild(inp);
      wrap.appendChild(cap);
      return { wrap, inp, cap };
    }

    const volCtrl = makeSlider('VOL', 0, 150, 1, Math.round(fx.vol * 100), (v) => `V${v}`, 100, (v) => {
      fx.vol = v / 100;
    });
    const fltCtrl = makeSlider('FLT', 0, 100, 1, fx.cutoff, (v) => `F${formatHz(laneFilterHz(v))}`, 100, (v) => {
      fx.cutoff = v;
    });
    const resCtrl = makeSlider('RES', 0, 100, 1, fx.res, (v) => `Q${v}`, 0, (v) => {
      fx.res = v;
    });
    const dlyCtrl = makeSlider('DLY', 0, 100, 1, fx.dly, (v) => `D${v}`, 0, (v) => {
      fx.dly = v;
    });
    const revCtrl = makeSlider('REV', 0, 100, 1, fx.rev, (v) => `R${v}`, 0, (v) => {
      fx.rev = v;
    });

    ctrls.appendChild(volCtrl.wrap);
    ctrls.appendChild(fltCtrl.wrap);
    ctrls.appendChild(resCtrl.wrap);
    ctrls.appendChild(dlyCtrl.wrap);
    ctrls.appendChild(revCtrl.wrap);

    fltTypeBtn.addEventListener('click', () => {
      if (fx.filterType === 'lowpass') {
        fx.filterType = 'highpass';
        if (fx.cutoff >= 95) fx.cutoff = 0;
      } else {
        fx.filterType = 'lowpass';
        if (fx.cutoff <= 5) fx.cutoff = 100;
      }
      fltTypeBtn.textContent = fx.filterType === 'highpass' ? 'HP' : 'LP';
      fltTypeBtn.classList.toggle('hp-on', fx.filterType === 'highpass');
      fltCtrl.inp.value = String(fx.cutoff);
      fltCtrl.cap.textContent = `F${formatHz(laneFilterHz(fx.cutoff))}`;
      syncLaneBus(laneKey);
      syncLaneFxToNative(laneKey);
      saveState();
    });

    muteBtn.addEventListener('click', () => {
      arr.trackMute[laneKey] = !arr.trackMute[laneKey];
      muteBtn.classList.toggle('mute-on', Boolean(arr.trackMute[laneKey]));
      syncAllLaneBuses();
      syncLaneFxToNative(laneKey);
      refreshMuteVisuals();
      saveState();
    });

    soloBtn.addEventListener('click', () => {
      arr.trackSolo[laneKey] = !arr.trackSolo[laneKey];
      soloBtn.classList.toggle('solo-on', Boolean(arr.trackSolo[laneKey]));
      syncAllLaneBuses();
      syncLaneFxToNative(laneKey);
      refreshMuteVisuals();
      saveState();
    });

    head.appendChild(top);
    head.appendChild(ctrls);
    return head;
  }

  function applyDrumCell(cell, bar, bank) {
    const val = arr.drums[bar];
    const prev = bar > 0 ? arr.drums[bar - 1] : null;
    const next = bar < arr.bars - 1 ? arr.drums[bar + 1] : null;
    cell.className =
      'arr-cell' +
      (bar % 4 === 0 ? ' phrase-start' : '') +
      (Math.floor(bar / 4) % 2 === 1 ? ' phrase-alt' : '');
    cell.textContent = '';
    cell.title = '';
    if (val !== null && val !== undefined) {
      if (typeof val === 'string') {
        const clip = findDrumClip(val);
        if (!clip) return;
        cell.classList.add('has-clip', `pat-c${clip.colorIdx % 7}`);
        cell.title = `${clip.name} (${clip.trackLabels.join(', ')})`;
        if (prev !== val) {
          cell.classList.add('clip-start');
          cell.textContent = shortPatName(clip.name, clip.colorIdx);
        } else {
          cell.classList.add('clip-cont');
        }
      } else {
        cell.classList.add('has-clip', `pat-c${val % 7}`);
        if (prev !== val) {
          cell.classList.add('clip-start');
          cell.textContent = shortPatName(bank[val] && bank[val].name, val);
        } else {
          cell.classList.add('clip-cont');
        }
      }
      if (next !== val) cell.classList.add('clip-end');
    }
  }

  function applyBinaryCell(cell, bar, lane, clipCls, labelText) {
    const val = lane[bar];
    const prev = bar > 0 ? lane[bar - 1] : 0;
    const next = bar < arr.bars - 1 ? lane[bar + 1] : 0;
    cell.className =
      'arr-cell' +
      (bar % 4 === 0 ? ' phrase-start' : '') +
      (Math.floor(bar / 4) % 2 === 1 ? ' phrase-alt' : '');
    cell.textContent = '';
    if (val) {
      cell.classList.add('has-clip', clipCls);
      if (!prev) {
        cell.classList.add('clip-start');
        cell.textContent = labelText;
      } else {
        cell.classList.add('clip-cont');
      }
      if (!next) cell.classList.add('clip-end');
    }
  }

  function refreshDrumRowVisuals() {
    const bank = tekno.getBank();
    gridEl.querySelectorAll('.arr-cell[data-lane="drums"]').forEach((cell) => {
      applyDrumCell(cell, Number(cell.dataset.bar), bank);
    });
  }

  function refreshLiveRowVisuals(spec) {
    const lane = ensureLiveLane(spec.id);
    const label = spec.id === 'simple' ? 'SIMPLE' : 'SURGE';
    gridEl.querySelectorAll(`.arr-cell[data-lane="${spec.laneKey}"]`).forEach((cell) => {
      applyBinaryCell(cell, Number(cell.dataset.bar), lane, spec.clipCls, label);
    });
  }

  function refreshLoopRowVisuals(loop) {
    const lane = ensureLoopLane(loop.id);
    const clipCls = loop.source === 'surge' ? 'loop-c-surge' : loop.source === 'vocal' ? 'loop-c-vocal' : 'loop-c-simple';
    const label = loop.name.slice(0, 8);
    gridEl.querySelectorAll(`.arr-cell[data-lane="${loop.id}"]`).forEach((cell) => {
      applyBinaryCell(cell, Number(cell.dataset.bar), lane, clipCls, label);
    });
  }

  function highlightBarPlayhead(barIdx) {
    gridEl.querySelectorAll('.arr-playhead').forEach((el) => el.classList.remove('arr-playhead'));
    if (barIdx === null || barIdx < 0 || barIdx >= arr.bars) return;
    gridEl.querySelectorAll(`[data-bar="${barIdx}"]`).forEach((el) => el.classList.add('arr-playhead'));
  }

  function openSynthRack(spec) {
    const body = document.getElementById(spec.bodyId);
    const toggle = document.getElementById(spec.toggleId);
    const rack = document.getElementById(spec.rackId);
    if (body && body.hidden && toggle) toggle.click();
    if (rack && rack.scrollIntoView) rack.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function renderGrid() {
    const bank = tekno.getBank();
    const loops = getLoops();
    gridEl.style.setProperty('--arr-bars', String(arr.bars));
    gridEl.innerHTML = '';

    // Bar Ruler Row
    const corner = document.createElement('div');
    corner.className = 'arr-track-head arr-corner';
    corner.textContent = 'TRACK / MIX & BAR';
    gridEl.appendChild(corner);

    for (let b = 0; b < arr.bars; b++) {
      const r = document.createElement('button');
      r.type = 'button';
      r.className = 'arr-bar-num' + (b % 4 === 0 ? ' phrase-start' : '');
      r.dataset.bar = String(b);
      r.textContent = String(b + 1);
      r.title = `Jump playhead to bar ${b + 1}`;
      r.addEventListener('click', () => {
        arrStep = b * 16;
        updateSummaryAndTimecode(b);
        highlightBarPlayhead(b);
      });
      gridEl.appendChild(r);
    }

    // DRUMS Track Row
    gridEl.appendChild(makeTrackHeader('drums', 'arr-dot-drums', 'DRUMS', 'Bank/Snap'));
    for (let b = 0; b < arr.bars; b++) {
      const cell = document.createElement('div');
      cell.dataset.lane = 'drums';
      cell.dataset.bar = String(b);
      applyDrumCell(cell, b, bank);

      cell.addEventListener('mousedown', (e) => {
        e.preventDefault();
        if (e.button === 2 || e.shiftKey) {
          paintMode = { kind: 'drum', val: null };
        } else {
          const cur = arr.drums[b];
          paintMode = { kind: 'drum', val: cur === arr.selectedDrumPat ? null : arr.selectedDrumPat };
        }
        arr.drums[b] = paintMode.val;
        refreshDrumRowVisuals();
        saveState();
      });

      cell.addEventListener('mouseenter', () => {
        if (!paintMode || paintMode.kind !== 'drum') return;
        arr.drums[b] = paintMode.val;
        refreshDrumRowVisuals();
      });

      cell.addEventListener('contextmenu', (e) => e.preventDefault());
      gridEl.appendChild(cell);
    }

    // Live Synth Sequence Rows (Simple Synth & Surge XT)
    LIVE_SYNTHS.forEach((spec) => {
      const lane = ensureLiveLane(spec.id);
      const label = spec.id === 'simple' ? 'SIMPLE' : 'SURGE';
      gridEl.appendChild(
        makeTrackHeader(spec.laneKey, spec.dotCls, spec.label, spec.sub, {
          onOpenSynth: () => openSynthRack(spec),
        }),
      );

      for (let b = 0; b < arr.bars; b++) {
        const cell = document.createElement('div');
        cell.dataset.lane = spec.laneKey;
        cell.dataset.bar = String(b);
        applyBinaryCell(cell, b, lane, spec.clipCls, label);

        cell.addEventListener('mousedown', (e) => {
          e.preventDefault();
          if (e.button === 2 || e.shiftKey) {
            paintMode = { kind: 'live', id: spec.id, val: 0 };
          } else {
            paintMode = { kind: 'live', id: spec.id, val: lane[b] ? 0 : 1 };
          }
          lane[b] = paintMode.val;
          refreshLiveRowVisuals(spec);
          saveState();
        });

        cell.addEventListener('mouseenter', () => {
          if (!paintMode || paintMode.kind !== 'live' || paintMode.id !== spec.id) return;
          lane[b] = paintMode.val;
          refreshLiveRowVisuals(spec);
        });

        cell.addEventListener('contextmenu', (e) => e.preventDefault());
        gridEl.appendChild(cell);
      }
    });

    // Frozen Synth Loop Rows
    loops.forEach((loop) => {
      const lane = ensureLoopLane(loop.id);
      const dotCls = loop.source === 'surge' ? 'arr-dot-surge' : loop.source === 'vocal' ? 'arr-dot-vocal' : 'arr-dot-simple';
      const clipCls = loop.source === 'surge' ? 'loop-c-surge' : loop.source === 'vocal' ? 'loop-c-vocal' : 'loop-c-simple';
      gridEl.appendChild(
        makeTrackHeader(loop.id, dotCls, loop.name, `${loop.steps}st`, { loopObj: loop }),
      );

      for (let b = 0; b < arr.bars; b++) {
        const cell = document.createElement('div');
        cell.dataset.lane = loop.id;
        cell.dataset.bar = String(b);
        applyBinaryCell(cell, b, lane, clipCls, loop.name.slice(0, 8));

        cell.addEventListener('mousedown', (e) => {
          e.preventDefault();
          if (e.button === 2 || e.shiftKey) {
            paintMode = { kind: 'loop', id: loop.id, val: 0 };
          } else {
            paintMode = { kind: 'loop', id: loop.id, val: lane[b] ? 0 : 1 };
          }
          lane[b] = paintMode.val;
          refreshLoopRowVisuals(loop);
          saveState();
        });

        cell.addEventListener('mouseenter', () => {
          if (!paintMode || paintMode.kind !== 'loop' || paintMode.id !== loop.id) return;
          lane[b] = paintMode.val;
          refreshLoopRowVisuals(loop);
        });

        cell.addEventListener('contextmenu', (e) => e.preventDefault());
        gridEl.appendChild(cell);
      }
    });

    if (loops.length === 0) {
      const hintHead = document.createElement('div');
      hintHead.className = 'arr-track-head arr-hint-head';
      hintHead.innerHTML = '<span class="arr-track-sub">No frozen loops yet</span>';
      gridEl.appendChild(hintHead);

      const hintBar = document.createElement('div');
      hintBar.className = 'arr-hint-span';
      hintBar.textContent = 'Live SIMPLE SYNTH & SURGE XT lanes are ready above — or SAVE LOOP to freeze audio onto its own lane.';
      gridEl.appendChild(hintBar);
    }
  }

  document.addEventListener('mouseup', () => {
    if (paintMode) {
      paintMode = null;
      saveState();
    }
  });

  function consecutiveDrumRun(bar, patRef) {
    let run = 0;
    for (let i = bar - 1; i >= 0 && arr.drums[i] === patRef; i--) run += 1;
    return run;
  }

  function consecutiveLoopRun(lane, bar) {
    let run = 0;
    for (let i = bar - 1; i >= 0 && lane[i]; i--) run += 1;
    return run;
  }

  function scheduleArrStep(stepIdx, time) {
    const ctx = tekno.ctx();
    if (!ctx) return;
    const bar = Math.floor(stepIdx / 16);
    const stepInBar = stepIdx % 16;
    const bpm = tekno.getBpm();
    const dur = tekno.stepDuration(stepIdx);
    const synthSeq = getSynthSeq();
    const delayMs = Math.max(0, (time - ctx.currentTime) * 1000);

    // Drums (re-triggered per step so mute/solo applies immediately)
    const clipRef = arr.drums[bar];
    if (isLaneAudible('drums') && clipRef !== null && clipRef !== undefined) {
      const drumsBus = ensureLaneBus('drums', ctx);
      const drumsDest = laneMasterDest(drumsBus);
      if (typeof clipRef === 'string') {
        const snap = findDrumClip(clipRef);
        if (snap && tekno.triggerDrumGridStep) {
          const patStep = snap.stepsLen === 32 ? (consecutiveDrumRun(bar, clipRef) % 2) * 16 + stepInBar : stepInBar;
          tekno.triggerDrumGridStep(snap.grid, patStep, time, ctx, drumsDest, { ignoreMute: true, flash: true });
        }
      } else {
        const patStep = tekno.getStepsLen() === 32 ? (consecutiveDrumRun(bar, clipRef) % 2) * 16 + stepInBar : stepInBar;
        tekno.triggerDrumPatternStep(clipRef, patStep, time, ctx, drumsDest, { flash: true });
      }
    }

    // Live Synth Lanes
    LIVE_SYNTHS.forEach(({ id, laneKey }) => {
      const lane = ensureLiveLane(id);
      const hasClip = Boolean(lane[bar]);
      const audible = isLaneAudible(laneKey);
      if (!hasClip || !audible) {
        if (stepInBar === 0 && synthSeq) {
          synthSeq.stopAll(id);
          setTimeout(() => {
            if (isArrPlaying) synthSeq.setPlayhead(id, null);
          }, delayMs);
        }
        return;
      }
      if (synthSeq && synthSeq.hasNotes(id)) {
        const seqStep = consecutiveLoopRun(lane, bar) * 16 + stepInBar;
        if (id === 'simple') {
          const simpleBus = ensureLaneBus(laneKey, ctx);
          synthSeq.triggerStep(id, seqStep, time, dur, laneMasterDest(simpleBus));
        } else {
          synthSeq.triggerStep(id, seqStep, time, dur);
        }
        setTimeout(() => {
          if (isArrPlaying) synthSeq.setPlayhead(id, seqStep);
        }, delayMs);
      }
    });

    // Frozen Synth Loops (always trigger into lane bus so unmute/solo works mid-bar)
    getLoops().forEach((loop) => {
      const lane = ensureLoopLane(loop.id);
      const hasClip = Boolean(lane[bar]);
      if (!hasClip) {
        if (stepInBar === 0 && synthLoops) synthLoops.stopLoop(loop.id, time);
        return;
      }
      const bus = ensureLaneBus(loop.id, ctx, loop);
      if (loop.steps === 8) {
        if (stepInBar === 0 || stepInBar === 8) synthLoops.triggerLoopAt(loop, time, bpm, bus.in);
      } else if (loop.steps === 16) {
        if (stepInBar === 0) synthLoops.triggerLoopAt(loop, time, bpm, bus.in);
      } else if (loop.steps === 32) {
        if (stepInBar === 0 && consecutiveLoopRun(lane, bar) % 2 === 0) {
          synthLoops.triggerLoopAt(loop, time, bpm, bus.in);
        }
      }
    });

    if (stepInBar === 0) {
      setTimeout(() => {
        if (!isArrPlaying) return;
        highlightBarPlayhead(bar);
        updateSummaryAndTimecode(bar);
      }, delayMs);
    }
  }

  function finishLiveRecording() {
    clearInterval(recElapsedTimer);
    recElapsedTimer = null;
    clearTimeout(recTailTimer);
    recTailTimer = null;
    const result = tekno.stopLiveRecording();
    isArrRecording = false;
    if (result && result.blob) {
      const bpm = tekno.getBpm();
      downloadBlob(result.blob, `TEkno_Track_Live_${bpm}BPM.wav`);
      tekno.setStatus(`Recorded full live track (${formatTime(result.durationSec)} @ ${bpm} BPM)`);
    }
  }

  let lastNativeArrBar = -1;

  function downloadRecordedBlobUrl(blobUrl, durationSec) {
    if (!blobUrl) return;
    const bpm = tekno.getBpm();
    engine.fetchWavBlob(blobUrl).then((blob) => {
      downloadBlob(blob, `TEkno_Track_Live_${bpm}BPM.wav`);
      tekno.setStatus(`Recorded full live track (${formatTime(durationSec || 0)} @ ${bpm} BPM)`);
    }).catch((err) => {
      tekno.setStatus('Live recording download error: ' + err.message);
    });
  }

  function stopArrangement() {
    clearInterval(arrTimer);
    arrTimer = null;
    clearTimeout(recTailTimer);
    recTailTimer = null;
    clearInterval(recElapsedTimer);
    recElapsedTimer = null;
    const wasPlaying = isArrPlaying;
    const wasRecording = isArrRecording;
    isArrPlaying = false;
    isArrRecording = false;
    lastNativeArrBar = -1;
    if (isNative) {
      if (wasPlaying || wasRecording) {
        engine.invoke('arrangement.stop', {}).then((res) => {
          if (wasRecording && res && res.blobUrl) {
            downloadRecordedBlobUrl(res.blobUrl, res.durationSec);
          }
        }).catch(() => {});
      }
      const synthSeq = getSynthSeq();
      if (synthSeq) {
        LIVE_SYNTHS.forEach(({ id }) => synthSeq.setPlayhead(id, null));
      }
      if (wasPlaying) highlightBarPlayhead(null);
      syncToolbarUI();
      return;
    }
    if (synthLoops) synthLoops.stopAll();
    const synthSeq = getSynthSeq();
    if (synthSeq) {
      synthSeq.stopAll();
      LIVE_SYNTHS.forEach(({ id }) => synthSeq.setPlayhead(id, null));
    }
    const surgeSeq = getSurgeSeq();
    if (surgeSeq && surgeSeq.setOutputTarget) surgeSeq.setOutputTarget(null);
    if (wasRecording) finishLiveRecording();
    if (wasPlaying) highlightBarPlayhead(null);
    syncToolbarUI();
  }

  function arrSchedulerLoop() {
    const ctx = tekno.ctx();
    if (!ctx) return;
    while (arrNextTime < ctx.currentTime + 0.11) {
      if (arrStep >= arrEndStep) {
        if (isArrRecording) {
          clearInterval(arrTimer);
          arrTimer = null;
          if (!recTailTimer) {
            tekno.setStatus('Capturing FX tail before saving WAV...');
            recTailTimer = setTimeout(() => stopArrangement(), 1500);
          }
          return;
        }
        if (arr.loopSong) {
          arrStep = 0;
        } else {
          stopArrangement();
          return;
        }
      }
      scheduleArrStep(arrStep, arrNextTime);
      arrNextTime += tekno.stepDuration(arrStep);
      arrStep += 1;
    }
  }

  async function startArrangement({ record = false, fromBar = null } = {}) {
    await tekno.ensureAudio();
    tekno.stopPlay();
    if (isArrPlaying) stopArrangement();

    const lastBar = getLastOccupiedBar();
    if (record && lastBar === 0) {
      tekno.setStatus('Place at least one drum or synth clip in Arrangement View before recording');
      return;
    }

    const synthSeq = getSynthSeq();
    const surgeSeq = getSurgeSeq();
    const surgeHasClips = ensureLiveLane('surge').some(Boolean);
    if (surgeHasClips && synthSeq && synthSeq.hasNotes('surge') && surgeSeq && !surgeSeq.isReady()) {
      tekno.setStatus('Loading Surge XT engine for arrangement playback...');
      await surgeSeq.ensureBoot();
    }

    if (isNative) {
      syncArrangementToNative();
      const startBar = record ? 0 : (fromBar !== null ? fromBar : (arrStep >= arr.bars * 16 ? 0 : Math.floor(arrStep / 16)));
      arrStep = startBar * 16;
      arrEndStep = (record ? lastBar : arr.bars) * 16;
      lastNativeArrBar = -1;
      try {
        await engine.invoke('arrangement.play', { fromBar: startBar, record: Boolean(record) });
      } catch (err) {
        tekno.setStatus('Arrangement play error: ' + err.message);
        return;
      }
      isArrPlaying = true;
      if (record) {
        isArrRecording = true;
        recStartMs = Date.now();
        recElapsedTimer = setInterval(() => syncToolbarUI(), 500);
        tekno.setStatus(`Recording full live track (${lastBar} bars @ ${tekno.getBpm()} BPM)...`);
      }
      syncToolbarUI();
      return;
    }

    const ctx = tekno.ctx();
    if (surgeHasClips && synthSeq && synthSeq.hasNotes('surge') && surgeSeq) {
      const surgeBus = ensureLaneBus('live:surge', ctx);
      if (surgeSeq.setOutputTarget) surgeSeq.setOutputTarget(laneMasterDest(surgeBus));
    } else if (surgeSeq && surgeSeq.setOutputTarget) {
      surgeSeq.setOutputTarget(null);
    }

    ensureLaneBus('drums', ctx);
    ensureLaneBus('live:simple', ctx);
    getLoops().forEach((loop) => ensureLaneBus(loop.id, ctx, loop));
    syncAllLaneBuses();

    if (record) {
      await tekno.startLiveRecording();
      isArrRecording = true;
      recStartMs = Date.now();
      arrStep = 0;
      arrEndStep = lastBar * 16;
      recElapsedTimer = setInterval(() => syncToolbarUI(), 500);
      tekno.setStatus(`Recording full live track (${lastBar} bars @ ${tekno.getBpm()} BPM)...`);
    } else {
      arrEndStep = arr.bars * 16;
      if (fromBar !== null) arrStep = fromBar * 16;
      else if (arrStep >= arrEndStep) arrStep = 0;
    }

    isArrPlaying = true;
    arrNextTime = ctx.currentTime + 0.04;
    arrTimer = setInterval(arrSchedulerLoop, 22);
    syncToolbarUI();
  }

  async function exportArrangementWav() {
    const endBar = getLastOccupiedBar();
    if (endBar === 0) {
      tekno.setStatus('Place at least one drum or synth clip in Arrangement View before exporting');
      return;
    }

    exportBtn.disabled = true;
    const bpm = tekno.getBpm();
    tekno.setStatus(`Rendering ${endBar}-bar arrangement WAV (${bpm} BPM)...`);
    try {
      await tekno.ensureAudio();
      if (isNative) {
        syncArrangementToNative();
        const res = await engine.invoke('export.arrangementWav', { endBar });
        const blob = await engine.fetchWavBlob(res.blobUrl);
        downloadBlob(blob, `TEkno_Arrangement_${endBar}bars_${bpm}BPM.wav`);
        const dur = Number.isFinite(res.durationSec) ? res.durationSec : endBar * barDurationSec(bpm);
        tekno.setStatus(`Exported ${endBar}-bar arrangement WAV (${formatTime(dur)} @ ${bpm} BPM)`);
        return;
      }
      const synthSeq = getSynthSeq();
      const surgeSeq = getSurgeSeq();
      const sr = 48000;
      const totalSteps = endBar * 16;
      let trackDur = 0;
      for (let s = 0; s < totalSteps; s++) trackDur += tekno.stepDuration(s);
      const tailSec = 2.0;

      // Pre-render live Surge XT loop offline if used and audible
      let surgeRenderedBuf = null;
      const surgeLane = ensureLiveLane('surge');
      const surgeSeqState = synthSeq ? synthSeq.getSeq('surge') : null;
      const surgeActive =
        isLaneAudible('live:surge') &&
        surgeLane.slice(0, endBar).some(Boolean) &&
        synthSeq &&
        synthSeq.hasNotes('surge') &&
        surgeSeqState &&
        surgeSeq;
      if (surgeActive) {
        tekno.setStatus('Rendering live Surge XT sequence for WAV export...');
        const res = await surgeSeq.renderLoopOffline(surgeSeqState);
        surgeRenderedBuf = res && res.buffer ? res.buffer : null;
      }

      const off = new OfflineAudioContext(2, Math.ceil((trackDur + tailSec) * sr), sr);
      const nodes = tekno.buildOfflineMasterBus(off);

      const drumsBus = createLaneBus(off, nodes, getLaneFx('drums'), isLaneAudible('drums'));
      const drumsDest = laneMasterDest(drumsBus);

      const simpleBus = createLaneBus(off, nodes, getLaneFx('live:simple'), isLaneAudible('live:simple'));
      const simpleLane = ensureLiveLane('simple');
      const simpleSeqState = synthSeq ? synthSeq.getSeq('simple') : null;
      const simpleHasNotes = Boolean(synthSeq && synthSeq.hasNotes('simple') && simpleSeqState && tekno.synth && tekno.synth.triggerOfflineVoice);
      const simpleVoices = new Set();
      const simpleLastFreq = { val: null };

      const surgeBus = createLaneBus(off, nodes, getLaneFx('live:surge'), isLaneAudible('live:surge'));
      const surgeMix = surgeSeq && surgeSeq.getMix ? surgeSeq.getMix() : { dly: 0, rev: 0 };
      let surgeOffBuf = null;
      if (surgeRenderedBuf) {
        surgeOffBuf = off.createBuffer(2, surgeRenderedBuf.length, surgeRenderedBuf.sampleRate);
        surgeOffBuf.getChannelData(0).set(surgeRenderedBuf.getChannelData(0));
        surgeOffBuf.getChannelData(1).set(surgeRenderedBuf.getChannelData(1));
      }

      const loops = getLoops();
      const loopBuses = {};
      loops.forEach((loop) => {
        loopBuses[loop.id] = createLaneBus(off, nodes, getLaneFx(loop.id, loop), isLaneAudible(loop.id));
      });

      let t = 0;
      for (let s = 0; s < totalSteps; s++) {
        const bar = Math.floor(s / 16);
        const stepInBar = s % 16;
        const dur = tekno.stepDuration(s);

        // Drums
        const clipRef = arr.drums[bar];
        if (isLaneAudible('drums') && clipRef !== null && clipRef !== undefined) {
          if (typeof clipRef === 'string') {
            const snap = findDrumClip(clipRef);
            if (snap && tekno.triggerDrumGridStep) {
              const patStep = snap.stepsLen === 32 ? (consecutiveDrumRun(bar, clipRef) % 2) * 16 + stepInBar : stepInBar;
              tekno.triggerDrumGridStep(snap.grid, patStep, t, off, drumsDest, { ignoreMute: true, flash: false });
            }
          } else {
            const patStep = tekno.getStepsLen() === 32 ? (consecutiveDrumRun(bar, clipRef) % 2) * 16 + stepInBar : stepInBar;
            tekno.triggerDrumPatternStep(clipRef, patStep, t, off, drumsDest, { flash: false });
          }
        }

        // Live Simple Synth
        if (simpleHasNotes && isLaneAudible('live:simple') && simpleLane[bar]) {
          const seqStep = (consecutiveLoopRun(simpleLane, bar) * 16 + stepInBar) % simpleSeqState.length;
          const gateSec = dur * (simpleSeqState.gate / 100);
          for (let semi = 0; semi <= 12; semi++) {
            const v = simpleSeqState.grid[semi] ? simpleSeqState.grid[semi][seqStep] : 0;
            if (v > 0) {
              tekno.synth.triggerOfflineVoice(semi, t, v === 2 ? 1.15 : 0.85, off, {
                dest: simpleBus.in,
                delay: simpleBus.trackDly,
                reverb: simpleBus.trackRev,
                gateSec,
                activeVoices: simpleVoices,
                lastFreqRef: simpleLastFreq,
              });
            }
          }
        }

        // Live Surge XT (scheduled from pre-rendered loop buffer)
        if (surgeOffBuf && surgeSeqState && isLaneAudible('live:surge') && surgeLane[bar]) {
          const runBars = consecutiveLoopRun(surgeLane, bar);
          const triggerAt =
            (surgeSeqState.length === 8 && (stepInBar === 0 || stepInBar === 8)) ||
            (surgeSeqState.length === 16 && stepInBar === 0) ||
            (surgeSeqState.length === 32 && stepInBar === 0 && runBars % 2 === 0);
          if (triggerAt) {
            const src = off.createBufferSource();
            src.buffer = surgeOffBuf;
            src.connect(surgeBus.in);
            if (surgeMix.dly > 0) {
              const dg = off.createGain();
              dg.gain.value = surgeMix.dly / 100;
              src.connect(dg);
              dg.connect(surgeBus.trackDly);
            }
            if (surgeMix.rev > 0) {
              const rg = off.createGain();
              rg.gain.value = surgeMix.rev / 100;
              src.connect(rg);
              rg.connect(surgeBus.trackRev);
            }
            let clipDur = 0;
            const maxSteps =
              surgeSeqState.length === 32
                ? (bar + 1 < endBar && surgeLane[bar + 1] ? Math.min(32, totalSteps - s) : Math.min(16, totalSteps - s))
                : Math.min(surgeSeqState.length, totalSteps - s);
            for (let k = 0; k < maxSteps; k++) clipDur += tekno.stepDuration(s + k);
            src.start(t);
            src.stop(t + clipDur);
          }
        }

        // Frozen Synth Loops
        loops.forEach((loop) => {
          const lane = ensureLoopLane(loop.id);
          if (!isLaneAudible(loop.id) || !lane[bar]) return;
          const bus = loopBuses[loop.id];

          if (loop.steps === 8 && (stepInBar === 0 || stepInBar === 8)) {
            let clipDur = 0;
            for (let k = 0; k < 8 && s + k < totalSteps; k++) clipDur += tekno.stepDuration(s + k);
            synthLoops.scheduleLoopClipOffline(loop, off, nodes, t, bpm, clipDur, bus.in);
          } else if (loop.steps === 16 && stepInBar === 0) {
            let clipDur = 0;
            for (let k = 0; k < 16 && s + k < totalSteps; k++) clipDur += tekno.stepDuration(s + k);
            synthLoops.scheduleLoopClipOffline(loop, off, nodes, t, bpm, clipDur, bus.in);
          } else if (loop.steps === 32 && stepInBar === 0 && consecutiveLoopRun(lane, bar) % 2 === 0) {
            let clipDur = 0;
            const span = Math.min(32, totalSteps - s);
            const activeSpan = bar + 1 < endBar && lane[bar + 1] ? span : Math.min(16, totalSteps - s);
            for (let k = 0; k < activeSpan; k++) clipDur += tekno.stepDuration(s + k);
            synthLoops.scheduleLoopClipOffline(loop, off, nodes, t, bpm, clipDur, bus.in);
          }
        });

        t += dur;
      }

      const rendered = await off.startRendering();
      const blob = tekno.audioBufferToWavBlob(rendered);
      downloadBlob(blob, `TEkno_Arrangement_${endBar}bars_${bpm}BPM.wav`);
      tekno.setStatus(`Exported ${endBar}-bar arrangement WAV (${formatTime(trackDur)} @ ${bpm} BPM)`);
    } catch (err) {
      tekno.setStatus('Arrangement WAV export error: ' + err.message);
    } finally {
      exportBtn.disabled = false;
    }
  }

  // ---------- Quicksave Audible Snapshot into Arrangement ----------
  function ensureCapacity(neededBars) {
    if (neededBars <= arr.bars) return true;
    const nextBars = BAR_OPTIONS.find((b) => b >= neededBars);
    if (!nextBars) return false;
    arr.bars = nextBars;
    arr.drums = resizeArray(arr.drums, nextBars, null);
    LIVE_SYNTHS.forEach(({ id }) => {
      arr.liveSynths[id] = resizeArray(arr.liveSynths[id], nextBars, 0);
    });
    for (const id of Object.keys(arr.loops)) {
      arr.loops[id] = resizeArray(arr.loops[id], nextBars, 0);
    }
    arrEndStep = nextBars * 16;
    return true;
  }

  function quicksaveCurrent() {
    const bank = tekno.getBank();
    const activeIdx = tekno.getActiveBank ? tekno.getActiveBank() : 0;
    const activePat = bank[activeIdx];
    const drumStepsLen = tekno.getStepsLen();
    const kit = tekno.getKit ? tekno.getKit() : [];

    // 1. Audible drum tracks only
    const filteredGrid = {};
    const trackLabels = [];
    let totalPatternTracks = 0;
    if (activePat && activePat.grid) {
      kit.forEach((item) => {
        const row = activePat.grid[item.id];
        if (!Array.isArray(row)) return;
        const slice = resizeArray(row, drumStepsLen, 0);
        if (!slice.some((v) => v > 0)) return;
        totalPatternTracks += 1;
        if (!tekno.isTrackAudible || tekno.isTrackAudible(item.id)) {
          filteredGrid[item.id] = resizeArray(slice, 32, 0);
          trackLabels.push(item.label || item.id);
        }
      });
    }
    const hasDrums = trackLabels.length > 0;

    // 2. Audible frozen synth loops
    const audibleLoops = getLoops().filter((l) => !l.mute);

    // 3. Audible live synth sequences
    const synthSeq = getSynthSeq();
    const simpleAudible = Boolean(synthSeq && synthSeq.isAudible('simple'));
    const surgeAudible = Boolean(synthSeq && synthSeq.isAudible('surge'));
    const simpleSeq = simpleAudible ? synthSeq.getSeq('simple') : null;
    const surgeSeq = surgeAudible ? synthSeq.getSeq('surge') : null;

    if (!hasDrums && audibleLoops.length === 0 && !simpleAudible && !surgeAudible) {
      tekno.setStatus('Nothing audible to quicksave — unmute a drum track, synth loop, or melody sequence');
      return null;
    }

    // Deduplicate or create reusable drum snapshot clip
    let savedClip = null;
    if (hasDrums) {
      const sig = JSON.stringify(filteredGrid);
      savedClip = arr.drumClips.find(
        (c) => c.stepsLen === drumStepsLen && JSON.stringify(c.grid) === sig,
      );
      if (!savedClip) {
        const sourceName = activePat ? activePat.name : `P${activeIdx + 1}`;
        const shortSrc = shortPatName(sourceName, activeIdx);
        const isFull = totalPatternTracks > 0 && trackLabels.length === totalPatternTracks;
        const existingCount = arr.drumClips.filter((c) => c.sourceName === sourceName).length;
        const name = isFull ? `${shortSrc} · Full` : `${shortSrc} #${existingCount + 1} (${trackLabels.length}tr)`;
        savedClip = {
          id: 'snap_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          name: name.slice(0, 24),
          sourceName,
          stepsLen: drumStepsLen,
          colorIdx: (activeIdx + arr.drumClips.length) % 7,
          trackCount: trackLabels.length,
          trackLabels,
          grid: filteredGrid,
        };
        arr.drumClips.push(savedClip);
      }
      arr.selectedDrumPat = savedClip.id;
    }

    const spanBars =
      (hasDrums && drumStepsLen === 32) ||
      audibleLoops.some((l) => l.steps === 32) ||
      (simpleSeq && simpleSeq.length === 32) ||
      (surgeSeq && surgeSeq.length === 32)
        ? 2
        : 1;

    const startBar = getLastOccupiedBar();
    const fits = ensureCapacity(startBar + spanBars);

    // Expand Arrangement View so user sees the captured block immediately
    if (bodyEl && bodyEl.hidden && sectionEl && toggleBtn) {
      bodyEl.hidden = false;
      sectionEl.classList.add('open');
      toggleBtn.setAttribute('aria-expanded', 'true');
    }

    if (!fits) {
      saveState();
      renderPalette();
      renderGrid();
      syncToolbarUI();
      updateSummaryAndTimecode();
      tekno.setStatus(
        savedClip
          ? `Saved clip "${savedClip.name}" to palette (timeline is full at 128 bars)`
          : 'Arrangement timeline is full at 128 bars',
      );
      return { startBar: null, spanBars, clip: savedClip };
    }

    for (let i = 0; i < spanBars; i++) {
      const b = startBar + i;
      if (savedClip) arr.drums[b] = savedClip.id;
      if (simpleAudible) ensureLiveLane('simple')[b] = 1;
      if (surgeAudible) ensureLiveLane('surge')[b] = 1;
      audibleLoops.forEach((loop) => {
        ensureLoopLane(loop.id)[b] = 1;
      });
    }

    saveState();
    renderPalette();
    renderGrid();
    syncToolbarUI();
    updateSummaryAndTimecode(startBar);
    if (scrollEl) {
      scrollEl.scrollLeft = Math.max(0, startBar * 31 - 60);
    }

    const parts = [];
    if (savedClip) parts.push(`"${savedClip.name}"`);
    if (simpleAudible) parts.push('Simple Synth');
    if (surgeAudible) parts.push('Surge XT');
    if (audibleLoops.length) parts.push(`${audibleLoops.length} loop${audibleLoops.length === 1 ? '' : 's'}`);
    const barLabel = spanBars > 1 ? `bars ${startBar + 1}–${startBar + spanBars}` : `bar ${startBar + 1}`;
    tekno.setStatus(`Quicksaved ${parts.join(' + ')} → ${barLabel}`);
    return { startBar, spanBars, clip: savedClip };
  }

  // ---------- Event Bindings ----------
  if (toggleBtn && bodyEl && sectionEl) {
    toggleBtn.addEventListener('click', () => {
      const open = bodyEl.hidden;
      bodyEl.hidden = !open;
      sectionEl.classList.toggle('open', open);
      toggleBtn.setAttribute('aria-expanded', String(open));
    });
  }

  playSongBtn.addEventListener('click', () => {
    if (isArrPlaying && !isArrRecording) stopArrangement();
    else startArrangement({ record: false });
  });

  rewBtn.addEventListener('click', () => {
    arrStep = 0;
    lastNativeArrBar = -1;
    if (isNative) engine.send('arrangement.rewind', {});
    updateSummaryAndTimecode(0);
    highlightBarPlayhead(isArrPlaying ? 0 : null);
  });

  loopBtn.addEventListener('click', () => {
    arr.loopSong = !arr.loopSong;
    syncToolbarUI();
    saveState();
  });

  quickSaveBtn.addEventListener('click', quicksaveCurrent);
  if (quickTriggerBtn) quickTriggerBtn.addEventListener('click', quicksaveCurrent);

  recBtn.addEventListener('click', () => {
    if (isArrRecording) stopArrangement();
    else startArrangement({ record: true });
  });

  exportBtn.addEventListener('click', exportArrangementWav);

  lenGroup.querySelectorAll('[data-bars]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextBars = Number(btn.dataset.bars);
      if (!BAR_OPTIONS.includes(nextBars) || nextBars === arr.bars) return;
      arr.bars = nextBars;
      arr.drums = resizeArray(arr.drums, nextBars, null);
      LIVE_SYNTHS.forEach(({ id }) => {
        arr.liveSynths[id] = resizeArray(arr.liveSynths[id], nextBars, 0);
      });
      for (const id of Object.keys(arr.loops)) {
        arr.loops[id] = resizeArray(arr.loops[id], nextBars, 0);
      }
      if (arrStep >= nextBars * 16) arrStep = 0;
      arrEndStep = nextBars * 16;
      saveState();
      syncToolbarUI();
      updateSummaryAndTimecode();
      renderGrid();
    });
  });

  clearBtn.addEventListener('click', () => {
    stopArrangement();
    arr.drums = new Array(arr.bars).fill(null);
    LIVE_SYNTHS.forEach(({ id }) => {
      arr.liveSynths[id] = new Array(arr.bars).fill(0);
    });
    for (const id of Object.keys(arr.loops)) {
      arr.loops[id] = new Array(arr.bars).fill(0);
    }
    arrStep = 0;
    saveState();
    updateSummaryAndTimecode(0);
    renderGrid();
  });

  if (isNative) {
    engine.on('step', (ev) => {
      if (ev.mode !== 'arrangement') return;
      const bar = Number.isFinite(ev.bar) ? ev.bar : Math.floor((ev.globalStep || 0) / 16);
      const stepInBar = (ev.step || 0) % 16;
      arrStep = Number.isFinite(ev.globalStep) ? ev.globalStep : bar * 16 + stepInBar;
      if (bar !== lastNativeArrBar) {
        lastNativeArrBar = bar;
        highlightBarPlayhead(bar);
        updateSummaryAndTimecode(bar);
      }
      if (Array.isArray(ev.firedPads) && tekno.flashPad) {
        ev.firedPads.forEach((id) => tekno.flashPad(id));
      }
      const synthSeq = getSynthSeq();
      if (synthSeq) {
        LIVE_SYNTHS.forEach(({ id, laneKey }) => {
          const lane = ensureLiveLane(id);
          if (lane[bar] && isLaneAudible(laneKey) && synthSeq.hasNotes(id)) {
            const seqStep = consecutiveLoopRun(lane, bar) * 16 + stepInBar;
            synthSeq.setPlayhead(id, seqStep);
          } else {
            synthSeq.setPlayhead(id, null);
          }
        });
      }
    });

    engine.on('transportStopped', (ev) => {
      if (ev.mode !== 'arrangement') return;
      clearInterval(recElapsedTimer);
      recElapsedTimer = null;
      const wasRecording = isArrRecording;
      isArrPlaying = false;
      isArrRecording = false;
      lastNativeArrBar = -1;
      const synthSeq = getSynthSeq();
      if (synthSeq) LIVE_SYNTHS.forEach(({ id }) => synthSeq.setPlayhead(id, null));
      highlightBarPlayhead(null);
      syncToolbarUI();
      if (ev.recordedBlobUrl) {
        downloadRecordedBlobUrl(ev.recordedBlobUrl, ev.durationSec);
      }
    });
  }

  tekno.onBeforePlay(() => stopArrangement());
  if (tekno.onBpmChange) tekno.onBpmChange(() => updateSummaryAndTimecode());
  if (synthLoops && synthLoops.onChange) synthLoops.onChange(() => renderGrid());

  renderPalette();
  renderGrid();
  syncToolbarUI();
  updateSummaryAndTimecode(0);

  function applyState(raw) {
    stopArrangement();
    const base = normalizeState(raw);
    Object.assign(arr, base);
    laneBusMap.clear();
    arrStep = 0;
    arrEndStep = arr.bars * 16;
    saveState();
    renderPalette();
    renderGrid();
    syncToolbarUI();
    updateSummaryAndTimecode(0);
  }

  window.__arrangement = {
    isPlaying: () => isArrPlaying,
    isRecording: () => isArrRecording,
    stop: stopArrangement,
    exportWav: exportArrangementWav,
    quicksaveCurrent,
    getState: () => arr,
    applyState,
    reset: () => applyState(makeEmptyState(32)),
    syncNative: syncArrangementToNative,
  };
})();
