// Ableton-style Project Save (Standard .tekno), Collect All & Save (project folder with WAVs), Open & New
(function () {
  const tekno = window.__tekno;
  const nameInput = document.getElementById('projectNameInput');
  const badgeEl = document.getElementById('projectModeBadge');
  const newBtn = document.getElementById('projNewBtn');
  const openBtn = document.getElementById('projOpenBtn');
  const saveBtn = document.getElementById('projSaveBtn');
  const saveAsBtn = document.getElementById('projSaveAsBtn');
  const collectBtn = document.getElementById('projCollectBtn');
  if (!tekno || !tekno.project || !nameInput || !badgeEl) return;

  const proj = {
    name: 'Untitled',
    mode: 'unsaved', // 'unsaved' | 'standard' | 'collected'
    path: null,      // native .tekno path
    dirPath: null,   // native project folder path (when collected)
    fileHandle: null, // browser File System Access handle (standard save)
  };

  const pendingNative = new Map();
  let nativeSeq = 1;

  function hasNativeBridge() {
    return Boolean(
      window.webkit &&
      window.webkit.messageHandlers &&
      window.webkit.messageHandlers.teknoProject
    );
  }

  window.__teknoProjectNativeReply = (reqId, payload) => {
    const entry = pendingNative.get(reqId);
    if (!entry) return;
    pendingNative.delete(reqId);
    entry.resolve(payload || {});
  };

  function nativeCall(action, payload = {}) {
    if (!hasNativeBridge()) return Promise.reject(new Error('Native bridge unavailable'));
    const reqId = 'p_' + (nativeSeq++);
    return new Promise((resolve, reject) => {
      pendingNative.set(reqId, { resolve, reject });
      try {
        window.webkit.messageHandlers.teknoProject.postMessage({ reqId, action, ...payload });
      } catch (err) {
        pendingNative.delete(reqId);
        reject(err);
      }
    });
  }

  function sanitizeFileName(raw) {
    const cleaned = String(raw || 'Untitled')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 48);
    return cleaned || 'Untitled';
  }

  function slugify(raw) {
    return sanitizeFileName(raw)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'untitled';
  }

  function getProjectName() {
    const n = sanitizeFileName(nameInput.value);
    proj.name = n;
    nameInput.value = n;
    return n;
  }

  function updateProjectUI() {
    nameInput.value = proj.name;
    badgeEl.classList.remove('is-standard', 'is-collected');
    if (proj.mode === 'collected') {
      badgeEl.textContent = 'COLLECTED';
      badgeEl.classList.add('is-collected');
      badgeEl.title = proj.dirPath
        ? `Collected project folder: ${proj.dirPath}`
        : 'Collected project (all Samples & Synth Loops copied)';
    } else if (proj.mode === 'standard') {
      badgeEl.textContent = 'SAVED';
      badgeEl.classList.add('is-standard');
      badgeEl.title = proj.path
        ? `Standard .tekno file: ${proj.path}`
        : 'Standard .tekno project file (references local samples/loops)';
    } else {
      badgeEl.textContent = 'UNSAVED';
      badgeEl.title = 'Not saved to a project file yet';
    }
    const modeTag = proj.mode === 'collected' ? ' [Collected]' : proj.mode === 'standard' ? '' : ' *';
    const title = `TEkno Sequencer — ${proj.name}${modeTag}`;
    document.title = title;
    if (hasNativeBridge()) {
      nativeCall('setTitle', { title }).catch(() => {});
    }
  }

  // ---------- Chunked Base64 & WAV helpers ----------
  function uint8ToBase64(u8) {
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < u8.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  }

  function base64ToUint8(b64) {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  function encodeStereoFloatToWavBytes(left, right, sampleRate) {
    const len = left.length;
    const numCh = 2;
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
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numCh * 2, true);
    view.setUint16(32, numCh * 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, byteLen, true);

    let offset = 44;
    for (let i = 0; i < len; i++) {
      const l = Math.max(-1, Math.min(1, left[i] || 0));
      const r = Math.max(-1, Math.min(1, right[i] || 0));
      view.setInt16(offset, l < 0 ? l * 32768 : l * 32767, true);
      view.setInt16(offset + 2, r < 0 ? r * 32768 : r * 32767, true);
      offset += 4;
    }
    return new Uint8Array(ab);
  }

  async function decodeWavBytesToStereoFloat(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const readStr = (off, n) => {
      let s = '';
      for (let i = 0; i < n; i++) s += String.fromCharCode(view.getUint8(off + i));
      return s;
    };

    if (bytes.byteLength >= 44 && readStr(0, 4) === 'RIFF' && readStr(8, 4) === 'WAVE') {
      let pos = 12;
      let fmt = null;
      let dataOff = -1;
      let dataLen = 0;
      while (pos + 8 <= bytes.byteLength) {
        const chunkId = readStr(pos, 4);
        const chunkSize = view.getUint32(pos + 4, true);
        if (chunkId === 'fmt ' && chunkSize >= 16) {
          fmt = {
            audioFormat: view.getUint16(pos + 8, true),
            numCh: view.getUint16(pos + 10, true),
            sampleRate: view.getUint32(pos + 12, true),
            bitsPerSample: view.getUint16(pos + 22, true),
          };
        } else if (chunkId === 'data') {
          dataOff = pos + 8;
          dataLen = Math.min(chunkSize, bytes.byteLength - dataOff);
          break;
        }
        pos += 8 + chunkSize + (chunkSize % 2);
      }

      if (fmt && fmt.audioFormat === 1 && fmt.bitsPerSample === 16 && fmt.numCh >= 1 && dataOff >= 0) {
        const frameSize = fmt.numCh * 2;
        const frames = Math.floor(dataLen / frameSize);
        const left = new Float32Array(frames);
        const right = new Float32Array(frames);
        for (let i = 0; i < frames; i++) {
          const base = dataOff + i * frameSize;
          const l = view.getInt16(base, true) / 32768;
          const r = fmt.numCh > 1 ? view.getInt16(base + 2, true) / 32768 : l;
          left[i] = l;
          right[i] = r;
        }
        return { sampleRate: fmt.sampleRate, left, right };
      }
    }

    await tekno.ensureAudio();
    const copy = bytes.slice().buffer;
    const buf = await tekno.ctx().decodeAudioData(copy);
    const left = new Float32Array(buf.getChannelData(0));
    const right = buf.numberOfChannels > 1 ? new Float32Array(buf.getChannelData(1)) : new Float32Array(left);
    return { sampleRate: buf.sampleRate, left, right };
  }

  // ---------- Zero-dep Store-mode ZIP writer & reader ----------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) {
      c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function createStoreZip(entries) {
    const enc = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = enc.encode(entry.path.replace(/\\/g, '/'));
      const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
      const crc = crc32(data);
      const size = data.length;

      const local = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8
      lv.setUint16(8, 0, true);      // store
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0x5421, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      local.set(nameBytes, 30);

      localParts.push(local, data);

      const central = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x5421, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      central.set(nameBytes, 46);

      centralParts.push(central);
      offset += local.length + data.length;
    }

    let centralSize = 0;
    for (const p of centralParts) centralSize += p.length;

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const p of localParts) { out.set(p, pos); pos += p.length; }
    for (const p of centralParts) { out.set(p, pos); pos += p.length; }
    out.set(eocd, pos);
    return out;
  }

  function parseStoreZip(u8) {
    const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const dec = new TextDecoder();
    const files = {};
    let pos = 0;
    while (pos + 30 <= u8.length && view.getUint32(pos, true) === 0x04034b50) {
      const method = view.getUint16(pos + 8, true);
      const compSize = view.getUint32(pos + 18, true);
      const nameLen = view.getUint16(pos + 26, true);
      const extraLen = view.getUint16(pos + 28, true);
      const name = dec.decode(u8.subarray(pos + 30, pos + 30 + nameLen));
      const dataStart = pos + 30 + nameLen + extraLen;
      const dataEnd = dataStart + compSize;
      if (dataEnd > u8.length) break;
      if (method !== 0) {
        throw new Error(`Unsupported compressed ZIP entry "${name}" — unzip the folder first and open the .tekno file or folder`);
      }
      if (!name.endsWith('/')) {
        files[name.replace(/\\/g, '/')] = u8.slice(dataStart, dataEnd);
      }
      pos = dataEnd;
    }
    return files;
  }

  // ---------- Build & restore project data ----------
  function getUsedSampleMetas() {
    const usedIds = new Set(tekno.project.getUsedSampleIds());
    return tekno.project
      .getKitItems()
      .filter((t) => usedIds.has(t.id))
      .map((t) => ({
        id: t.id,
        midi: t.midi,
        label: t.label,
        group: t.group,
        choke: t.choke,
        vol: t.vol,
        pitch: t.pitch,
        delay: t.delay,
        rev: t.rev,
      }));
  }

  function buildBaseProject(name, mode) {
    const core = tekno.project.getState();
    return {
      format: 'tekno-project',
      version: 1,
      mode,
      name,
      savedAt: new Date().toISOString(),
      sequencer: core.sequencer,
      sampleOrg: core.sampleOrg,
      simpleSynth: core.simpleSynth,
      synthSeq: window.__synthSeq ? window.__synthSeq.getState() : null,
      surge: window.__surgeProject ? window.__surgeProject.getState() : null,
      arrangement: window.__arrangement ? JSON.parse(JSON.stringify(window.__arrangement.getState())) : null,
      samples: getUsedSampleMetas(),
      synthLoops: window.__synthLoops ? window.__synthLoops.exportMeta() : [],
    };
  }

  function buildStandardProject(name) {
    return buildBaseProject(name, 'standard');
  }

  function buildCollectedProject(name) {
    const projectObj = buildBaseProject(name, 'collected');
    const files = [];
    const kitById = new Map(tekno.project.getKitItems().map((t) => [t.id, t]));

    projectObj.samples = projectObj.samples.map((meta) => {
      const item = kitById.get(meta.id);
      if (!item || !item.b64) return meta;
      const relPath = `Samples/${slugify(meta.id)}.wav`;
      files.push({ relPath, b64: item.b64, bytes: base64ToUint8(item.b64) });
      return { ...meta, file: relPath };
    });

    const liveLoops = window.__synthLoops ? window.__synthLoops.getLoops() : [];
    const loopById = new Map(liveLoops.map((l) => [l.id, l]));
    projectObj.synthLoops = projectObj.synthLoops.map((meta, idx) => {
      const loop = loopById.get(meta.id);
      if (!loop) return meta;
      const relPath = `SynthLoops/${String(idx + 1).padStart(2, '0')}_${slugify(meta.name)}.wav`;
      const wavBytes = encodeStereoFloatToWavBytes(loop.left, loop.right, loop.sampleRate);
      files.push({ relPath, b64: uint8ToBase64(wavBytes), bytes: wavBytes });
      return { ...meta, file: relPath };
    });

    return { projectObj, files };
  }

  function lookupFile(filesMap, relPath) {
    if (!filesMap || !relPath) return null;
    const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
    if (filesMap[norm] !== undefined) return filesMap[norm];
    const suffix = '/' + norm;
    for (const [k, v] of Object.entries(filesMap)) {
      if (k.replace(/\\/g, '/').endsWith(suffix)) return v;
    }
    return null;
  }

  function toUint8(val) {
    if (val instanceof Uint8Array) return val;
    if (typeof val === 'string') return base64ToUint8(val);
    return null;
  }

  function toBase64(val) {
    if (typeof val === 'string') return val;
    if (val instanceof Uint8Array) return uint8ToBase64(val);
    return null;
  }

  async function applyLoadedProject(projectObj, filesMap, meta = {}) {
    if (!projectObj || projectObj.format !== 'tekno-project') {
      throw new Error('Not a valid TEkno project file (.tekno)');
    }

    const isCollected = projectObj.mode === 'collected';
    let loadedSamples = 0;

    if (isCollected && Array.isArray(projectObj.samples) && filesMap) {
      for (const sMeta of projectObj.samples) {
        if (!sMeta || !sMeta.file) continue;
        const raw = lookupFile(filesMap, sMeta.file);
        const b64 = toBase64(raw);
        if (!b64) continue;
        await tekno.project.loadCollectedSample(sMeta, b64);
        loadedSamples += 1;
      }
    }

    tekno.project.applyState({
      sequencer: projectObj.sequencer,
      sampleOrg: projectObj.sampleOrg,
      simpleSynth: projectObj.simpleSynth,
    });

    if (window.__synthSeq && projectObj.synthSeq) {
      window.__synthSeq.applyState(projectObj.synthSeq);
    }
    if (window.__surgeProject) {
      window.__surgeProject.applyState(projectObj.surge || null);
    }

    let loopMsg = '';
    if (window.__synthLoops) {
      if (isCollected && Array.isArray(projectObj.synthLoops) && filesMap) {
        const decodedLoops = [];
        for (const lMeta of projectObj.synthLoops) {
          if (!lMeta || !lMeta.file) continue;
          const bytes = toUint8(lookupFile(filesMap, lMeta.file));
          if (!bytes) continue;
          const decoded = await decodeWavBytesToStereoFloat(bytes);
          decodedLoops.push({
            ...lMeta,
            sampleRate: decoded.sampleRate,
            left: decoded.left,
            right: decoded.right,
          });
        }
        await window.__synthLoops.setLoops(decodedLoops);
        loopMsg = `${decodedLoops.length} loop(s)`;
      } else {
        const res = await window.__synthLoops.loadStandardLoops(projectObj.synthLoops || []);
        loopMsg = res.missing > 0
          ? `${res.loaded} loop(s), ${res.missing} missing locally`
          : `${res.loaded} loop(s)`;
      }
    }

    if (window.__arrangement) {
      window.__arrangement.applyState(projectObj.arrangement || null);
    }

    proj.name = sanitizeFileName(projectObj.name || meta.name || 'Untitled');
    proj.mode = isCollected ? 'collected' : 'standard';
    proj.path = meta.filePath || null;
    proj.dirPath = meta.dirPath || null;
    proj.fileHandle = meta.fileHandle || null;
    updateProjectUI();

    const extra = isCollected ? ` · ${loadedSamples} sample(s) · ${loopMsg}` : (loopMsg ? ` · ${loopMsg}` : '');
    tekno.setStatus(`Opened "${proj.name}" (${proj.mode === 'collected' ? 'Collected Project' : 'Standard'})${extra}`);
  }

  function triggerBlobDownload(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // ---------- Actions ----------
  async function newProject() {
    const ok = window.confirm('Start a new blank project? Unsaved changes in the current workspace will be cleared.');
    if (!ok) return;
    await tekno.project.resetToNew();
    if (window.__synthSeq) window.__synthSeq.applyState({ simple: null, surge: null });
    if (window.__surgeProject) window.__surgeProject.applyState(null);
    if (window.__synthLoops) window.__synthLoops.clearActiveLoops();
    if (window.__arrangement) window.__arrangement.reset();
    proj.name = 'Untitled';
    proj.mode = 'unsaved';
    proj.path = null;
    proj.dirPath = null;
    proj.fileHandle = null;
    updateProjectUI();
    tekno.setStatus('New blank project ready');
  }

  async function saveAs() {
    const name = getProjectName();
    const projectObj = buildStandardProject(name);
    const json = JSON.stringify(projectObj, null, 2);

    if (hasNativeBridge()) {
      const res = await nativeCall('saveFile', { name, json });
      if (res.cancelled) return;
      if (!res.ok) {
        tekno.setStatus('Save error: ' + (res.error || 'unknown'));
        return;
      }
      proj.name = sanitizeFileName(res.name || name);
      proj.mode = 'standard';
      proj.path = res.path;
      proj.dirPath = null;
      proj.fileHandle = null;
      updateProjectUI();
      tekno.setStatus(`Saved "${proj.name}.tekno" (Standard)`);
      return;
    }

    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: `${name}.tekno`,
          types: [{ description: 'TEkno Project', accept: { 'application/json': ['.tekno'] } }],
        });
        const w = await handle.createWritable();
        await w.write(json);
        await w.close();
        proj.name = sanitizeFileName(handle.name.replace(/\.tekno$/i, '') || name);
        proj.mode = 'standard';
        proj.fileHandle = handle;
        updateProjectUI();
        tekno.setStatus(`Saved "${handle.name}" (Standard)`);
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    triggerBlobDownload(new Blob([json], { type: 'application/json' }), `${name}.tekno`);
    proj.mode = 'standard';
    updateProjectUI();
    tekno.setStatus(`Downloaded "${name}.tekno" (Standard)`);
  }

  async function save() {
    const name = getProjectName();

    if (hasNativeBridge()) {
      if (proj.mode === 'collected' && proj.dirPath) {
        const { projectObj, files } = buildCollectedProject(name);
        const json = JSON.stringify(projectObj, null, 2);
        const res = await nativeCall('collectAndSave', {
          name,
          slug: slugify(name),
          dirPath: proj.dirPath,
          filePath: proj.path || '',
          json,
          files: files.map((f) => ({ relPath: f.relPath, b64: f.b64 })),
        });
        if (!res.ok) {
          tekno.setStatus('Save error: ' + (res.error || 'unknown'));
          return;
        }
        proj.path = res.filePath || proj.path;
        updateProjectUI();
        tekno.setStatus(`Updated collected project "${proj.name}" (${res.fileCount || files.length} audio files)`);
        return;
      }
      if (proj.path) {
        const json = JSON.stringify(buildStandardProject(name), null, 2);
        const res = await nativeCall('saveFile', { name, path: proj.path, json });
        if (!res.ok) {
          tekno.setStatus('Save error: ' + (res.error || 'unknown'));
          return;
        }
        proj.mode = 'standard';
        updateProjectUI();
        tekno.setStatus(`Saved "${proj.name}.tekno"`);
        return;
      }
      return saveAs();
    }

    if (proj.fileHandle) {
      try {
        const json = JSON.stringify(buildStandardProject(name), null, 2);
        const w = await proj.fileHandle.createWritable();
        await w.write(json);
        await w.close();
        proj.mode = 'standard';
        updateProjectUI();
        tekno.setStatus(`Saved "${proj.fileHandle.name}"`);
        return;
      } catch (_) {
        proj.fileHandle = null;
      }
    }

    return saveAs();
  }

  async function collectAllAndSave() {
    const name = getProjectName();
    collectBtn.disabled = true;
    const origLabel = collectBtn.textContent;
    collectBtn.textContent = 'COLLECTING…';
    try {
      const { projectObj, files } = buildCollectedProject(name);
      const json = JSON.stringify(projectObj, null, 2);
      const slug = slugify(name);

      if (hasNativeBridge()) {
        const res = await nativeCall('collectAndSave', {
          name,
          slug,
          json,
          files: files.map((f) => ({ relPath: f.relPath, b64: f.b64 })),
        });
        if (res.cancelled) return;
        if (!res.ok) {
          tekno.setStatus('Collect All & Save error: ' + (res.error || 'unknown'));
          return;
        }
        proj.name = sanitizeFileName(res.name || name);
        proj.mode = 'collected';
        proj.dirPath = res.dirPath;
        proj.path = res.filePath;
        proj.fileHandle = null;
        updateProjectUI();
        tekno.setStatus(`Collected "${proj.name} Project" — ${files.length} WAV file(s) copied inside`);
        return;
      }

      if (window.showDirectoryPicker) {
        try {
          const parent = await window.showDirectoryPicker({ mode: 'readwrite' });
          const folderName = `${name} Project`;
          const projDir = await parent.getDirectoryHandle(folderName, { create: true });

          const metaFile = await projDir.getFileHandle(`${slug}.tekno`, { create: true });
          const mw = await metaFile.createWritable();
          await mw.write(json);
          await mw.close();

          for (const f of files) {
            const parts = f.relPath.split('/');
            const fileName = parts.pop();
            let dir = projDir;
            for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
            const fh = await dir.getFileHandle(fileName, { create: true });
            const fw = await fh.createWritable();
            await fw.write(f.bytes);
            await fw.close();
          }

          proj.mode = 'collected';
          updateProjectUI();
          tekno.setStatus(`Collected "${folderName}" — ${files.length} WAV file(s) copied inside`);
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }

      // Fallback: downloadable store-mode ZIP containing exact project folder structure
      const folderName = `${name} Project`;
      const enc = new TextEncoder();
      const entries = [
        { path: `${folderName}/${slug}.tekno`, data: enc.encode(json) },
        ...files.map((f) => ({ path: `${folderName}/${f.relPath}`, data: f.bytes })),
      ];
      const zipBytes = createStoreZip(entries);
      triggerBlobDownload(new Blob([zipBytes], { type: 'application/zip' }), `${folderName}.tekno.zip`);
      proj.mode = 'collected';
      updateProjectUI();
      tekno.setStatus(`Downloaded "${folderName}.tekno.zip" (${files.length} WAV file(s) collected)`);
    } catch (err) {
      tekno.setStatus('Collect All & Save error: ' + err.message);
    } finally {
      collectBtn.disabled = false;
      collectBtn.textContent = origLabel;
    }
  }

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.tekno,.json,.zip';
  fileInput.hidden = true;
  document.body.appendChild(fileInput);

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      if (/\.zip$/i.test(file.name)) {
        const buf = new Uint8Array(await file.arrayBuffer());
        const filesMap = parseStoreZip(buf);
        const projEntry = Object.entries(filesMap).find(([k]) => /\.tekno$/i.test(k));
        if (!projEntry) throw new Error('No .tekno file found inside ZIP archive');
        const text = new TextDecoder().decode(projEntry[1]);
        const projectObj = JSON.parse(text);
        await applyLoadedProject(projectObj, filesMap, { name: file.name.replace(/(\s+Project)?\.tekno\.zip$/i, '') });
      } else {
        const text = await file.text();
        const projectObj = JSON.parse(text);
        await applyLoadedProject(projectObj, null, { name: file.name.replace(/\.(tekno|json)$/i, '') });
      }
    } catch (err) {
      tekno.setStatus('Open error: ' + err.message);
    }
  });

  async function openProject() {
    if (hasNativeBridge()) {
      const res = await nativeCall('openProject', {});
      if (res.cancelled) return;
      if (!res.ok) {
        tekno.setStatus('Open error: ' + (res.error || 'unknown'));
        return;
      }
      try {
        const projectObj = JSON.parse(res.projectJson);
        await applyLoadedProject(projectObj, res.files || {}, {
          filePath: res.filePath || null,
          dirPath: res.kind === 'collected' ? (res.dirPath || null) : null,
        });
      } catch (err) {
        tekno.setStatus('Open error: ' + err.message);
      }
      return;
    }

    fileInput.click();
  }

  // Bind UI & shortcuts
  nameInput.addEventListener('change', () => {
    getProjectName();
    updateProjectUI();
  });
  newBtn.addEventListener('click', newProject);
  openBtn.addEventListener('click', openProject);
  saveBtn.addEventListener('click', save);
  saveAsBtn.addEventListener('click', saveAs);
  collectBtn.addEventListener('click', collectAllAndSave);

  window.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    const k = e.key.toLowerCase();
    if (k === 's') {
      e.preventDefault();
      if (e.altKey) collectAllAndSave();
      else if (e.shiftKey) saveAs();
      else save();
    } else if (k === 'o') {
      e.preventDefault();
      openProject();
    } else if (k === 'n' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      newProject();
    }
  });

  updateProjectUI();

  window.__teknoProject = {
    newProject,
    openProject,
    save,
    saveAs,
    collectAllAndSave,
  };
})();
