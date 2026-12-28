// Frozen Synth Loops — immutable recorded audio loops synced to main transport
(function () {
  const tekno = window.__tekno;
  if (!tekno) return;
  const engine = window.__teknoEngine;
  const isNative = Boolean(engine && engine.isNative);

  function upsertLoopToNative(loop) {
    if (!isNative || !loop) return;
    engine.send('loops.upsert', {
      id: loop.id,
      name: loop.name,
      source: loop.source,
      steps: loop.steps,
      bpm: loop.bpm,
      vol: loop.vol,
      mute: Boolean(loop.mute),
      delayOn: Boolean(loop.delayOn),
      revOn: Boolean(loop.revOn),
      b64Wav: engine.stereoFloatToBase64Wav(loop.left, loop.right, loop.sampleRate),
    });
  }

  function updateLoopMixToNative(loop) {
    if (!isNative || !loop) return;
    engine.send('loops.updateMix', {
      id: loop.id,
      vol: loop.vol,
      mute: Boolean(loop.mute),
      delayOn: Boolean(loop.delayOn),
      revOn: Boolean(loop.revOn),
    });
  }

  function syncAllLoopsToNative() {
    if (!isNative) return;
    engine.send('loops.clear', {});
    loops.forEach((l) => upsertLoopToNative(l));
  }

  const DB_NAME = 'tekno_synth_loops_v1';
  const STORE_NAME = 'loops';
  const ACTIVE_IDS_KEY = 'tekno_active_loops_v1';
  const listEl = document.getElementById('synthLoopsList');
  const countEl = document.getElementById('synthLoopsCount');
  const clearAllBtn = document.getElementById('synthLoopsClearBtn');

  function saveActiveLoopIds() {
    try {
      localStorage.setItem(ACTIVE_IDS_KEY, JSON.stringify(loops.map((l) => l.id)));
    } catch (_) {}
  }

  function loadActiveLoopIds() {
    try {
      const raw = localStorage.getItem(ACTIVE_IDS_KEY);
      if (raw === null) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : null;
    } catch (_) {
      return null;
    }
  }

  const loops = [];
  const busMap = new Map();       // id -> { gain, dlySend, revSend, ctx }
  const activeSrcMap = new Map(); // id -> AudioBufferSourceNode
  const previewSrcMap = new Map();// id -> AudioBufferSourceNode
  const playheadEls = new Map();  // id -> HTMLElement
  const changeListeners = new Set();

  function notifyChange() {
    changeListeners.forEach((fn) => fn(loops));
  }

  function openDb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function dbPut(record) {
    const db = await openDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); resolve(); };
      } catch (_) {
        db.close();
        resolve();
      }
    });
  }

  async function dbDelete(id) {
    const db = await openDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); resolve(); };
      } catch (_) {
        db.close();
        resolve();
      }
    });
  }

  async function dbLoadAll() {
    const db = await openDb();
    if (!db) return [];
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? req.result : [];
          db.close();
          resolve(rows);
        };
        req.onerror = () => { db.close(); resolve([]); };
      } catch (_) {
        db.close();
        resolve([]);
      }
    });
  }

  function serializeLoop(loop) {
    return {
      id: loop.id,
      name: loop.name,
      source: loop.source,
      steps: loop.steps,
      bpm: loop.bpm,
      sampleRate: loop.sampleRate,
      left: loop.left,
      right: loop.right,
      vol: loop.vol,
      mute: loop.mute,
      delayOn: loop.delayOn,
      revOn: loop.revOn,
      createdAt: loop.createdAt,
    };
  }

  function getLoopBuffer(loop, ctx) {
    if (loop.buffer && loop.bufferCtx === ctx) return loop.buffer;
    const len = loop.left.length;
    const buf = ctx.createBuffer(2, len, loop.sampleRate);
    buf.getChannelData(0).set(loop.left);
    buf.getChannelData(1).set(loop.right);
    loop.buffer = buf;
    loop.bufferCtx = ctx;
    return buf;
  }

  function ensureLoopBus(loop, ctx) {
    let bus = busMap.get(loop.id);
    if (bus && bus.ctx === ctx) return bus;
    const gain = ctx.createGain();
    const dlySend = ctx.createGain();
    const revSend = ctx.createGain();
    gain.connect(tekno.drive());
    gain.connect(dlySend);
    dlySend.connect(tekno.delay());
    gain.connect(revSend);
    revSend.connect(tekno.reverb());
    bus = { gain, dlySend, revSend, ctx };
    busMap.set(loop.id, bus);
    syncLoopBus(loop);
    return bus;
  }

  function syncLoopBus(loop) {
    const bus = busMap.get(loop.id);
    if (!bus) return;
    const now = bus.ctx.currentTime;
    const targetVol = loop.mute ? 0 : loop.vol;
    bus.gain.gain.setTargetAtTime(targetVol, now, 0.01);
    bus.dlySend.gain.setTargetAtTime(loop.delayOn ? 0.34 : 0, now, 0.01);
    bus.revSend.gain.setTargetAtTime(loop.revOn ? 0.28 : 0, now, 0.01);
  }

  function stopLoopSource(id, time) {
    const src = activeSrcMap.get(id);
    if (!src) return;
    activeSrcMap.delete(id);
    try {
      src.stop(time || 0);
    } catch (_) {}
  }

  function stopPreviewSource(id) {
    const src = previewSrcMap.get(id);
    if (!src) return;
    previewSrcMap.delete(id);
    try {
      src.stop();
    } catch (_) {}
  }

  function drawWaveform(canvas, loop) {
    const w = canvas.width || 480;
    const h = canvas.height || 34;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, w, h);

    const bars = 96;
    const left = loop.left;
    const right = loop.right;
    const step = Math.max(1, Math.floor(left.length / bars));
    const mid = h / 2;
    g.fillStyle =
      loop.source === 'surge'
        ? 'rgba(255, 94, 58, 0.78)'
        : loop.source === 'vocal'
          ? 'rgba(194, 120, 255, 0.82)'
          : 'rgba(62, 224, 156, 0.78)';

    const barW = w / bars;
    for (let b = 0; b < bars; b++) {
      const start = b * step;
      const end = Math.min(left.length, start + step);
      let peak = 0;
      for (let i = start; i < end; i++) {
        const s = Math.max(Math.abs(left[i]), Math.abs(right[i]));
        if (s > peak) peak = s;
      }
      const bh = Math.max(2, peak * (h - 4));
      g.fillRect(b * barW + 0.5, mid - bh / 2, Math.max(1, barW - 1.5), bh);
    }
  }

  function updateCountLabel() {
    if (clearAllBtn) clearAllBtn.hidden = loops.length === 0;
    if (!countEl) return;
    countEl.textContent =
      loops.length === 0
        ? 'frozen audio loops · independent of live synth changes'
        : `${loops.length} frozen audio loop${loops.length === 1 ? '' : 's'} · synced & independent of synth edits`;
  }

  function renderLoops() {
    updateCountLabel();
    if (!listEl) return;
    listEl.innerHTML = '';
    playheadEls.clear();

    if (loops.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'loops-empty';
      empty.innerHTML = 'No recorded synth loops yet &mdash; draw a melody in Simple Synth or Surge XT and click <b>SAVE LOOP</b>.';
      listEl.appendChild(empty);
      return;
    }

    loops.forEach((loop) => {
      const row = document.createElement('div');
      row.className = `track-row loop-row loop-src-${loop.source}` + (loop.mute ? ' muted' : '');
      row.dataset.lid = loop.id;

      const meta = document.createElement('div');
      meta.className = 'track-meta loop-meta';
      meta.innerHTML = `
        <button type="button" class="pad-trigger" data-audition title="Preview ${loop.name}">
          <span class="group-dot"></span>
          <span>${loop.name}</span>
        </button>
        <div class="ms-btns">
          <button type="button" class="tiny-btn ${loop.mute ? 'mute-on' : ''}" data-mute title="Mute Loop">M</button>
          <button type="button" class="tiny-btn ${loop.delayOn ? 'fx-on' : ''}" data-dly title="Dub Delay Send">D</button>
          <button type="button" class="tiny-btn ${loop.revOn ? 'rev-on' : ''}" data-rev title="Reverb Send">R</button>
        </div>
        <div class="mini-slider-wrap">
          <input type="range" min="0" max="120" value="${Math.round(loop.vol * 100)}" data-vol title="Loop Volume" />
          <span>VOL</span>
        </div>
        <div class="ms-btns">
          <button type="button" class="tiny-btn" data-dl title="Download WAV">⬇</button>
          <button type="button" class="tiny-btn loop-del-btn" data-del title="Delete Loop">×</button>
        </div>
      `;

      const audBtn = meta.querySelector('[data-audition]');
      audBtn.addEventListener('click', async () => {
        if (isNative) {
          const playing = audBtn.classList.contains('fired');
          await tekno.ensureAudio();
          engine.send('loops.preview', { id: loop.id, play: !playing });
          audBtn.classList.toggle('fired', !playing);
          return;
        }
        if (previewSrcMap.has(loop.id)) {
          stopPreviewSource(loop.id);
          audBtn.classList.remove('fired');
          return;
        }
        await tekno.ensureAudio();
        const ctx = tekno.ctx();
        const bus = ensureLoopBus(loop, ctx);
        const src = ctx.createBufferSource();
        src.buffer = getLoopBuffer(loop, ctx);
        src.playbackRate.value = tekno.getBpm() / loop.bpm;
        src.connect(bus.gain);
        src.onended = () => {
          previewSrcMap.delete(loop.id);
          audBtn.classList.remove('fired');
        };
        previewSrcMap.set(loop.id, src);
        audBtn.classList.add('fired');
        src.start(ctx.currentTime);
      });

      meta.querySelector('[data-mute]').addEventListener('click', (e) => {
        loop.mute = !loop.mute;
        e.currentTarget.classList.toggle('mute-on', loop.mute);
        row.classList.toggle('muted', loop.mute);
        syncLoopBus(loop);
        updateLoopMixToNative(loop);
        dbPut(serializeLoop(loop));
        notifyChange();
      });

      meta.querySelector('[data-dly]').addEventListener('click', (e) => {
        loop.delayOn = !loop.delayOn;
        e.currentTarget.classList.toggle('fx-on', loop.delayOn);
        syncLoopBus(loop);
        updateLoopMixToNative(loop);
        dbPut(serializeLoop(loop));
      });

      meta.querySelector('[data-rev]').addEventListener('click', (e) => {
        loop.revOn = !loop.revOn;
        e.currentTarget.classList.toggle('rev-on', loop.revOn);
        syncLoopBus(loop);
        updateLoopMixToNative(loop);
        dbPut(serializeLoop(loop));
      });

      meta.querySelector('[data-vol]').addEventListener('input', (e) => {
        loop.vol = Number(e.target.value) / 100;
        syncLoopBus(loop);
        updateLoopMixToNative(loop);
        dbPut(serializeLoop(loop));
        notifyChange();
      });

      meta.querySelector('[data-dl]').addEventListener('click', async () => {
        await tekno.ensureAudio();
        const buf = getLoopBuffer(loop, tekno.ctx());
        const blob = tekno.audioBufferToWavBlob(buf);
        const a = document.createElement('a');
        const safe = loop.name.replace(/[^a-z0-9]+/gi, '_');
        a.href = URL.createObjectURL(blob);
        a.download = `TEkno_${safe}_${loop.bpm}BPM.wav`;
        a.click();
      });

      meta.querySelector('[data-del]').addEventListener('click', () => {
        stopLoopSource(loop.id);
        stopPreviewSource(loop.id);
        busMap.delete(loop.id);
        if (isNative) engine.send('loops.remove', { id: loop.id });
        const idx = loops.findIndex((l) => l.id === loop.id);
        if (idx >= 0) loops.splice(idx, 1);
        dbDelete(loop.id);
        saveActiveLoopIds();
        renderLoops();
        notifyChange();
      });

      const waveWrap = document.createElement('div');
      waveWrap.className = 'loop-wave-wrap';
      const canvas = document.createElement('canvas');
      canvas.className = 'loop-wave';
      canvas.width = 480;
      canvas.height = 34;
      drawWaveform(canvas, loop);

      const ph = document.createElement('div');
      ph.className = 'loop-playhead';
      ph.hidden = true;
      playheadEls.set(loop.id, ph);

      const tag = document.createElement('span');
      tag.className = 'loop-meta-tag';
      tag.textContent = `${loop.source.toUpperCase()} · ${loop.steps} ST · ${loop.bpm} BPM`;

      waveWrap.appendChild(canvas);
      waveWrap.appendChild(ph);
      waveWrap.appendChild(tag);

      row.appendChild(meta);
      row.appendChild(waveWrap);
      listEl.appendChild(row);
    });
  }

  tekno.onStep((stepIdx, time) => {
    if (isNative) return;
    const ctx = tekno.ctx();
    if (!ctx) return;
    const curBpm = tekno.getBpm();
    loops.forEach((loop) => {
      if (stepIdx % loop.steps !== 0) return;
      stopLoopSource(loop.id, time);
      const bus = ensureLoopBus(loop, ctx);
      const src = ctx.createBufferSource();
      src.buffer = getLoopBuffer(loop, ctx);
      src.playbackRate.value = curBpm / loop.bpm;
      src.connect(bus.gain);
      src.onended = () => {
        if (activeSrcMap.get(loop.id) === src) activeSrcMap.delete(loop.id);
      };
      activeSrcMap.set(loop.id, src);
      src.start(time);
    });
  });

  tekno.onStop(() => {
    loops.forEach((loop) => stopLoopSource(loop.id));
  });

  tekno.onPlayhead((stepIdx) => {
    loops.forEach((loop) => {
      const ph = playheadEls.get(loop.id);
      if (!ph) return;
      if (stepIdx === null || loop.mute) {
        ph.hidden = true;
        return;
      }
      ph.hidden = false;
      const pct = ((stepIdx % loop.steps) / loop.steps) * 100;
      ph.style.left = `${pct}%`;
    });
  });

  function nextName(source) {
    const prefix = source === 'surge' ? 'Surge Loop' : source === 'vocal' ? 'Vocal Loop' : 'Simple Loop';
    const used = new Set(loops.map((l) => l.name));
    let n = 1;
    while (used.has(`${prefix} ${n}`)) n += 1;
    return `${prefix} ${n}`;
  }

  function addLoop({ name, source, buffer, steps, bpm }) {
    const left = new Float32Array(buffer.getChannelData(0));
    const right = buffer.numberOfChannels > 1 ? new Float32Array(buffer.getChannelData(1)) : new Float32Array(left);
    const loop = {
      id: 'loop_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      name: (name || '').trim().slice(0, 24) || nextName(source),
      source,
      steps,
      bpm,
      sampleRate: buffer.sampleRate,
      left,
      right,
      buffer,
      bufferCtx: tekno.ctx(),
      vol: 0.9,
      mute: false,
      delayOn: false,
      revOn: false,
      createdAt: Date.now(),
    };
    loops.push(loop);
    upsertLoopToNative(loop);
    dbPut(serializeLoop(loop));
    saveActiveLoopIds();
    renderLoops();
    notifyChange();
    if (tekno.setStatus) {
      tekno.setStatus(`Recorded frozen synth loop "${loop.name}" (${steps} steps @ ${bpm} BPM)`);
    }
    return loop;
  }

  function renderOffline(offCtx, nodes, totalSteps, stepDurationFn, targetBpm) {
    loops.forEach((loop) => {
      if (loop.mute) return;
      const buf = offCtx.createBuffer(2, loop.left.length, loop.sampleRate);
      buf.getChannelData(0).set(loop.left);
      buf.getChannelData(1).set(loop.right);

      const gain = offCtx.createGain();
      gain.gain.value = loop.vol;
      gain.connect(nodes.drive);
      if (loop.delayOn) {
        const dg = offCtx.createGain();
        dg.gain.value = 0.34;
        gain.connect(dg);
        dg.connect(nodes.delay);
      }
      if (loop.revOn) {
        const rg = offCtx.createGain();
        rg.gain.value = 0.28;
        gain.connect(rg);
        rg.connect(nodes.reverb);
      }

      let t = 0;
      for (let s = 0; s < totalSteps; s++) {
        if (s % loop.steps === 0) {
          const src = offCtx.createBufferSource();
          src.buffer = buf;
          src.playbackRate.value = targetBpm / loop.bpm;
          src.connect(gain);
          src.start(t);
        }
        t += stepDurationFn(s);
      }
    });
  }

  dbLoadAll().then((rows) => {
    if (!rows.length) return;
    const activeIds = loadActiveLoopIds();
    let orderedRows = rows;
    if (activeIds !== null) {
      const byId = new Map(rows.map((r) => [r && r.id, r]));
      orderedRows = activeIds.map((id) => byId.get(id)).filter(Boolean);
    } else {
      orderedRows = rows.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    }
    orderedRows.forEach((r) => {
      if (!r || !r.left || !r.sampleRate) return;
      loops.push({
        id: r.id,
        name: r.name || 'Synth Loop',
        source: r.source === 'surge' ? 'surge' : r.source === 'vocal' ? 'vocal' : 'simple',
        steps: [8, 16, 32].includes(r.steps) ? r.steps : 16,
        bpm: Number.isFinite(r.bpm) ? r.bpm : 132,
        sampleRate: r.sampleRate,
        left: r.left instanceof Float32Array ? r.left : new Float32Array(r.left),
        right: r.right instanceof Float32Array ? r.right : new Float32Array(r.right || r.left),
        buffer: null,
        bufferCtx: null,
        vol: Number.isFinite(r.vol) ? r.vol : 0.9,
        mute: Boolean(r.mute),
        delayOn: Boolean(r.delayOn),
        revOn: Boolean(r.revOn),
        createdAt: r.createdAt || 0,
      });
    });
    renderLoops();
    syncAllLoopsToNative();
    notifyChange();
  });

  function triggerLoopAt(loop, time, bpm, customDest = null) {
    if (isNative) return;
    const ctx = tekno.ctx();
    if (!ctx) return;
    stopLoopSource(loop.id, time);
    const src = ctx.createBufferSource();
    src.buffer = getLoopBuffer(loop, ctx);
    src.playbackRate.value = (bpm || tekno.getBpm()) / loop.bpm;
    if (customDest) {
      src.connect(customDest);
    } else {
      const bus = ensureLoopBus(loop, ctx);
      src.connect(bus.gain);
    }
    src.onended = () => {
      if (activeSrcMap.get(loop.id) === src) activeSrcMap.delete(loop.id);
    };
    activeSrcMap.set(loop.id, src);
    src.start(time);
  }

  function stopLoop(id, time) {
    stopLoopSource(id, time);
  }

  function stopAll() {
    loops.forEach((loop) => stopLoopSource(loop.id));
  }

  function scheduleLoopClipOffline(loop, offCtx, nodes, startTime, targetBpm, maxDurSec = null, customDest = null) {
    const buf = offCtx.createBuffer(2, loop.left.length, loop.sampleRate);
    buf.getChannelData(0).set(loop.left);
    buf.getChannelData(1).set(loop.right);

    const src = offCtx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = targetBpm / loop.bpm;

    if (customDest) {
      src.connect(customDest);
    } else {
      const gain = offCtx.createGain();
      gain.gain.value = loop.vol;
      gain.connect(nodes.drive);
      if (loop.delayOn) {
        const dg = offCtx.createGain();
        dg.gain.value = 0.34;
        gain.connect(dg);
        dg.connect(nodes.delay);
      }
      if (loop.revOn) {
        const rg = offCtx.createGain();
        rg.gain.value = 0.28;
        gain.connect(rg);
        rg.connect(nodes.reverb);
      }
      src.connect(gain);
    }

    src.start(startTime);
    if (Number.isFinite(maxDurSec) && maxDurSec > 0) {
      src.stop(startTime + maxDurSec);
    }
  }

  function stopAllPreview() {
    previewSrcMap.forEach((src) => {
      try { src.stop(); } catch (_) {}
    });
    previewSrcMap.clear();
  }

  function resetInMemoryLoops() {
    stopAll();
    stopAllPreview();
    loops.length = 0;
    busMap.clear();
    playheadEls.clear();
  }

  function normalizeLoopObj(r) {
    return {
      id: r.id || ('loop_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)),
      name: (r.name || 'Synth Loop').trim().slice(0, 24),
      source: r.source === 'surge' ? 'surge' : r.source === 'vocal' ? 'vocal' : 'simple',
      steps: [8, 16, 32].includes(r.steps) ? r.steps : 16,
      bpm: Number.isFinite(r.bpm) ? r.bpm : 132,
      sampleRate: Number.isFinite(r.sampleRate) ? r.sampleRate : 48000,
      left: r.left instanceof Float32Array ? r.left : new Float32Array(r.left),
      right: r.right instanceof Float32Array ? r.right : new Float32Array(r.right || r.left),
      buffer: null,
      bufferCtx: null,
      vol: Number.isFinite(r.vol) ? r.vol : 0.9,
      mute: Boolean(r.mute),
      delayOn: Boolean(r.delayOn),
      revOn: Boolean(r.revOn),
      createdAt: r.createdAt || Date.now(),
    };
  }

  function exportMeta() {
    return loops.map((l) => ({
      id: l.id,
      name: l.name,
      source: l.source,
      steps: l.steps,
      bpm: l.bpm,
      sampleRate: l.sampleRate,
      vol: l.vol,
      mute: l.mute,
      delayOn: l.delayOn,
      revOn: l.revOn,
      createdAt: l.createdAt,
    }));
  }

  async function setLoops(newLoopObjects) {
    resetInMemoryLoops();
    const list = Array.isArray(newLoopObjects) ? newLoopObjects : [];
    for (const raw of list) {
      if (!raw || !raw.left || !raw.sampleRate) continue;
      const loop = normalizeLoopObj(raw);
      loops.push(loop);
      await dbPut(serializeLoop(loop));
    }
    saveActiveLoopIds();
    syncAllLoopsToNative();
    renderLoops();
    notifyChange();
  }

  async function loadStandardLoops(metaList) {
    resetInMemoryLoops();
    const metas = Array.isArray(metaList) ? metaList : [];
    if (!metas.length) {
      saveActiveLoopIds();
      syncAllLoopsToNative();
      renderLoops();
      notifyChange();
      return { loaded: 0, missing: 0 };
    }
    const rows = await dbLoadAll();
    const byId = new Map(rows.map((r) => [r && r.id, r]));
    let missing = 0;
    for (const m of metas) {
      if (!m || !m.id) continue;
      const row = byId.get(m.id);
      if (!row || !row.left || !row.sampleRate) {
        missing += 1;
        continue;
      }
      loops.push(normalizeLoopObj({
        ...row,
        name: m.name ?? row.name,
        vol: m.vol ?? row.vol,
        mute: m.mute ?? row.mute,
        delayOn: m.delayOn ?? row.delayOn,
        revOn: m.revOn ?? row.revOn,
      }));
    }
    saveActiveLoopIds();
    syncAllLoopsToNative();
    renderLoops();
    notifyChange();
    return { loaded: loops.length, missing };
  }

  function clearActiveLoops() {
    resetInMemoryLoops();
    if (isNative) engine.send('loops.clear', {});
    saveActiveLoopIds();
    renderLoops();
    notifyChange();
  }

  function setLoopMute(id, mute) {
    const loop = loops.find((l) => l.id === id);
    if (!loop) return;
    loop.mute = Boolean(mute);
    syncLoopBus(loop);
    updateLoopMixToNative(loop);
    dbPut(serializeLoop(loop));
    renderLoops();
    notifyChange();
  }

  function setLoopVol(id, vol) {
    const loop = loops.find((l) => l.id === id);
    if (!loop) return;
    loop.vol = Math.max(0, Math.min(1.2, Number(vol) || 0));
    syncLoopBus(loop);
    updateLoopMixToNative(loop);
    dbPut(serializeLoop(loop));
    const row = Array.from(listEl.querySelectorAll('.loop-row')).find((r) => {
      const lbl = r.querySelector('.pad-trigger span:last-child');
      return lbl && lbl.textContent === loop.name;
    });
    const volInp = row && row.querySelector('[data-vol]');
    if (volInp) volInp.value = String(Math.round(loop.vol * 100));
    notifyChange();
  }

  if (clearAllBtn) {
    clearAllBtn.addEventListener('click', () => {
      const ids = loops.map((l) => l.id);
      resetInMemoryLoops();
      if (isNative) engine.send('loops.clear', {});
      ids.forEach((id) => dbDelete(id));
      saveActiveLoopIds();
      renderLoops();
      notifyChange();
    });
  }

  window.__synthLoops = {
    addLoop,
    nextName,
    renderOffline,
    getLoops: () => loops,
    setMute: setLoopMute,
    setVol: setLoopVol,
    onChange: (fn) => changeListeners.add(fn),
    triggerLoopAt,
    stopLoop,
    stopAll,
    scheduleLoopClipOffline,
    exportMeta,
    setLoops,
    loadStandardLoops,
    clearActiveLoops,
    syncNative: syncAllLoopsToNative,
  };
})();
