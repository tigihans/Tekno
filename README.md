# TEkno Workspace

Zentrale Entwicklungsumgebung für den **TEkno Found-Sound Sequencer**, zukünftige Web-Audio-Apps, eigene Synth-/WASM-Engines und das zugehörige Ableton-Projekt.

## Ordnerstruktur

```text
~/Documents/tekno/
├── apps/
│   └── sequencer/          # TEkno FS-16 Step Sequencer (HTML/CSS/JS + Surge XT WASM)
├── shared/                 # Gemeinsame JS/CSS/WebAudio-Module für zukünftige Apps (/shared/)
├── engines/
│   └── surge-wasm/         # C++/WASM-Wrapper-Quellen für Surge XT
├── daw/
│   └── ableton-tekno/      # Ableton-Projekt & Original-Clips
├── samples/                # Zukünftige Sample-Packs & Exporte
├── releases/               # Gepackte ZIP-Releases (nicht in Git)
├── docs/                   # Architektur-Notizen & Ideen
└── scripts/                # Dev-Server, Build- & Packaging-Skripte
```

## Desktop-Verknüpfungen

Die bisherigen Pfade bleiben über Symlinks bzw. den aktualisierten App-Launcher nutzbar:

- `~/Desktop/TEkno` -> `~/Documents/tekno`
- `~/Desktop/Projekte & Kreatives/TEkno Sequencer` -> `~/Documents/tekno/apps/sequencer`
- `~/Desktop/Projekte & Kreatives/TEkno Project` -> `~/Documents/tekno/daw/ableton-tekno`
- `~/Desktop/TEkno Sequencer.app` öffnet `apps/sequencer/index.html`

## Schnellstart

```bash
cd ~/Documents/tekno

# Dev-Server mit Live-Reload starten (Standard-App: sequencer)
npm run dev

# Dev-Server starten und direkt im Browser öffnen
npm run dev:open

# Bestimmte App oder Port starten
npm run dev -- sequencer --port 3000 --open

# Neue App unter apps/<name> anlegen
npm run new:app -- mein-synth

# Surge XT WASM neu kompilieren und nach apps/sequencer/ kopieren
npm run build:surge

# App als ZIP in releases/ verpacken
npm run package
```

## Hinweis zu Surge WASM (`~/tekno-build`)

Der vollständige Emscripten-/CMake-Build-Baum (2,9 GB) bleibt unter `~/tekno-build` liegen, da `CMakeCache.txt`, `build.ninja` und `emsdk` feste Pfade enthalten. `engines/surge-wasm/.toolchain` verweist per Symlink darauf, und `npm run build:surge` synchronisiert automatisch Änderungen an `engines/surge-wasm/surge_web.cpp` vor dem Build.
