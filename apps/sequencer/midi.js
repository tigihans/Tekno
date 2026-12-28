// Web MIDI input -> active synth panel (Note On/Off, Sustain CC64, ModWheel CC1, PitchBend, AllNotesOff CC123)
(function () {
  const el = document.getElementById('midiStatus');
  const set = (t) => { if (el) el.textContent = 'MIDI: ' + t; };
  const engine = window.__teknoEngine;
  const isNative = Boolean(engine && engine.isNative);
  if (!isNative && !navigator.requestMIDIAccess) { set('not supported (use Chrome/Edge)'); return; }

  const target = () => [window.__surgeMidi, window.__webSynthMidi].find((t) => t && t.isOpen());
  let sustain = false;
  const held = new Set();
  const sustained = new Set();

  function noteOff(t, n) {
    held.delete(n);
    if (sustain) { sustained.add(n); return; }
    sustained.delete(n);
    t.off(n);
  }

  function releaseSustain(t) {
    sustained.forEach((n) => { if (!held.has(n)) t.off(n); });
    sustained.clear();
  }

  function onMsg(e) {
    const [st, d1, d2] = e.data;
    const cmd = st & 0xf0;
    const t = target();
    if (!t) return;

    if (cmd === 0x90 && d2 > 0) {
      held.add(d1);
      sustained.delete(d1);
      t.on(d1, d2);
    } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
      noteOff(t, d1);
    } else if (cmd === 0xb0) {
      if (d1 === 64) {
        sustain = d2 >= 64;
        if (!sustain) releaseSustain(t);
      } else if (d1 === 1 && t.mod) {
        t.mod(d2 / 127);
      } else if (d1 === 123 || d1 === 120) {
        sustain = false; held.clear(); sustained.clear();
        if (t.allOff) t.allOff();
      }
    } else if (cmd === 0xe0 && t.bend) {
      const val = (((d2 << 7) | d1) - 8192) / 8192;
      t.bend(val);
    }
  }

  if (isNative) {
    set('no device \u2014 plug in & open a synth panel');
    engine.on('midiDevices', (ev) => {
      const names = Array.isArray(ev.inputs) ? ev.inputs : [];
      set(names.length ? names.join(', ') : 'no device \u2014 plug in & open a synth panel');
    });
    engine.on('midiMessage', (ev) => {
      if (typeof ev.status !== 'number') return;
      onMsg({ data: [ev.status, ev.data1 || 0, ev.data2 || 0] });
    });
    return;
  }

  navigator.requestMIDIAccess().then((acc) => {
    const refresh = () => {
      const names = [];
      acc.inputs.forEach((i) => { i.onmidimessage = onMsg; names.push(i.name); });
      set(names.length ? names.join(', ') : 'no device \u2014 plug in & open a synth panel');
    };
    acc.onstatechange = refresh;
    refresh();
  }, () => set('access denied'));
})();
