// Ableton-style Arrangement View — full-track timeline, live recorder & offline WAV export
(function () {
  const tekno = window.__tekno;
  const synthLoops = window.__synthLoops;
  const mount = document.getElementById('arrMount');
  if (!tekno || !mount) return;

  const STORAGE_KEY = 'tekno_arrangement_v1';
  const BAR_OPTIONS = [16, 32, 64, 128];

  const sectionEl = document.getElementById('arrSection');
  const toggleBtn = document.getElementById('arrToggle');
  const bodyEl = document.getElementById('arrBody');
  const summaryEl = document.getElementById('arrSummary');
  const badgeEl = document.getElementById('arrStatusBadge');

  function makeEmptyState(bars = 32) {
    return {
      bars,
      selectedDrumPat: 0,
      loopSong: false,
      drums: new Array(bars).fill(null),
      loops: {},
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

  function loadState() {
    const def = makeEmptyState(32);
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return def;
      const bars = BAR_OPTIONS.includes(raw.bars) ? raw.bars : 32;
      const drums = resizeArray(raw.drums, bars, null).map((v) =>
        Number.isInteger(v) && v >= 0 && v < 16 ? v : null,
      );
      const loops = {};
      if (raw.loops && typeof raw.loops === 'object') {
        for (const [id, arr] of Object.entries(raw.loops)) {
          loops[id] = resizeArray(arr, bars, 0).map((v) => (v ? 1 : 0));
        }
      }
      return {
        bars,
        selectedDrumPat: Number.isInteger(raw.selectedDrumPat) ? Math.max(0, raw.selectedDrumPat) : 0,
        loopSong: Boolean(raw.loopSong),
        drums,
        loops,
        trackMute: raw.trackMute && typeof raw.trackMute === 'object' ? raw.trackMute : {},
        trackSolo: raw.trackSolo && typeof raw.trackSolo === 'object' ? raw.trackSolo : {},
      };
    } catch (_) {
      return def;
    }
  }

  const arr = loadState();
  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
    } catch (_) {}
  }

  function getLoops() {
    return synthLoops ? synthLoops.getLoops() : [];
  }

  function ensureLoopLane(loopId) {
    if (!Array.isArray(arr.loops[loopId]) || arr.loops[loopId].length !== arr.bars) {
      arr.loops[loopId] = resizeArray(arr.loops[loopId], arr.bars, 0);
    }
    return arr.loops[loopId];
  }

  function getLastOccupiedBar() {
    let last = -1;
    for (let b = 0; b < arr.bars; b++) {
      if (arr.drums[b] !== null) last = Math.max(last, b);
    }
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
    const keys = ['drums', ...getLoops().map((l) => l.id)];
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

  // Build static shell inside mount
  mount.innerHTML = `
    <div class="arr-toolbar">
      <button type="button" class="btn-mini arr-btn-play">▶ PLAY SONG</button>
      <button type="button" class="btn-mini arr-btn-rew" title="Rewind to Bar 1">⏮</button>
      <button type="button" class="seg-btn arr-btn-loop" title="Loop full arrangement">LOOP</button>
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
  const recBtn = mount.querySelector('.arr-btn-rec');
  const exportBtn = mount.querySelector('.arr-btn-export');
  const lenGroup = mount.querySelector('.arr-len-group');
  const timecodeEl = mount.querySelector('#arrTimecode');
  const clearBtn = mount.querySelector('.arr-btn-clear');
  const paletteEl = mount.querySelector('#arrPalette');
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
  let paintMode = null; // null | { kind: 'drum'|'loop', loopId?, val }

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
  }

  function makeTrackHeader(laneKey, titleHtml, subText) {
    const head = document.createElement('div');
    head.className = 'arr-track-head';
    head.innerHTML = `
      <div class="arr-track-title">${titleHtml}${subText ? `<span class="arr-track-sub">${subText}</span>` : ''}</div>
      <div class="ms-btns">
        <button type="button" class="tiny-btn ${arr.trackMute[laneKey] ? 'mute-on' : ''}" data-m title="Mute Track">M</button>
        <button type="button" class="tiny-btn ${arr.trackSolo[laneKey] ? 'solo-on' : ''}" data-s title="Solo Track">S</button>
      </div>
    `;
    head.querySelector('[data-m]').addEventListener('click', (e) => {
      arr.trackMute[laneKey] = !arr.trackMute[laneKey];
      e.currentTarget.classList.toggle('mute-on', Boolean(arr.trackMute[laneKey]));
      saveState();
    });
    head.querySelector('[data-s]').addEventListener('click', (e) => {
      arr.trackSolo[laneKey] = !arr.trackSolo[laneKey];
      e.currentTarget.classList.toggle('solo-on', Boolean(arr.trackSolo[laneKey]));
      saveState();
    });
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
    if (val !== null) {
      cell.classList.add('has-clip', `pat-c${val % 7}`);
      if (prev !== val) {
        cell.classList.add('clip-start');
        cell.textContent = shortPatName(bank[val] && bank[val].name, val);
      } else {
        cell.classList.add('clip-cont');
      }
      if (next !== val) cell.classList.add('clip-end');
    }
  }

  function applyLoopCell(cell, bar, lane, loop) {
    const val = lane[bar];
    const prev = bar > 0 ? lane[bar - 1] : 0;
    const next = bar < arr.bars - 1 ? lane[bar + 1] : 0;
    cell.className =
      'arr-cell' +
      (bar % 4 === 0 ? ' phrase-start' : '') +
      (Math.floor(bar / 4) % 2 === 1 ? ' phrase-alt' : '');
    cell.textContent = '';
    if (val) {
      cell.classList.add('has-clip', loop.source === 'surge' ? 'loop-c-surge' : 'loop-c-simple');
      if (!prev) {
        cell.classList.add('clip-start');
        cell.textContent = loop.name.slice(0, 8);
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

  function refreshLoopRowVisuals(loop) {
    const lane = ensureLoopLane(loop.id);
    gridEl.querySelectorAll(`.arr-cell[data-lane="${loop.id}"]`).forEach((cell) => {
      applyLoopCell(cell, Number(cell.dataset.bar), lane, loop);
    });
  }

  function highlightBarPlayhead(barIdx) {
    gridEl.querySelectorAll('.arr-playhead').forEach((el) => el.classList.remove('arr-playhead'));
    if (barIdx === null || barIdx < 0 || barIdx >= arr.bars) return;
    gridEl.querySelectorAll(`[data-bar="${barIdx}"]`).forEach((el) => el.classList.add('arr-playhead'));
  }

  function renderGrid() {
    const bank = tekno.getBank();
    const loops = getLoops();
    gridEl.style.setProperty('--arr-bars', String(arr.bars));
    gridEl.innerHTML = '';

    // Bar Ruler Row
    const corner = document.createElement('div');
    corner.className = 'arr-track-head arr-corner';
    corner.textContent = 'TRACK / BAR';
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
    gridEl.appendChild(makeTrackHeader('drums', '<span class="group-dot arr-dot-drums"></span><span>DRUMS</span>', 'Bank'));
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

    // Frozen Synth Loop Rows
    if (loops.length === 0) {
      const emptyHead = document.createElement('div');
      emptyHead.className = 'arr-track-head arr-hint-head';
      emptyHead.innerHTML = '<span class="arr-track-sub">No synth loops yet</span>';
      gridEl.appendChild(emptyHead);

      const hintBar = document.createElement('div');
      hintBar.className = 'arr-hint-span';
      hintBar.textContent = 'Record a melody with SAVE LOOP in Simple Synth or Surge XT to arrange it on its own lane here.';
      gridEl.appendChild(hintBar);
    } else {
      loops.forEach((loop) => {
        const lane = ensureLoopLane(loop.id);
        const dotCls = loop.source === 'surge' ? 'arr-dot-surge' : 'arr-dot-simple';
        gridEl.appendChild(
          makeTrackHeader(loop.id, `<span class="group-dot ${dotCls}"></span><span>${loop.name}</span>`, `${loop.steps}st`),
        );

        for (let b = 0; b < arr.bars; b++) {
          const cell = document.createElement('div');
          cell.dataset.lane = loop.id;
          cell.dataset.bar = String(b);
          applyLoopCell(cell, b, lane, loop);

          cell.addEventListener('mousedown', (e) => {
            e.preventDefault();
            if (e.button === 2 || e.shiftKey) {
              paintMode = { kind: 'loop', loopId: loop.id, val: 0 };
            } else {
              paintMode = { kind: 'loop', loopId: loop.id, val: lane[b] ? 0 : 1 };
            }
            lane[b] = paintMode.val;
            refreshLoopRowVisuals(loop);
            saveState();
          });

          cell.addEventListener('mouseenter', () => {
            if (!paintMode || paintMode.kind !== 'loop' || paintMode.loopId !== loop.id) return;
            lane[b] = paintMode.val;
            refreshLoopRowVisuals(loop);
          });

          cell.addEventListener('contextmenu', (e) => e.preventDefault());
          gridEl.appendChild(cell);
        }
      });
    }
  }

  document.addEventListener('mouseup', () => {
    if (paintMode) {
      paintMode = null;
      saveState();
    }
  });

  function consecutiveDrumRun(bar, patIdx) {
    let run = 0;
    for (let i = bar - 1; i >= 0 && arr.drums[i] === patIdx; i--) run += 1;
    return run;
  }

  function consecutiveLoopRun(lane, bar) {
    let run = 0;
    for (let i = bar - 1; i >= 0 && lane[i]; i--) run += 1;
    return run;
  }

  function scheduleArrStep(stepIdx, time) {
    const ctx = tekno.ctx();
    const bar = Math.floor(stepIdx / 16);
    const stepInBar = stepIdx % 16;
    const bpm = tekno.getBpm();

    // Drums
    if (isLaneAudible('drums') && arr.drums[bar] !== null && arr.drums[bar] !== undefined) {
      const patIdx = arr.drums[bar];
      const patStep = tekno.getStepsLen() === 32 ? (consecutiveDrumRun(bar, patIdx) % 2) * 16 + stepInBar : stepInBar;
      tekno.triggerDrumPatternStep(patIdx, patStep, time);
    }

    // Synth Loops
    getLoops().forEach((loop) => {
      const lane = ensureLoopLane(loop.id);
      const active = isLaneAudible(loop.id) && Boolean(lane[bar]);
      if (!active) {
        if (stepInBar === 0 && synthLoops) synthLoops.stopLoop(loop.id, time);
        return;
      }
      if (loop.steps === 8) {
        if (stepInBar === 0 || stepInBar === 8) synthLoops.triggerLoopAt(loop, time, bpm);
      } else if (loop.steps === 16) {
        if (stepInBar === 0) synthLoops.triggerLoopAt(loop, time, bpm);
      } else if (loop.steps === 32) {
        if (stepInBar === 0 && consecutiveLoopRun(lane, bar) % 2 === 0) {
          synthLoops.triggerLoopAt(loop, time, bpm);
        }
      }
    });

    if (stepInBar === 0 && ctx) {
      const delayMs = Math.max(0, (time - ctx.currentTime) * 1000);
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

  function stopArrangement() {
    clearInterval(arrTimer);
    arrTimer = null;
    clearTimeout(recTailTimer);
    recTailTimer = null;
    const wasPlaying = isArrPlaying;
    isArrPlaying = false;
    if (synthLoops) synthLoops.stopAll();
    if (isArrRecording) finishLiveRecording();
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
    arrNextTime = tekno.ctx().currentTime + 0.04;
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
      const sr = 48000;
      const totalSteps = endBar * 16;
      let trackDur = 0;
      for (let s = 0; s < totalSteps; s++) trackDur += tekno.stepDuration(s);
      const tailSec = 2.0;

      const off = new OfflineAudioContext(2, Math.ceil((trackDur + tailSec) * sr), sr);
      const nodes = tekno.buildOfflineMasterBus(off);

      const loops = getLoops();
      let t = 0;
      for (let s = 0; s < totalSteps; s++) {
        const bar = Math.floor(s / 16);
        const stepInBar = s % 16;
        const dur = tekno.stepDuration(s);

        // Schedule Drums
        if (isLaneAudible('drums') && arr.drums[bar] !== null && arr.drums[bar] !== undefined) {
          const patIdx = arr.drums[bar];
          const patStep = tekno.getStepsLen() === 32 ? (consecutiveDrumRun(bar, patIdx) % 2) * 16 + stepInBar : stepInBar;
          tekno.triggerDrumPatternStep(patIdx, patStep, t, off, nodes);
        }

        // Schedule Synth Loops
        loops.forEach((loop) => {
          const lane = ensureLoopLane(loop.id);
          if (!isLaneAudible(loop.id) || !lane[bar]) return;

          if (loop.steps === 8 && (stepInBar === 0 || stepInBar === 8)) {
            let clipDur = 0;
            for (let k = 0; k < 8 && s + k < totalSteps; k++) clipDur += tekno.stepDuration(s + k);
            synthLoops.scheduleLoopClipOffline(loop, off, nodes, t, bpm, clipDur);
          } else if (loop.steps === 16 && stepInBar === 0) {
            let clipDur = 0;
            for (let k = 0; k < 16 && s + k < totalSteps; k++) clipDur += tekno.stepDuration(s + k);
            synthLoops.scheduleLoopClipOffline(loop, off, nodes, t, bpm, clipDur);
          } else if (loop.steps === 32 && stepInBar === 0 && consecutiveLoopRun(lane, bar) % 2 === 0) {
            let clipDur = 0;
            const span = Math.min(32, totalSteps - s);
            const activeSpan = bar + 1 < endBar && lane[bar + 1] ? span : Math.min(16, totalSteps - s);
            for (let k = 0; k < activeSpan; k++) clipDur += tekno.stepDuration(s + k);
            synthLoops.scheduleLoopClipOffline(loop, off, nodes, t, bpm, clipDur);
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

  // Event bindings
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
    updateSummaryAndTimecode(0);
    highlightBarPlayhead(isArrPlaying ? 0 : null);
  });

  loopBtn.addEventListener('click', () => {
    arr.loopSong = !arr.loopSong;
    syncToolbarUI();
    saveState();
  });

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
    for (const id of Object.keys(arr.loops)) {
      arr.loops[id] = new Array(arr.bars).fill(0);
    }
    arrStep = 0;
    saveState();
    updateSummaryAndTimecode(0);
    renderGrid();
  });

  tekno.onBeforePlay(() => stopArrangement());
  if (tekno.onBpmChange) tekno.onBpmChange(() => updateSummaryAndTimecode());
  if (synthLoops && synthLoops.onChange) synthLoops.onChange(() => renderGrid());

  renderPalette();
  renderGrid();
  syncToolbarUI();
  updateSummaryAndTimecode(0);

  function applyState(raw) {
    stopArrangement();
    const base = makeEmptyState(32);
    if (raw && typeof raw === 'object') {
      base.bars = BAR_OPTIONS.includes(raw.bars) ? raw.bars : 32;
      base.selectedDrumPat = Number.isInteger(raw.selectedDrumPat) ? Math.max(0, raw.selectedDrumPat) : 0;
      base.loopSong = Boolean(raw.loopSong);
      base.drums = resizeArray(raw.drums, base.bars, null).map((v) =>
        Number.isInteger(v) && v >= 0 && v < 16 ? v : null,
      );
      base.loops = {};
      if (raw.loops && typeof raw.loops === 'object') {
        for (const [id, lane] of Object.entries(raw.loops)) {
          base.loops[id] = resizeArray(lane, base.bars, 0).map((v) => (v ? 1 : 0));
        }
      }
      base.trackMute = raw.trackMute && typeof raw.trackMute === 'object' ? { ...raw.trackMute } : {};
      base.trackSolo = raw.trackSolo && typeof raw.trackSolo === 'object' ? { ...raw.trackSolo } : {};
    }
    Object.assign(arr, base);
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
    getState: () => arr,
    applyState,
    reset: () => applyState(makeEmptyState(32)),
  };
})();
