// Surge XT engine panel. Surge XT (c) Surge Synth Team, GPL-3.0 -- see licenses/SURGE-XT-GPL3.txt
(function () {
  const rack = document.getElementById('surgeRack');
  if (!rack) return;
  const toggle = document.getElementById('surgeToggle');
  const body = document.getElementById('surgeBody');
  const status = document.getElementById('surgeStatus');
  const grid = document.getElementById('surgeGrid');
  const kbd = document.getElementById('surgeKbd');

  let S = null;          // wasm module
  let loading = null;
  let node = null;
  const engine = window.__teknoEngine;
  const isNative = Boolean(engine && engine.isNative);
  let nativeReady = false;
  let nativePatches = [];
  const nativeParamValues = {};
  const st = { dly: 25, rev: 25, vol: 80, octave: 3 };
  let dlySend = null, revSend = null, outGain = null;
  let externalTarget = null;
  const BUF = 1024;
  let pl = 0, pr = 0, offlineBusy = false;
  let octValEl = null;
  let selEl = null;
  const mixCtrls = {};
  let pendingProjectState = null;
  const octListeners = new Set();

  const call = (n, r, a) => S.ccall(n, r, a.map((x) => (typeof x === 'string' ? 'string' : 'number')), a);

  function applyOutputRouting() {
    if (!outGain || !dlySend || !revSend) return;
    try { outGain.disconnect(); } catch (_) {}
    try { dlySend.disconnect(); } catch (_) {}
    try { revSend.disconnect(); } catch (_) {}
    const dstDry = externalTarget ? externalTarget.drive : window.__tekno.drive();
    const dstDly = externalTarget ? externalTarget.delay : window.__tekno.delay();
    const dstRev = externalTarget ? externalTarget.reverb : window.__tekno.reverb();
    outGain.connect(dstDry);
    outGain.connect(dlySend); dlySend.connect(dstDly);
    outGain.connect(revSend); revSend.connect(dstRev);
  }

  function loadScript() {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'surge_web.js';
      s.onload = res; s.onerror = () => rej(new Error('surge_web.js not found'));
      document.head.appendChild(s);
    });
  }

  async function boot() {
    if (loading) return loading;
    loading = (async () => {
      if (isNative) {
        status.textContent = 'initializing native Surge XT…';
        await window.__tekno.ensureAudio();
        const res = await engine.invoke('surge.init', {});
        nativeReady = true;
        nativePatches = Array.isArray(res.patches) ? res.patches : [];
        if (res.params && typeof res.params === 'object') {
          Object.assign(nativeParamValues, res.params);
        }
        const count = Number.isFinite(res.patchCount) ? res.patchCount : nativePatches.length;
        if (!selEl) await buildUI(count);
        engine.send('surge.setMix', { vol: st.vol, dly: st.dly, rev: st.rev, octave: st.octave });
        if (pendingProjectState) await applyLoadedProjectState(pendingProjectState);
        status.textContent = `ready \u00b7 ${count} presets`;
        return;
      }
      status.textContent = 'loading Surge XT (30 MB)…';
      await window.__tekno.ensureAudio();
      await loadScript();
      S = await window.SurgeModule();
      const ctx = window.__tekno.ctx();
      const n = call('surge_init', 'number', [ctx.sampleRate]);
      buildUI(n);

      outGain = ctx.createGain(); outGain.gain.value = st.vol / 100;
      dlySend = ctx.createGain(); dlySend.gain.value = st.dly / 100;
      revSend = ctx.createGain(); revSend.gain.value = st.rev / 100;
      applyOutputRouting();

      pl = call('surge_alloc', 'number', [BUF]);
      pr = call('surge_alloc', 'number', [BUF]);
      node = ctx.createScriptProcessor(BUF, 0, 2);
      node.onaudioprocess = (e) => {
        const outL = e.outputBuffer.getChannelData(0);
        const outR = e.outputBuffer.getChannelData(1);
        if (offlineBusy) {
          outL.fill(0);
          outR.fill(0);
          return;
        }
        call('surge_render', null, [pl, pr, BUF]);
        const heap = S.HEAPF32 || new Float32Array(S.wasmMemory ? S.wasmMemory.buffer : S.HEAPU8.buffer);
        outL.set(new Float32Array(heap.buffer, pl, BUF));
        outR.set(new Float32Array(heap.buffer, pr, BUF));
      };
      node.connect(outGain);
      if (pendingProjectState) applyLoadedProjectState(pendingProjectState);
      status.textContent = `ready \u00b7 ${n} presets`;
    })();
    return loading;
  }

  const pidx = (name) => call('surge_param_index', 'number', [name]);
  const KNOBS = [
    ['Filter 1 Cutoff', 'CUTOFF'], ['Filter 1 Resonance', 'RESONANCE'], ['Filter 1 FEG Mod Amount', 'FILTER ENV AMT'],
    ['Amp EG Attack', 'AMP ATTACK'], ['Amp EG Decay', 'AMP DECAY'], ['Amp EG Sustain', 'AMP SUSTAIN'], ['Amp EG Release', 'AMP RELEASE'],
    ['Filter EG Attack', 'FLT ATTACK'], ['Filter EG Decay', 'FLT DECAY'], ['Filter EG Sustain', 'FLT SUSTAIN'], ['Filter EG Release', 'FLT RELEASE'],
    ['Osc 1 Shape', 'OSC1 SHAPE'], ['Osc 1 Unison Detune', 'UNISON DETUNE'], ['Osc 1 Sub Mix', 'SUB MIX'],
  ];
  const knobEls = [];

  function syncKnobs() {
    knobEls.forEach(({ name, idx, inp }) => {
      const val01 = isNative
        ? (Number.isFinite(nativeParamValues[name]) ? nativeParamValues[name] : 0.5)
        : call('surge_get_param01', 'number', [idx]);
      inp.value = Math.round(Math.max(0, Math.min(1, val01)) * 1000);
    });
  }

  function sendNativeMix() {
    if (isNative) {
      engine.send('surge.setMix', { vol: st.vol, dly: st.dly, rev: st.rev, octave: st.octave });
    }
  }

  async function loadNativePatch(idx) {
    engine.send('surge.allOff', {});
    const res = await engine.invoke('surge.loadPatch', { index: idx });
    if (res && res.params && typeof res.params === 'object') {
      Object.assign(nativeParamValues, res.params);
    }
    syncKnobs();
  }

  function buildUI(n) {
    const sec = (title) => {
      const d = document.createElement('div'); d.className = 'synth-sec';
      d.innerHTML = `<div class="synth-sec-title">${title}</div>`; grid.appendChild(d); return d;
    };
    const pre = sec('PRESET');
    const sel = document.createElement('select'); sel.className = 'surge-select';
    selEl = sel;
    for (let i = 0; i < n; i++) {
      const o = document.createElement('option');
      o.value = i;
      o.textContent = isNative ? (nativePatches[i] || `Preset ${i + 1}`) : call('surge_patch_name', 'string', [i]);
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => {
      const idx = Number(sel.value);
      if (isNative) {
        loadNativePatch(idx).catch((err) => { status.textContent = 'error: ' + err.message; });
        return;
      }
      call('surge_all_off', null, []); call('surge_load_patch', null, [idx]); syncKnobs();
    });
    pre.appendChild(sel);
    const octRow = document.createElement('div'); octRow.className = 'synth-row';
    octRow.innerHTML = '<label>OCTAVE</label><div class="seg-group"><button class="seg-btn">-</button><span class="oct-val"></span><button class="seg-btn">+</button></div>';
    const [dn, up] = octRow.querySelectorAll('.seg-btn'), ov = octRow.querySelector('.oct-val'); ov.textContent = st.octave; octValEl = ov;
    dn.onclick = () => { st.octave = Math.max(0, st.octave - 1); ov.textContent = st.octave; sendNativeMix(); octListeners.forEach((fn) => fn(st.octave)); };
    up.onclick = () => { st.octave = Math.min(7, st.octave + 1); ov.textContent = st.octave; sendNativeMix(); octListeners.forEach((fn) => fn(st.octave)); };
    pre.appendChild(octRow);

    const mix = sec('OUTPUT');
    [
      ['VOLUME', 'vol', (v) => { if (outGain) outGain.gain.value = v / 100; }],
      ['DLY SEND', 'dly', (v) => { if (dlySend) dlySend.gain.value = v / 100; }],
      ['REV SEND', 'rev', (v) => { if (revSend) revSend.gain.value = v / 100; }],
    ].forEach(([l, k, fn]) => {
      const r = document.createElement('div'); r.className = 'synth-row';
      r.innerHTML = `<label>${l} <span>${st[k]}%</span></label><input type="range" min="0" max="100" value="${st[k]}">`;
      const i = r.querySelector('input'), s = r.querySelector('span');
      mixCtrls[k] = { inp: i, span: s, fn };
      i.oninput = () => { st[k] = Number(i.value); s.textContent = st[k] + '%'; fn(st[k]); sendNativeMix(); };
      mix.appendChild(r);
    });

    const groups = [['FILTER', KNOBS.slice(0, 3)], ['AMP ENVELOPE', KNOBS.slice(3, 7)], ['FILTER ENVELOPE', KNOBS.slice(7, 11)], ['OSCILLATOR 1', KNOBS.slice(11)]];
    let nativeKnobSeq = 0;
    groups.forEach(([t, ks]) => {
      const s = sec(t);
      ks.forEach(([name, label]) => {
        const idx = isNative ? (nativeKnobSeq++) : pidx(name);
        if (idx < 0) return;
        const r = document.createElement('div'); r.className = 'synth-row';
        r.innerHTML = `<label>${label}</label><input type="range" min="0" max="1000" value="500">`;
        const inp = r.querySelector('input');
        inp.oninput = () => {
          const value01 = Number(inp.value) / 1000;
          if (isNative) {
            nativeParamValues[name] = value01;
            engine.send('surge.setParam', { name, index: idx, value01 });
          } else {
            call('surge_set_param01', null, [idx, value01]);
          }
        };
        s.appendChild(r); knobEls.push({ name, idx, inp });
      });
    });
    const init = [...sel.options].findIndex((o) => /Bass 1$/.test(o.textContent));
    sel.value = init >= 0 ? init : 0;
    if (isNative) {
      if (!pendingProjectState) {
        return loadNativePatch(Number(sel.value));
      }
      syncKnobs();
      return;
    }
    call('surge_load_patch', null, [Number(sel.value)]);
    syncKnobs();
  }

  // Keyboard
  const KEYS = [['a', 0, 0], ['w', 1, 1], ['s', 2, 0], ['e', 3, 1], ['d', 4, 0], ['f', 5, 0], ['t', 6, 1], ['g', 7, 0], ['y', 8, 1], ['h', 9, 0], ['u', 10, 1], ['j', 11, 0], ['k', 12, 0]];
  const held = {}, els = {};
  const on = async (semi) => {
    if (held[semi] !== undefined) return;
    await boot();
    const key = 12 * (st.octave + 1) + semi;
    held[semi] = key; els[semi].classList.add('active');
    if (isNative) engine.send('surge.noteOn', { key, vel: 100 });
    else call('surge_note_on', null, [key, 100]);
  };
  const off = (semi) => {
    const key = held[semi]; if (key === undefined) return;
    delete held[semi]; els[semi].classList.remove('active');
    if (isNative) { if (nativeReady) engine.send('surge.noteOff', { key }); }
    else if (S) call('surge_note_off', null, [key]);
  };
  KEYS.forEach(([k, semi, black]) => {
    const b = document.createElement('button'); b.type = 'button';
    b.className = 'kbd-key' + (black ? ' black' : ''); b.textContent = k.toUpperCase();
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); on(semi); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => b.addEventListener(ev, () => off(semi)));
    els[semi] = b; kbd.appendChild(b);
  });
  const map = Object.fromEntries(KEYS.map(([k, s]) => [k, s]));
  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (document.body.classList.contains('live-mode') || body.hidden || body.closest('[data-page]')?.hidden) return;
    const s = map[e.key.toLowerCase()]; if (s !== undefined) on(s);
  });
  window.addEventListener('keyup', (e) => { const s = map[e.key.toLowerCase()]; if (s !== undefined) off(s); });

  window.__surgeMidi = {
    isOpen: () => !body.hidden,
    on: async (key, vel) => {
      await boot();
      const v = Math.max(1, vel);
      if (isNative) engine.send('surge.noteOn', { key, vel: v });
      else call('surge_note_on', null, [key, v]);
    },
    off: (key) => {
      if (isNative) { if (nativeReady) engine.send('surge.noteOff', { key }); }
      else if (S) call('surge_note_off', null, [key]);
    },
    allOff: () => {
      if (isNative) { if (nativeReady) engine.send('surge.allOff', {}); }
      else if (S) call('surge_all_off', null, []);
    },
    bend: (v) => {
      if (isNative) {
        if (nativeReady) engine.send('surge.setParam', { name: 'Osc 1 Pitch', index: -1, value01: 0.5 + v * 0.08 });
      } else if (S) {
        const i = pidx('Osc 1 Pitch'); if (i >= 0) call('surge_set_param01', null, [i, 0.5 + v * 0.08]);
      }
    },
    mod: (v) => {
      if (isNative) {
        if (nativeReady) {
          nativeParamValues['Filter 1 Cutoff'] = v;
          engine.send('surge.setParam', { name: 'Filter 1 Cutoff', index: -1, value01: v });
        }
      } else if (S) {
        const i = pidx('Filter 1 Cutoff'); if (i >= 0) call('surge_set_param01', null, [i, v]);
      }
    },
  };
  async function renderLoopOffline({ grid, length, gate }) {
    await boot();
    if (isNative) {
      const bpm = window.__tekno.getBpm();
      const res = await engine.invoke('synthSeq.renderLoop', { id: 'surge', grid, length, gate, bpm });
      const buffer = await engine.fetchAudioBuffer(res.blobUrl, res.sampleRate || 48000);
      return { buffer, bpm: res.bpm || bpm, steps: res.steps || length };
    }
    const ctx = window.__tekno.ctx();
    const sr = ctx.sampleRate;
    const stepDurFn = window.__tekno.stepDuration;

    let loopDur = 0;
    for (let s = 0; s < length; s++) loopDur += stepDurFn(s);
    const loopSamples = Math.max(1, Math.round(loopDur * sr));

    // Build sorted MIDI events across 2 full passes so pass 2 captures seamless tail wraparound
    const baseEvents = [];
    let t = 0;
    for (let s = 0; s < length; s++) {
      const dur = stepDurFn(s);
      const gateSamples = Math.max(1, Math.round(dur * (gate / 100) * sr));
      const startSample = Math.round(t * sr);
      for (let semi = 0; semi <= 12; semi++) {
        const v = grid[semi] ? grid[semi][s] : 0;
        if (v > 0) {
          const key = 12 * (st.octave + 1) + semi;
          const vel = v === 2 ? 120 : 92;
          baseEvents.push({ sample: startSample, type: 'on', key, vel });
          baseEvents.push({ sample: startSample + gateSamples, type: 'off', key, vel: 0 });
        }
      }
      t += dur;
    }

    const events = [];
    for (let pass = 0; pass < 2; pass++) {
      const off = pass * loopSamples;
      baseEvents.forEach((ev) => events.push({ ...ev, sample: ev.sample + off }));
    }
    events.sort((a, b) => a.sample - b.sample || (a.type === 'off' ? -1 : 1));

    const loopBuf = ctx.createBuffer(2, loopSamples, sr);
    const outL = loopBuf.getChannelData(0);
    const outR = loopBuf.getChannelData(1);
    const volScale = st.vol / 100;

    offlineBusy = true;
    try {
      call('surge_all_off', null, []);
      let curSample = 0;
      let evIdx = 0;
      const totalSamples = loopSamples * 2;
      while (curSample < totalSamples) {
        while (evIdx < events.length && events[evIdx].sample <= curSample) {
          const ev = events[evIdx++];
          if (ev.type === 'off') call('surge_note_off', null, [ev.key]);
          else call('surge_note_on', null, [ev.key, ev.vel]);
        }
        const nextEv = evIdx < events.length ? events[evIdx].sample : totalSamples;
        const chunk = Math.max(1, Math.min(BUF, nextEv - curSample, totalSamples - curSample));
        call('surge_render', null, [pl, pr, chunk]);
        const heap = S.HEAPF32 || new Float32Array(S.wasmMemory ? S.wasmMemory.buffer : S.HEAPU8.buffer);
        const srcL = new Float32Array(heap.buffer, pl, chunk);
        const srcR = new Float32Array(heap.buffer, pr, chunk);
        for (let i = 0; i < chunk; i++) {
          const globalIdx = curSample + i;
          if (globalIdx >= loopSamples && globalIdx < totalSamples) {
            const dstIdx = globalIdx - loopSamples;
            outL[dstIdx] = Math.max(-1, Math.min(1, srcL[i] * volScale));
            outR[dstIdx] = Math.max(-1, Math.min(1, srcR[i] * volScale));
          }
        }
        curSample += chunk;
      }
    } finally {
      call('surge_all_off', null, []);
      offlineBusy = false;
    }

    return { buffer: loopBuf, bpm: window.__tekno.getBpm(), steps: length };
  }

  async function applyLoadedProjectState(saved) {
    if (!saved || typeof saved !== 'object') return;
    if (Number.isFinite(saved.octave)) {
      st.octave = Math.max(0, Math.min(7, Math.round(saved.octave)));
      if (octValEl) octValEl.textContent = st.octave;
      octListeners.forEach((fn) => fn(st.octave));
    }
    ['vol', 'dly', 'rev'].forEach((k) => {
      if (Number.isFinite(saved[k])) {
        st[k] = Math.max(0, Math.min(100, Math.round(saved[k])));
        if (mixCtrls[k]) {
          mixCtrls[k].inp.value = String(st[k]);
          mixCtrls[k].span.textContent = st[k] + '%';
          if (outGain && dlySend && revSend) mixCtrls[k].fn(st[k]);
        }
      }
    });
    if (isNative) {
      if (nativeReady) sendNativeMix();
      if (nativeReady && selEl) {
        let targetIdx = -1;
        if (saved.presetName) {
          targetIdx = [...selEl.options].findIndex((o) => o.textContent === saved.presetName);
        }
        if (targetIdx < 0 && Number.isInteger(saved.presetIndex) && saved.presetIndex >= 0 && saved.presetIndex < selEl.options.length) {
          targetIdx = saved.presetIndex;
        }
        if (targetIdx >= 0) {
          selEl.value = String(targetIdx);
          await loadNativePatch(targetIdx);
        }
        if (saved.params && typeof saved.params === 'object') {
          knobEls.forEach(({ name, idx }) => {
            if (Number.isFinite(saved.params[name])) {
              const value01 = Math.max(0, Math.min(1, saved.params[name]));
              nativeParamValues[name] = value01;
              engine.send('surge.setParam', { name, index: idx, value01 });
            }
          });
        }
        syncKnobs();
      }
      return;
    }
    if (S && selEl) {
      let targetIdx = -1;
      if (saved.presetName) {
        targetIdx = [...selEl.options].findIndex((o) => o.textContent === saved.presetName);
      }
      if (targetIdx < 0 && Number.isInteger(saved.presetIndex) && saved.presetIndex >= 0 && saved.presetIndex < selEl.options.length) {
        targetIdx = saved.presetIndex;
      }
      if (targetIdx >= 0) {
        selEl.value = String(targetIdx);
        call('surge_all_off', null, []);
        call('surge_load_patch', null, [targetIdx]);
      }
      if (saved.params && typeof saved.params === 'object') {
        knobEls.forEach(({ name, idx }) => {
          if (Number.isFinite(saved.params[name])) {
            call('surge_set_param01', null, [idx, Math.max(0, Math.min(1, saved.params[name]))]);
          }
        });
      }
      syncKnobs();
    }
  }

  window.__surgeProject = {
    getState: () => {
      const ready = isNative ? nativeReady : Boolean(S);
      if (!ready || !selEl) {
        return {
          loaded: false,
          presetIndex: pendingProjectState ? pendingProjectState.presetIndex : null,
          presetName: pendingProjectState ? pendingProjectState.presetName : null,
          octave: st.octave,
          vol: st.vol,
          dly: st.dly,
          rev: st.rev,
          params: pendingProjectState && pendingProjectState.params ? { ...pendingProjectState.params } : {},
        };
      }
      const idx = Number(selEl.value);
      const opt = selEl.options[idx];
      const params = {};
      knobEls.forEach(({ name, idx: pIdx }) => {
        params[name] = isNative
          ? (Number.isFinite(nativeParamValues[name]) ? nativeParamValues[name] : 0.5)
          : call('surge_get_param01', 'number', [pIdx]);
      });
      return {
        loaded: true,
        presetIndex: idx,
        presetName: opt ? opt.textContent : '',
        octave: st.octave,
        vol: st.vol,
        dly: st.dly,
        rev: st.rev,
        params,
      };
    },
    applyState: (saved) => {
      if (!saved) {
        pendingProjectState = null;
        applyLoadedProjectState({ octave: 3, vol: 80, dly: 25, rev: 25 });
        return;
      }
      pendingProjectState = JSON.parse(JSON.stringify(saved));
      applyLoadedProjectState(pendingProjectState);
    },
  };

  window.__surgeSeq = {
    isReady: () => (isNative ? nativeReady : Boolean(S)),
    ensureBoot: () => boot(),
    renderLoopOffline,
    setOutputTarget: (target) => {
      externalTarget = target || null;
      if (outGain && dlySend && revSend) applyOutputRouting();
    },
    getMix: () => ({ vol: st.vol, dly: st.dly, rev: st.rev }),
    noteOn: (key, vel) => {
      const v = Math.max(1, Math.min(127, vel));
      if (isNative) { if (nativeReady) engine.send('surge.noteOn', { key, vel: v }); }
      else if (S) call('surge_note_on', null, [key, v]);
    },
    noteOff: (key) => {
      if (isNative) { if (nativeReady) engine.send('surge.noteOff', { key }); }
      else if (S) call('surge_note_off', null, [key]);
    },
    allOff: () => {
      if (isNative) { if (nativeReady) engine.send('surge.allOff', {}); }
      else if (S) call('surge_all_off', null, []);
    },
    getOctave: () => st.octave,
    setOctave: (oct) => {
      const next = Math.max(0, Math.min(7, Math.round(oct)));
      if (st.octave === next) return;
      st.octave = next;
      if (octValEl) octValEl.textContent = st.octave;
      sendNativeMix();
      octListeners.forEach((fn) => fn(st.octave));
    },
    onOctaveChange: (fn) => octListeners.add(fn),
  };
  window.__surgePanelClose = () => { body.hidden = true; rack.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); };
  toggle.addEventListener('click', () => {
    const open = body.hidden;
    body.hidden = !open; rack.classList.toggle('open', open); toggle.setAttribute('aria-expanded', String(open));
    if (open) { if (window.__webSynthClose) window.__webSynthClose(); boot().catch((err) => (status.textContent = 'error: ' + err.message)); }
  });
})();
