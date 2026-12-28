/* ==========================================================================
   TEkno Frontend Engine Bridge — Dual-Runtime Native IPC (Tracktion Engine)
   Falls back 100% transparently to Web Audio API when running in a browser.
   ========================================================================== */

(() => {
  const handler =
    typeof window !== 'undefined' &&
    window.webkit &&
    window.webkit.messageHandlers &&
    window.webkit.messageHandlers.teknoEngine
      ? window.webkit.messageHandlers.teknoEngine
      : null;

  const isNative = Boolean(handler);
  const pending = new Map();
  const listeners = new Map();
  let seq = 0;
  let offlineCtx = null;

  function getOfflineCtx() {
    if (!offlineCtx && typeof OfflineAudioContext !== 'undefined') {
      offlineCtx = new OfflineAudioContext(2, 1, 48000);
    }
    return offlineCtx;
  }

  function createAudioBuffer(numChannels, length, sampleRate) {
    const chCount = Math.max(1, numChannels | 0);
    const frameCount = Math.max(1, length | 0);
    const sr = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
    const ctx = getOfflineCtx();
    if (ctx && typeof ctx.createBuffer === 'function') {
      return ctx.createBuffer(chCount, frameCount, sr);
    }
    const channels = Array.from({ length: chCount }, () => new Float32Array(frameCount));
    return {
      numberOfChannels: chCount,
      length: frameCount,
      sampleRate: sr,
      duration: frameCount / sr,
      getChannelData(ch) {
        return channels[ch] || channels[0];
      },
      copyFromChannel(dest, ch, startInChannel = 0) {
        const src = channels[ch] || channels[0];
        dest.set(src.subarray(startInChannel, startInChannel + dest.length));
      },
      copyToChannel(src, ch, startInChannel = 0) {
        const dst = channels[ch] || channels[0];
        dst.set(src, startInChannel);
      },
    };
  }

  function decodeWavArrayBuffer(arrayBuffer, fallbackSampleRate = 48000) {
    const bytes = new Uint8Array(arrayBuffer);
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

      if (fmt && fmt.numCh >= 1 && dataOff >= 0) {
        const { audioFormat, numCh, sampleRate, bitsPerSample } = fmt;
        const bytesPerSample = bitsPerSample >> 3;
        const frameSize = numCh * bytesPerSample;
        const isPcmInt = audioFormat === 1 && (bitsPerSample === 16 || bitsPerSample === 24 || bitsPerSample === 32 || bitsPerSample === 8);
        const isFloat32 = audioFormat === 3 && bitsPerSample === 32;

        if (frameSize > 0 && (isPcmInt || isFloat32)) {
          const frames = Math.max(1, Math.floor(dataLen / frameSize));
          const sr = sampleRate || fallbackSampleRate;
          const buf = createAudioBuffer(numCh, frames, sr);
          const chans = [];
          for (let c = 0; c < numCh; c++) chans.push(buf.getChannelData(c));

          for (let i = 0; i < frames; i++) {
            const frameBase = dataOff + i * frameSize;
            for (let c = 0; c < numCh; c++) {
              const off = frameBase + c * bytesPerSample;
              let s = 0;
              if (isFloat32) {
                s = view.getFloat32(off, true);
              } else if (bitsPerSample === 16) {
                s = view.getInt16(off, true) / 32768;
              } else if (bitsPerSample === 24) {
                let v = view.getUint8(off) | (view.getUint8(off + 1) << 8) | (view.getUint8(off + 2) << 16);
                if (v & 0x800000) v |= 0xff000000;
                s = v / 8388608;
              } else if (bitsPerSample === 32) {
                s = view.getInt32(off, true) / 2147483648;
              } else if (bitsPerSample === 8) {
                s = (view.getUint8(off) - 128) / 128;
              }
              chans[c][i] = s;
            }
          }
          return Promise.resolve(buf);
        }
      }
    }

    const ctx = getOfflineCtx();
    if (ctx && typeof ctx.decodeAudioData === 'function') {
      return ctx.decodeAudioData(arrayBuffer.slice(0));
    }
    return Promise.reject(new Error('Unsupported audio format in engine-bridge'));
  }

  function fetchWavBlob(blobUrl) {
    return fetch(blobUrl).then((res) => {
      if (!res.ok) throw new Error(`Failed to fetch audio blob (${res.status})`);
      return res.blob();
    });
  }

  function fetchAudioBuffer(blobUrl, fallbackSampleRate = 48000) {
    return fetch(blobUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch audio buffer (${res.status})`);
        return res.arrayBuffer();
      })
      .then((ab) => decodeWavArrayBuffer(ab, fallbackSampleRate));
  }

  function audioBufferToBase64Wav(buffer) {
    const numCh = buffer.numberOfChannels;
    const sr = buffer.sampleRate;
    const len = buffer.length;
    const byteLen = len * numCh * 2;
    const ab = new ArrayBuffer(44 + byteLen);
    const view = new DataView(ab);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };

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

  function stereoFloatToBase64Wav(left, right, sampleRate) {
    const len = left.length;
    const numCh = 2;
    const byteLen = len * numCh * 2;
    const ab = new ArrayBuffer(44 + byteLen);
    const view = new DataView(ab);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };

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

    const u8 = new Uint8Array(ab);
    const CHUNK = 0x8000;
    let bin = '';
    for (let i = 0; i < u8.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  function send(cmd, payload = {}) {
    if (!isNative) return;
    try {
      handler.postMessage({ cmd, payload });
    } catch (_) {}
  }

  function invoke(cmd, payload = {}, timeoutMs = 30000) {
    if (!isNative) {
      return Promise.reject(new Error(`Native engine unavailable (${cmd})`));
    }
    const reqId = 'e_' + ++seq;
    return new Promise((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              if (pending.has(reqId)) {
                pending.delete(reqId);
                reject(new Error(`Native engine timeout (${cmd})`));
              }
            }, timeoutMs)
          : null;
      pending.set(reqId, { resolve, reject, timer });
      try {
        handler.postMessage({ reqId, cmd, payload });
      } catch (err) {
        if (timer) clearTimeout(timer);
        pending.delete(reqId);
        reject(err);
      }
    });
  }

  function on(eventType, fn) {
    if (typeof fn !== 'function') return;
    let set = listeners.get(eventType);
    if (!set) {
      set = new Set();
      listeners.set(eventType, set);
    }
    set.add(fn);
  }

  function off(eventType, fn) {
    const set = listeners.get(eventType);
    if (set) set.delete(fn);
  }

  window.__teknoEngineNativeReply = (reqId, res) => {
    const entry = pending.get(reqId);
    if (!entry) return;
    pending.delete(reqId);
    if (entry.timer) clearTimeout(entry.timer);
    if (!res || res.ok === false) {
      entry.reject(new Error((res && res.error) || 'Native engine error'));
    } else {
      entry.resolve(res);
    }
  };

  window.__teknoEngineNativeEvent = (ev) => {
    if (!ev || !ev.type) return;
    const set = listeners.get(ev.type);
    if (!set) return;
    set.forEach((fn) => {
      try {
        fn(ev);
      } catch (_) {}
    });
  };

  window.__teknoEngine = {
    isNative,
    send,
    invoke,
    on,
    off,
    getOfflineCtx,
    createAudioBuffer,
    decodeWavArrayBuffer,
    fetchWavBlob,
    fetchAudioBuffer,
    audioBufferToBase64Wav,
    stereoFloatToBase64Wav,
  };
})();
