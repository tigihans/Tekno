// Melodic piano-roll step sequencers for Simple Synth & Surge XT
(function () {
  const tekno = window.__tekno;
  if (!tekno) return;

  const STORAGE_KEY = 'tekno_synth_seq_v1';
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const BLACK_SEMIS = new Set([1, 3, 6, 8, 10]);
  const NUM_ROWS = 13; // semi 12 down to 0
  const MAX_STEPS = 32;

  function emptyGrid() {
    return Array.from({ length: NUM_ROWS }, () => new Array(MAX_STEPS).fill(0));
  }

  function cloneGrid(grid) {
    return grid.map((row) => row.slice(0, MAX_STEPS));
  }

  function normalizeGrid(rawGrid) {
    const out = emptyGrid();
    if (!Array.isArray(rawGrid)) return out;
    for (let r = 0; r < NUM_ROWS; r++) {
      const srcRow = rawGrid[r];
      if (!Array.isArray(srcRow)) continue;
      for (let s = 0; s < MAX_STEPS; s++) {
        const v = Number(srcRow[s]);
        out[r][s] = v === 1 || v === 2 ? v : 0;
      }
    }
    return out;
  }

  function defaultSeqState() {
    return {
      enabled: false,
      length: 16,
      page: 0,
      gate: 65,
      grid: emptyGrid(),
      activeSavedId: null,
      saved: [],
    };
  }

  function normalizeSeqState(raw) {
    const base = defaultSeqState();
    if (!raw || typeof raw !== 'object') return base;
    base.enabled = Boolean(raw.enabled);
    base.length = [8, 16, 32].includes(raw.length) ? raw.length : 16;
    base.page = raw.length === 32 && raw.page === 1 ? 1 : 0;
    base.gate = Number.isFinite(raw.gate) ? Math.max(20, Math.min(95, Math.round(raw.gate))) : 65;
    base.grid = normalizeGrid(raw.grid);
    if (Array.isArray(raw.saved)) {
      base.saved = raw.saved
        .filter((item) => item && typeof item === 'object' && typeof item.id === 'string')
        .map((item) => ({
          id: item.id,
          name: typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 24) : 'Seq',
          length: [8, 16, 32].includes(item.length) ? item.length : 16,
          gate: Number.isFinite(item.gate) ? Math.max(20, Math.min(95, Math.round(item.gate))) : 65,
          octave: Number.isFinite(item.octave) ? Math.round(item.octave) : null,
          grid: normalizeGrid(item.grid),
        }));
    }
    base.activeSavedId =
      typeof raw.activeSavedId === 'string' && base.saved.some((p) => p.id === raw.activeSavedId)
        ? raw.activeSavedId
        : null;
    return base;
  }

  function loadAllState() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return {
        simple: normalizeSeqState(parsed.simple),
        surge: normalizeSeqState(parsed.surge),
      };
    } catch (_) {
      return { simple: defaultSeqState(), surge: defaultSeqState() };
    }
  }

  const allState = loadAllState();
  function saveAllState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(allState));
    } catch (_) {}
  }

  function hasAnyNote(seq) {
    return seq.grid.some((row) => row.some((v) => v > 0));
  }

  function formatNoteName(octave, semi) {
    const oct = octave + Math.floor(semi / 12);
    return `${NOTE_NAMES[semi % 12]}${oct}`;
  }

  function createSynthSequencer({ id, slotEl, badgeEl, backend }) {
    if (!slotEl || !backend) return null;
    const seq = allState[id];
    const rowLabels = {};
    let isPainting = false;
    let paintVal = 1;

    const root = document.createElement('div');
    root.className = 'synth-seq';
    slotEl.appendChild(root);

    // Toolbar
    const bar = document.createElement('div');
    bar.className = 'sseq-bar';
    bar.innerHTML = `
      <span class="sseq-title">MELODY SEQUENCER</span>
      <button type="button" class="seg-btn sseq-toggle"></button>
      <div class="seg-group sseq-len" title="Sequence loop length">
        <button type="button" class="seg-btn" data-len="8">8</button>
        <button type="button" class="seg-btn" data-len="16">16</button>
        <button type="button" class="seg-btn" data-len="32">32</button>
      </div>
      <div class="seg-group sseq-page" title="Bar page (1–16 / 17–32)">
        <button type="button" class="seg-btn" data-page="0">A (1–16)</button>
        <button type="button" class="seg-btn" data-page="1">B (17–32)</button>
      </div>
      <label class="sseq-gate">GATE <span></span><input type="range" min="20" max="95" step="1" /></label>
      <input type="text" class="sseq-name-input" placeholder="Pattern name…" maxlength="24" />
      <button type="button" class="btn-mini sseq-save" title="Save current synth sequence">SAVE</button>
      <button type="button" class="btn-mini sseq-new" title="Start a new blank sequence">+ NEW</button>
      <button type="button" class="btn-mini sseq-clear">CLEAR</button>
    `;
    root.appendChild(bar);

    const toggleBtn = bar.querySelector('.sseq-toggle');
    const lenWrap = bar.querySelector('.sseq-len');
    const pageWrap = bar.querySelector('.sseq-page');
    const gateInput = bar.querySelector('.sseq-gate input');
    const gateValEl = bar.querySelector('.sseq-gate span');
    const nameInput = bar.querySelector('.sseq-name-input');
    const saveBtn = bar.querySelector('.sseq-save');
    const newBtn = bar.querySelector('.sseq-new');
    const clearBtn = bar.querySelector('.sseq-clear');

    const bankEl = document.createElement('div');
    bankEl.className = 'sseq-bank';
    bankEl.innerHTML = '<span class="sseq-bank-label">SAVED</span><div class="sseq-slots"></div>';
    root.appendChild(bankEl);
    const slotsEl = bankEl.querySelector('.sseq-slots');

    const rulerEl = document.createElement('div');
    rulerEl.className = 'sseq-ruler';
    root.appendChild(rulerEl);

    const gridEl = document.createElement('div');
    gridEl.className = 'sseq-grid';
    root.appendChild(gridEl);

    function syncToggleUI() {
      toggleBtn.textContent = seq.enabled ? 'SEQ ON' : 'SEQ OFF';
      toggleBtn.classList.toggle('active', seq.enabled);
      if (badgeEl) badgeEl.hidden = !seq.enabled;
    }

    function syncControlsUI() {
      syncToggleUI();
      lenWrap.querySelectorAll('[data-len]').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.len) === seq.length);
      });
      pageWrap.hidden = seq.length !== 32;
      pageWrap.querySelectorAll('[data-page]').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.page) === seq.page);
      });
      gateInput.value = String(seq.gate);
      gateValEl.textContent = `${seq.gate}%`;
    }

    function updateNoteLabels() {
      const oct = backend.getOctave();
      for (let semi = 0; semi < NUM_ROWS; semi++) {
        if (rowLabels[semi]) rowLabels[semi].textContent = formatNoteName(oct, semi);
      }
    }

    function nextAutoName() {
      const used = new Set(seq.saved.map((p) => p.name));
      let n = 1;
      while (used.has(`M${n}`)) n += 1;
      return `M${n}`;
    }

    function renderSavedBank() {
      slotsEl.innerHTML = '';
      if (seq.saved.length === 0) {
        const empty = document.createElement('span');
        empty.className = 'sseq-empty';
        empty.textContent = 'Draw a melody and click SAVE';
        slotsEl.appendChild(empty);
        return;
      }
      seq.saved.forEach((pat) => {
        const wrap = document.createElement('div');
        wrap.className = 'sseq-pat-wrap';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pat-btn sseq-pat-btn' + (pat.id === seq.activeSavedId ? ' active' : '');
        btn.textContent = pat.name;
        btn.title = `Load ${pat.name} (${pat.length} steps)`;
        btn.addEventListener('click', () => {
          backend.stopAll();
          seq.grid = cloneGrid(pat.grid);
          seq.length = pat.length;
          seq.page = 0;
          seq.gate = pat.gate;
          seq.activeSavedId = pat.id;
          if (Number.isFinite(pat.octave) && backend.setOctave) {
            backend.setOctave(pat.octave);
          }
          if (hasAnyNote(seq)) seq.enabled = true;
          syncControlsUI();
          renderGrid();
          renderSavedBank();
          saveAllState();
        });

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'sseq-pat-del';
        del.textContent = '×';
        del.title = `Delete ${pat.name}`;
        del.addEventListener('click', () => {
          seq.saved = seq.saved.filter((item) => item.id !== pat.id);
          if (seq.activeSavedId === pat.id) seq.activeSavedId = null;
          renderSavedBank();
          saveAllState();
        });

        wrap.appendChild(btn);
        wrap.appendChild(del);
        slotsEl.appendChild(wrap);
      });
    }

    function saveCurrentSequence() {
      const custom = nameInput.value.trim().slice(0, 24);
      const name = custom || nextAutoName();
      const entry = {
        id: 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        name,
        length: seq.length,
        gate: seq.gate,
        octave: backend.getOctave(),
        grid: cloneGrid(seq.grid),
      };
      seq.saved.push(entry);
      seq.activeSavedId = entry.id;
      nameInput.value = '';
      renderSavedBank();
      saveAllState();
    }

    function renderGrid() {
      const cols = seq.length === 8 ? 8 : 16;
      const pageOffset = seq.length === 32 ? seq.page * 16 : 0;
      root.style.setProperty('--sseq-cols', String(cols));

      rulerEl.innerHTML = '';
      const spacer = document.createElement('div');
      spacer.className = 'sseq-ruler-spacer';
      rulerEl.appendChild(spacer);
      for (let col = 0; col < cols; col++) {
        const rn = document.createElement('div');
        rn.className = 'sseq-rnum' + (col % 4 === 0 ? ' downbeat' : '');
        rn.dataset.col = String(col);
        rn.textContent = String(pageOffset + col + 1);
        rulerEl.appendChild(rn);
      }

      gridEl.innerHTML = '';
      const oct = backend.getOctave();
      for (let semi = NUM_ROWS - 1; semi >= 0; semi--) {
        const isBlack = BLACK_SEMIS.has(semi % 12);
        const lbl = document.createElement('button');
        lbl.type = 'button';
        lbl.className = 'sseq-note-lbl' + (isBlack ? ' is-black' : '');
        lbl.textContent = formatNoteName(oct, semi);
        lbl.title = `Audition ${formatNoteName(oct, semi)}`;
        lbl.addEventListener('click', () => backend.audition(semi));
        rowLabels[semi] = lbl;
        gridEl.appendChild(lbl);

        for (let col = 0; col < cols; col++) {
          const stepIdx = pageOffset + col;
          const cell = document.createElement('div');
          cell.className =
            'sseq-cell' +
            (isBlack ? ' is-black' : '') +
            (Math.floor(col / 4) % 2 === 1 ? ' beat-group' : '');
          cell.dataset.semi = String(semi);
          cell.dataset.col = String(col);

          const v = seq.grid[semi][stepIdx];
          if (v > 0) cell.classList.add(`v${v}`);

          cell.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const cur = seq.grid[semi][stepIdx];
            if (e.button === 2 || e.shiftKey) {
              const next = cur === 0 ? 2 : cur === 2 ? 1 : 0;
              setCell(semi, stepIdx, next, cell, next > 0);
              return;
            }
            isPainting = true;
            paintVal = cur > 0 ? 0 : 1;
            setCell(semi, stepIdx, paintVal, cell, paintVal > 0);
          });

          cell.addEventListener('mouseenter', () => {
            if (!isPainting) return;
            setCell(semi, stepIdx, paintVal, cell, false);
          });

          cell.addEventListener('contextmenu', (e) => e.preventDefault());
          gridEl.appendChild(cell);
        }
      }
    }

    function setCell(semi, stepIdx, val, cellEl, shouldAudition) {
      const wasEmpty = !hasAnyNote(seq);
      seq.grid[semi][stepIdx] = val;
      if (seq.activeSavedId !== null) {
        seq.activeSavedId = null;
        renderSavedBank();
      }
      cellEl.classList.remove('v1', 'v2');
      if (val > 0) {
        cellEl.classList.add(`v${val}`);
        if (wasEmpty && !seq.enabled) {
          seq.enabled = true;
          syncToggleUI();
        }
        if (shouldAudition) backend.audition(semi);
      }
      saveAllState();
    }

    document.addEventListener('mouseup', () => {
      if (isPainting) {
        isPainting = false;
        saveAllState();
      }
    });

    toggleBtn.addEventListener('click', () => {
      seq.enabled = !seq.enabled;
      if (!seq.enabled) backend.stopAll();
      syncToggleUI();
      saveAllState();
    });

    lenWrap.querySelectorAll('[data-len]').forEach((btn) => {
      btn.addEventListener('click', () => {
        seq.length = Number(btn.dataset.len);
        if (seq.length !== 32) seq.page = 0;
        syncControlsUI();
        renderGrid();
        saveAllState();
      });
    });

    pageWrap.querySelectorAll('[data-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        seq.page = Number(btn.dataset.page);
        syncControlsUI();
        renderGrid();
        saveAllState();
      });
    });

    gateInput.addEventListener('input', () => {
      seq.gate = Number(gateInput.value);
      gateValEl.textContent = `${seq.gate}%`;
      saveAllState();
    });

    saveBtn.addEventListener('click', saveCurrentSequence);
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveCurrentSequence();
      }
    });

    newBtn.addEventListener('click', () => {
      seq.grid = emptyGrid();
      seq.activeSavedId = null;
      backend.stopAll();
      renderGrid();
      renderSavedBank();
      saveAllState();
    });

    clearBtn.addEventListener('click', () => {
      seq.grid = emptyGrid();
      seq.activeSavedId = null;
      backend.stopAll();
      renderGrid();
      renderSavedBank();
      saveAllState();
    });

    backend.onOctaveChange(updateNoteLabels);

    tekno.onStep((stepIdx, time, stepDur) => {
      if (!seq.enabled) return;
      const s = stepIdx % seq.length;
      const gateSec = stepDur * (seq.gate / 100);
      for (let semi = 0; semi < NUM_ROWS; semi++) {
        const v = seq.grid[semi][s];
        if (v > 0) backend.playStep(semi, time, gateSec, v);
      }
    });

    tekno.onStop(() => {
      backend.stopAll();
    });

    tekno.onPlayhead((stepIdx) => {
      root.querySelectorAll('.playhead').forEach((el) => el.classList.remove('playhead'));
      if (stepIdx === null || !seq.enabled) return;
      const s = stepIdx % seq.length;
      const pageOffset = seq.length === 32 ? seq.page * 16 : 0;
      const cols = seq.length === 8 ? 8 : 16;
      const col = s - pageOffset;
      if (col < 0 || col >= cols) return;
      const r = rulerEl.querySelector(`.sseq-rnum[data-col="${col}"]`);
      if (r) r.classList.add('playhead');
      gridEl.querySelectorAll(`.sseq-cell[data-col="${col}"]`).forEach((c) => c.classList.add('playhead'));
    });

    syncControlsUI();
    renderSavedBank();
    renderGrid();

    return { state: seq, renderGrid, renderSavedBank };
  }

  // Simple Synth backend
  if (tekno.synth) {
    createSynthSequencer({
      id: 'simple',
      slotEl: document.getElementById('synthSeqSlot'),
      badgeEl: document.getElementById('synthSeqBadge'),
      backend: {
        getOctave: () => tekno.synth.getOctave(),
        setOctave: (oct) => tekno.synth.setOctave(oct),
        onOctaveChange: (fn) => tekno.synth.onOctaveChange(fn),
        audition: (semi) => tekno.synth.audition(semi),
        playStep: (semi, time, gateSec, v) => {
          tekno.synth.playScheduled(semi, time, gateSec, v === 2 ? 1.15 : 0.85);
        },
        stopAll: () => tekno.synth.stopAll(),
      },
    });
  }

  // Surge XT backend
  const surge = window.__surgeSeq;
  if (surge) {
    const surgeTimers = new Map(); // midiKey -> { onTimer, offTimer }
    const standaloneOffTimers = new Set();

    function clearSurgeKey(midiKey) {
      const entry = surgeTimers.get(midiKey);
      if (!entry) return;
      clearTimeout(entry.onTimer);
      clearTimeout(entry.offTimer);
      surgeTimers.delete(midiKey);
    }

    function stopAllSurge() {
      for (const midiKey of surgeTimers.keys()) clearSurgeKey(midiKey);
      standaloneOffTimers.forEach((t) => clearTimeout(t));
      standaloneOffTimers.clear();
      surge.allOff();
    }

    createSynthSequencer({
      id: 'surge',
      slotEl: document.getElementById('surgeSeqSlot'),
      badgeEl: document.getElementById('surgeSeqBadge'),
      backend: {
        getOctave: () => surge.getOctave(),
        setOctave: (oct) => surge.setOctave(oct),
        onOctaveChange: (fn) => surge.onOctaveChange(fn),
        audition: async (semi) => {
          await surge.ensureBoot();
          const key = 12 * (surge.getOctave() + 1) + semi;
          surge.noteOff(key);
          surge.noteOn(key, 100);
          const t = setTimeout(() => {
            standaloneOffTimers.delete(t);
            surge.noteOff(key);
          }, 180);
          standaloneOffTimers.add(t);
        },
        playStep: (semi, time, gateSec, v) => {
          if (!surge.isReady()) {
            surge.ensureBoot().catch(() => {});
            return;
          }
          const ctx = tekno.ctx();
          const now = ctx ? ctx.currentTime : 0;
          const onDelayMs = Math.max(0, (time - now) * 1000);
          const gateMs = Math.max(25, gateSec * 1000);
          const midiKey = 12 * (surge.getOctave() + 1) + semi;
          const vel = v === 2 ? 120 : 92;

          clearSurgeKey(midiKey);
          const entry = { onTimer: null, offTimer: null };
          entry.onTimer = setTimeout(() => {
            surge.noteOff(midiKey);
            surge.noteOn(midiKey, vel);
          }, onDelayMs);
          entry.offTimer = setTimeout(() => {
            surgeTimers.delete(midiKey);
            surge.noteOff(midiKey);
          }, onDelayMs + gateMs);
          surgeTimers.set(midiKey, entry);
        },
        stopAll: stopAllSurge,
      },
    });
  }
})();
