// Live Mic / Audio Input Recorder — capture raw audio into Drum Pads, Loops, or WAV
(function () {
  const tekno = window.__tekno;
  if (!tekno) return;
  const engine = window.__teknoEngine;
  const isNative = Boolean(engine && engine.isNative);

  const openBtn = document.getElementById('openRecBtn');
  const modal = document.getElementById('recModal');
  const closeBtn = document.getElementById('recClose');
  const mount = document.getElementById('recMount');
  if (!openBtn || !modal || !mount) return;

  mount.innerHTML = `
    <div class="rec-panel">
      <div class="rec-row">
        <label class="rec-field">
          <span>INPUT DEVICE</span>
          <div class="rec-dev-wrap">
            <select id="recDeviceSelect" class="rec-select"></select>
            <button type="button" class="btn-mini" id="recRefreshDevs" title="Refresh audio input devices">↻</button>
          </div>
        </label>
        <label class="rec-field rec-name-field">
          <span>TAKE NAME</span>
          <input type="text" id="recNameInput" class="rec-input" value="Mic Take" maxlength="32" spellcheck="false" />
        </label>
        <label class="rec-field">
          <span>DRUM GROUP</span>
          <select id="recGroupSelect" class="rec-select">
            <option value="perc">PERC</option>
            <option value="kick">KICK</option>
            <option value="hat">HAT</option>
            <option value="click">CLICK</option>
          </select>
        </label>
      </div>

      <div class="rec-meter-row">
        <button type="button" class="btn-rec-start" id="recToggleBtn">● REC</button>
        <span class="rec-timer" id="recTimer">00:00.0</span>
        <div class="rec-meter-track" title="Live input level">
          <div class="rec-meter-fill" id="recMeterFill"></div>
        </div>
        <span class="rec-clip" id="recClipBadge" hidden>CLIP</span>
        <label class="rec-chk" title="Hear input through speakers/headphones while armed">
          <input type="checkbox" id="recMonitorChk" /> MONITOR
        </label>
      </div>

      <canvas class="rec-wave" id="recWaveCanvas" width="760" height="84"></canvas>

      <div class="rec-actions">
        <button type="button" class="btn-action" id="recPlayBtn" disabled>▶ PLAY TAKE</button>
        <label class="rec-chk" title="Trim leading/trailing silence on export">
          <input type="checkbox" id="recTrimChk" checked /> AUTO-TRIM
        </label>
        <label class="rec-chk" title="Normalize peak to -1 dBFS on export">
          <input type="checkbox" id="recNormChk" checked /> NORMALIZE -1 dBFS
        </label>
        <div class="rec-export-btns">
          <button type="button" class="btn-collect" id="recToPadBtn" disabled>→ DRUM PAD</button>
          <button type="button" class="btn-action" id="recToLoopBtn" disabled>→ SYNTH LOOP</button>
          <button type="button" class="btn-export" id="recToWavBtn" disabled>⬇ WAV</button>
        </div>
      </div>
      <div class="rec-hint" id="recHint">Select an input (built-in mic, iPhone Continuity Mic, or USB audio interface) and press ● REC.</div>
    </div>
  `;

  const devSelect = document.getElementById('recDeviceSelect');
  const refreshBtn = document.getElementById('recRefreshDevs');
  const nameInput = document.getElementById('recNameInput');
  const groupSelect = document.getElementById('recGroupSelect');
  const recBtn = document.getElementById('recToggleBtn');
  const timerEl = document.getElementById('recTimer');
  const meterFill = document.getElementById('recMeterFill');
  const clipBadge = document.getElementById('recClipBadge');
  const monitorChk = document.getElementById('recMonitorChk');
  const waveCanvas = document.getElementById('recWaveCanvas');
  const playBtn = document.getElementById('recPlayBtn');
  const trimChk = document.getElementById('recTrimChk');
  const normChk = document.getElementById('recNormChk');
  const toPadBtn = document.getElementById('recToPadBtn');
  const toLoopBtn = document.getElementById('recToLoopBtn');
  const toWavBtn = document.getElementById('recToWavBtn');
  const hintEl = document.getElementById('recHint');

  let mediaStream = null;
  let streamSrc = null;
  let analyser = null;
  let procNode = null;
  let silentGain = null;
  let monitorGain = null;
  let meterRaf = null;
  let isRecording = false;
  let recStartMs = 0;
  let recChunks = [];
  let recordedBuffer = null;
  let previewSrc = null;
  let previewAudio = null;
  let previewAudioUrl = null;
  let nativeArmed = false;
  let clipTimer = null;

  function updateMeterUI(peak, clip, elapsedSec) {
    const pct = Math.min(100, Math.round(Math.pow(Math.max(0, peak), 0.55) * 100));
    meterFill.style.width = pct + '%';
    meterFill.classList.toggle('hot', peak > 0.78);
    if (clip || peak >= 0.98) {
      clipBadge.hidden = false;
      if (clipTimer) clearTimeout(clipTimer);
      clipTimer = setTimeout(() => { clipBadge.hidden = true; }, 900);
    }
    if (isRecording) {
      const sec = Number.isFinite(elapsedSec) ? elapsedSec : (performance.now() - recStartMs) / 1000;
      const m = String(Math.floor(sec / 60)).padStart(2, '0');
      const s = (sec % 60).toFixed(1).padStart(4, '0');
      timerEl.textContent = `${m}:${s}`;
    }
  }

  if (isNative) {
    engine.on('recorderMeter', (ev) => {
      if (modal.hidden) return;
      updateMeterUI(ev.peak || 0, Boolean(ev.clip), ev.elapsedSec);
    });
  }

  function setHint(msg) {
    hintEl.textContent = msg;
  }

  async function refreshDevices() {
    const prev = devSelect.value;
    if (isNative) {
      try {
        const res = await engine.invoke('recorder.listDevices', {});
        const inputs = Array.isArray(res.devices) ? res.devices : [];
        devSelect.innerHTML = '';
        if (inputs.length === 0) {
          const opt = document.createElement('option');
          opt.value = '';
          opt.textContent = 'Default Microphone';
          devSelect.appendChild(opt);
          return;
        }
        inputs.forEach((d, idx) => {
          const opt = document.createElement('option');
          opt.value = d.id || '';
          opt.textContent = d.label || `Audio Input ${idx + 1}`;
          devSelect.appendChild(opt);
        });
        if (prev && inputs.some((d) => (d.id || '') === prev)) {
          devSelect.value = prev;
        }
      } catch (err) {
        setHint('Audio input list error: ' + err.message);
      }
      return;
    }
    if (!navigator.mediaDevices?.enumerateDevices) {
      setHint('Audio input not supported in this browser/context.');
      return;
    }
    const devs = await navigator.mediaDevices.enumerateDevices();
    const inputs = devs.filter((d) => d.kind === 'audioinput');
    devSelect.innerHTML = '';
    if (inputs.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Default Microphone (grant permission on REC)';
      devSelect.appendChild(opt);
      return;
    }
    inputs.forEach((d, idx) => {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || `Audio Input ${idx + 1}`;
      devSelect.appendChild(opt);
    });
    if (prev && inputs.some((d) => d.deviceId === prev)) {
      devSelect.value = prev;
    }
  }

  function stopPreview() {
    if (previewSrc) {
      try { previewSrc.stop(); } catch (_) {}
      previewSrc = null;
    }
    if (previewAudio) {
      try { previewAudio.pause(); } catch (_) {}
      previewAudio = null;
    }
    if (previewAudioUrl) {
      try { URL.revokeObjectURL(previewAudioUrl); } catch (_) {}
      previewAudioUrl = null;
    }
    playBtn.textContent = '▶ PLAY TAKE';
  }

  function teardownInputGraph() {
    if (meterRaf) {
      cancelAnimationFrame(meterRaf);
      meterRaf = null;
    }
    if (procNode) {
      try { procNode.disconnect(); } catch (_) {}
      procNode.onaudioprocess = null;
      procNode = null;
    }
    if (monitorGain) {
      try { monitorGain.disconnect(); } catch (_) {}
      monitorGain = null;
    }
    if (silentGain) {
      try { silentGain.disconnect(); } catch (_) {}
      silentGain = null;
    }
    if (analyser) {
      try { analyser.disconnect(); } catch (_) {}
      analyser = null;
    }
    if (streamSrc) {
      try { streamSrc.disconnect(); } catch (_) {}
      streamSrc = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
    meterFill.style.width = '0%';
  }

  async function ensureInputStream() {
    if (mediaStream) return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      setHint('Microphone capture requires a secure context (http://127.0.0.1:3000 via npm run dev).');
      return false;
    }
    await tekno.ensureAudio();
    const ctx = tekno.ctx();
    const audioConstraints = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
    };
    if (devSelect.value) {
      audioConstraints.deviceId = { exact: devSelect.value };
    }
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
    } catch (err) {
      setHint('Mic access denied or unavailable: ' + err.message);
      return false;
    }
    await refreshDevices();

    streamSrc = ctx.createMediaStreamSource(mediaStream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;

    procNode = ctx.createScriptProcessor(4096, 1, 1);
    procNode.onaudioprocess = (e) => {
      if (!isRecording) return;
      recChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    };

    silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    monitorGain = ctx.createGain();
    monitorGain.gain.value = monitorChk.checked ? 0.85 : 0;

    streamSrc.connect(analyser);
    analyser.connect(procNode);
    procNode.connect(silentGain);
    silentGain.connect(ctx.destination);
    streamSrc.connect(monitorGain);
    monitorGain.connect(ctx.destination);

    const timeBuf = new Float32Array(analyser.fftSize);
    const tickMeter = () => {
      if (!analyser) return;
      analyser.getFloatTimeDomainData(timeBuf);
      let peak = 0;
      for (let i = 0; i < timeBuf.length; i++) {
        const a = Math.abs(timeBuf[i]);
        if (a > peak) peak = a;
      }
      const pct = Math.min(100, Math.round(Math.pow(peak, 0.55) * 100));
      meterFill.style.width = pct + '%';
      meterFill.classList.toggle('hot', peak > 0.78);
      if (peak >= 0.98) {
        clipBadge.hidden = false;
        if (clipTimer) clearTimeout(clipTimer);
        clipTimer = setTimeout(() => { clipBadge.hidden = true; }, 900);
      }
      if (isRecording) {
        const sec = (performance.now() - recStartMs) / 1000;
        const m = String(Math.floor(sec / 60)).padStart(2, '0');
        const s = (sec % 60).toFixed(1).padStart(4, '0');
        timerEl.textContent = `${m}:${s}`;
      }
      meterRaf = requestAnimationFrame(tickMeter);
    };
    meterRaf = requestAnimationFrame(tickMeter);
    return true;
  }

  function drawWaveform(buf) {
    const c = waveCanvas.getContext('2d');
    const w = waveCanvas.width;
    const h = waveCanvas.height;
    c.clearRect(0, 0, w, h);
    c.fillStyle = '#0c0e13';
    c.fillRect(0, 0, w, h);
    c.strokeStyle = 'rgba(255,255,255,0.08)';
    c.beginPath();
    c.moveTo(0, h / 2);
    c.lineTo(w, h / 2);
    c.stroke();

    if (!buf) return;
    const data = buf.getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / w));
    c.fillStyle = '#ff6b3d';
    for (let x = 0; x < w; x++) {
      const start = x * step;
      let min = 1, max = -1;
      for (let i = 0; i < step && start + i < data.length; i++) {
        const v = data[start + i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      const y1 = ((1 - max) * 0.5) * h;
      const y2 = ((1 - min) * 0.5) * h;
      c.fillRect(x, y1, 1, Math.max(1, y2 - y1));
    }
  }

  function processRecordedBuffer() {
    if (!recordedBuffer) return null;
    const src = recordedBuffer.getChannelData(0);
    let start = 0;
    let end = src.length;

    if (trimChk.checked) {
      const thresh = 0.012;
      while (start < end && Math.abs(src[start]) < thresh) start++;
      while (end > start && Math.abs(src[end - 1]) < thresh) end--;
      const pad = Math.floor(recordedBuffer.sampleRate * 0.015);
      start = Math.max(0, start - pad);
      end = Math.min(src.length, end + pad);
    }
    const len = Math.max(1, end - start);
    const outBuf = isNative
      ? engine.createAudioBuffer(1, len, recordedBuffer.sampleRate)
      : tekno.ctx().createBuffer(1, len, recordedBuffer.sampleRate);
    const dst = outBuf.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < len; i++) {
      const v = src[start + i];
      dst[i] = v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    if (normChk.checked && peak > 0.0001) {
      const target = Math.pow(10, -1 / 20); // -1 dBFS
      const gain = target / peak;
      for (let i = 0; i < len; i++) dst[i] *= gain;
    }
    return outBuf;
  }

  function syncTakeButtons() {
    const has = Boolean(recordedBuffer);
    playBtn.disabled = !has;
    toPadBtn.disabled = !has;
    toLoopBtn.disabled = !has;
    toWavBtn.disabled = !has;
  }

  async function armNative() {
    if (!isNative) return true;
    try {
      await tekno.ensureAudio();
      await engine.invoke('recorder.arm', { deviceId: devSelect.value || '', monitor: monitorChk.checked });
      nativeArmed = true;
      return true;
    } catch (err) {
      setHint('Mic arm error: ' + err.message);
      return false;
    }
  }

  async function toggleRecord() {
    if (isNative) {
      if (!isRecording) {
        stopPreview();
        const ok = await armNative();
        if (!ok) return;
        recordedBuffer = null;
        syncTakeButtons();
        drawWaveform(null);
        try {
          await engine.invoke('recorder.start', {});
          recStartMs = performance.now();
          isRecording = true;
          recBtn.textContent = '■ STOP';
          recBtn.classList.add('recording');
          setHint('Recording… press ■ STOP when finished.');
        } catch (err) {
          setHint('Record start error: ' + err.message);
        }
      } else {
        isRecording = false;
        recBtn.textContent = '● REC';
        recBtn.classList.remove('recording');
        try {
          const res = await engine.invoke('recorder.stop', {});
          if (!res || !res.rawBlobUrl) {
            setHint('No audio captured.');
            return;
          }
          const buf = await engine.fetchAudioBuffer(res.rawBlobUrl, res.sampleRate || 48000);
          recordedBuffer = buf;
          drawWaveform(recordedBuffer);
          syncTakeButtons();
          setHint(`Captured ${(buf.duration).toFixed(2)}s @ ${buf.sampleRate} Hz — preview or send to Drum Pad / Synth Loop / WAV.`);
        } catch (err) {
          setHint('Record stop error: ' + err.message);
        }
      }
      return;
    }
    if (!isRecording) {
      stopPreview();
      const ok = await ensureInputStream();
      if (!ok) return;
      recChunks = [];
      recordedBuffer = null;
      syncTakeButtons();
      drawWaveform(null);
      recStartMs = performance.now();
      isRecording = true;
      recBtn.textContent = '■ STOP';
      recBtn.classList.add('recording');
      setHint('Recording… press ■ STOP when finished.');
    } else {
      isRecording = false;
      recBtn.textContent = '● REC';
      recBtn.classList.remove('recording');
      const ctx = tekno.ctx();
      const total = recChunks.reduce((acc, c) => acc + c.length, 0);
      if (!total) {
        setHint('No audio captured.');
        return;
      }
      const buf = ctx.createBuffer(1, total, ctx.sampleRate);
      const out = buf.getChannelData(0);
      let off = 0;
      for (let i = 0; i < recChunks.length; i++) {
        out.set(recChunks[i], off);
        off += recChunks[i].length;
      }
      recChunks = [];
      recordedBuffer = buf;
      drawWaveform(recordedBuffer);
      syncTakeButtons();
      setHint(`Captured ${(buf.duration).toFixed(2)}s @ ${buf.sampleRate} Hz — preview or send to Drum Pad / Synth Loop / WAV.`);
    }
  }

  recBtn.addEventListener('click', toggleRecord);

  refreshBtn.addEventListener('click', refreshDevices);
  devSelect.addEventListener('change', async () => {
    if (isNative) {
      if (!isRecording) await armNative();
      return;
    }
    if (mediaStream && !isRecording) {
      teardownInputGraph();
      await ensureInputStream();
    }
  });
  monitorChk.addEventListener('change', () => {
    if (isNative) {
      engine.send('recorder.setMonitor', { monitor: monitorChk.checked });
      return;
    }
    if (monitorGain) monitorGain.gain.value = monitorChk.checked ? 0.85 : 0;
  });

  playBtn.addEventListener('click', async () => {
    if (previewSrc || previewAudio) {
      stopPreview();
      return;
    }
    const buf = processRecordedBuffer();
    if (!buf) return;
    if (isNative) {
      const blob = tekno.audioBufferToWavBlob(buf);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      previewAudio = audio;
      previewAudioUrl = url;
      playBtn.textContent = '■ STOP';
      audio.onended = () => {
        if (previewAudio === audio) stopPreview();
      };
      audio.onerror = () => {
        if (previewAudio === audio) stopPreview();
      };
      audio.play().catch(() => stopPreview());
      return;
    }
    await tekno.ensureAudio();
    const ctx = tekno.ctx();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.onended = () => {
      if (previewSrc === src) {
        previewSrc = null;
        playBtn.textContent = '▶ PLAY TAKE';
      }
    };
    previewSrc = src;
    playBtn.textContent = '■ STOP';
    src.start();
  });

  toPadBtn.addEventListener('click', async () => {
    const buf = processRecordedBuffer();
    const addSample = (tekno.samples && tekno.samples.addCustomSample) || tekno.addCustomSample;
    if (!buf || !addSample) return;
    const label = (nameInput.value || 'Mic Take').trim();
    const id = 'rec_' + Date.now().toString(36);
    addSample({
      id,
      label,
      group: groupSelect.value || 'perc',
      buffer: buf,
    });
    closeModal();
    if (tekno.setPage) tekno.setPage('drums');
    tekno.setStatus(`Added recorded sample "${label}" (${buf.duration.toFixed(2)}s) to ${groupSelect.value.toUpperCase()}`);
  });

  toLoopBtn.addEventListener('click', async () => {
    const buf = processRecordedBuffer();
    if (!buf || !window.__synthLoops?.addLoop) return;
    const name = (nameInput.value || 'Mic Loop').trim();
    const bpm = tekno.getBpm ? tekno.getBpm() : 132;
    const stepSec = 60 / bpm / 4;
    const steps = Math.max(4, Math.min(64, Math.round(buf.duration / stepSec / 4) * 4 || 16));
    await window.__synthLoops.addLoop({
      name,
      source: 'mic',
      bpm,
      steps,
      buffer: buf,
    });
    closeModal();
    if (tekno.setPage) tekno.setPage('synth');
    tekno.setStatus(`Saved recorded loop "${name}" (${steps} steps) to Synth Loops`);
  });

  toWavBtn.addEventListener('click', () => {
    const buf = processRecordedBuffer();
    if (!buf) return;
    const blob = tekno.audioBufferToWavBlob(buf);
    const a = document.createElement('a');
    const safe = (nameInput.value || 'mic_take').trim().replace(/[^a-z0-9_-]+/gi, '_');
    a.href = URL.createObjectURL(blob);
    a.download = `${safe}.wav`;
    a.click();
    setHint(`Downloaded ${safe}.wav (${buf.duration.toFixed(2)}s)`);
  });

  function openModal() {
    modal.hidden = false;
    refreshDevices().then(() => {
      if (isNative) armNative();
    }).catch(() => {});
    drawWaveform(recordedBuffer);
  }

  function closeModal() {
    if (isRecording) toggleRecord();
    stopPreview();
    if (isNative) {
      if (nativeArmed) {
        engine.send('recorder.disarm', {});
        nativeArmed = false;
      }
      meterFill.style.width = '0%';
    } else {
      teardownInputGraph();
    }
    modal.hidden = true;
  }

  openBtn.addEventListener('click', openModal);
  if (closeBtn) closeBtn.addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.hidden) closeModal();
  });
})();
