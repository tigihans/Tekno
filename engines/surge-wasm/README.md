# Surge XT WASM Wrapper

Enthält den C++-Wrapper (`surge_web.cpp`) und das `execinfo.h`-Stub für das Emscripten-Build von Surge XT.

- `.toolchain` (gitignored Symlink) zeigt auf `~/tekno-build`.
- Mit `npm run build:surge` im Projekt-Root werden Wrapper und Stub nach `~/tekno-build` kopiert, `surge_web` per `ninja` gebaut und das fertige `surge_web.js` nach `apps/sequencer/surge_web.js` aktualisiert.
