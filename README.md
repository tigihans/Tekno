# TEkno Workspace

Zentrale Entwicklungsumgebung für den **TEkno Found-Sound Sequencer**, zukünftige Web-Audio-Apps, eigene Synth-/WASM-Engines und das zugehörige Ableton-Projekt.

## Ordnerstruktur

```text
~/Documents/tekno/
├── AGENTS.md               # Agenten-Richtlinien & laufende Workflows
├── apps/
│   └── sequencer/          # TEkno FS-16 Step Sequencer (HTML/CSS/JS + Surge XT WASM)
├── shared/                 # Gemeinsame JS/CSS/WebAudio-Module für zukünftige Apps (/shared/)
├── engines/
│   └── surge-wasm/         # C++/WASM-Wrapper-Quellen für Surge XT
├── native/
│   └── touchbar-app/       # Native Objective-C macOS Desktop-App (WKWebView + Touch Bar)
├── daw/
│   └── ableton-tekno/      # Ableton-Projekt & Original-Clips
├── samples/                # Verarbeitete Samples & Exporte
│   ├── inbox/              # Eingang für Rohaufnahmen (npm run process:inbox)
│   └── vocals/             # Extrahierte Vocal-Stems & vocals/inbox/ (npm run process:vocals)
├── projects/               # Gespeicherte .tekno-Projekte & „Collect All & Save“-Ordner (nicht in Git)
├── releases/               # Gepackte ZIP-Releases (nicht in Git)
├── docs/                   # Architektur-Notizen & Ideen
└── scripts/                # Dev-Server, Inbox-, Build- & Packaging-Skripte
```

## Desktop-Verknüpfungen

Die bisherigen Pfade bleiben über Symlinks bzw. den aktualisierten App-Launcher nutzbar:

- `~/Desktop/TEkno` -> `~/Documents/tekno`
- `~/Desktop/Projekte & Kreatives/TEkno Sequencer` -> `~/Documents/tekno/apps/sequencer`
- `~/Desktop/Projekte & Kreatives/TEkno Project` -> `~/Documents/tekno/daw/ableton-tekno`
- `~/Desktop/TEkno Sequencer.app` startet die native macOS Desktop-App mit Touch-Bar-Unterstützung (`apps/sequencer/index.html`)

## Features

- **FS-16 Found-Sound Drum Sequencer** (`apps/sequencer/app.js`, `samples.js`, `midi.js`): 25 eingebettete 48-kHz-Samples (inkl. `B3 · Field Kit`), Pattern-Bank, Web MIDI sowie Bar-Page-Navigation (`←`/`→`, `Tab` & horizontales Trackpad-/Magic-Mouse-Swipe für 32-Step-Patterns).
- **Projekt-Speicherung (`Save` & `Collect All & Save`)** (`apps/sequencer/project.js`, `native/touchbar-app/TEknoTouchBar.m`): Ableton-artiges Speichern in zwei Modi — Standard `.tekno`-Datei (`⌘S` / `⇧⌘S`) ohne doppelte Audiodateien oder **Collect All & Save** (`⌥⌘S`), das einen portablen `<Name> Project/`-Ordner mit kopierten `Samples/*.wav` und `SynthLoops/*.wav` anlegt (Standardordner `projects/` in der Desktop-App; im Browser per Ordner-Dialog oder `.tekno.zip`). Inkl. `NEW` (`⌘N`), `OPEN` (`⌘O`) und nativem `File`/`Edit`-Menü in `TEkno Sequencer.app`.
- **Melodischer Synth-Sequencer** (`apps/sequencer/synth-seq.js`): Wiederholbare Piano-Roll-Patterns für **Simple Synth** und **Surge XT WASM** (`surge.js`).
- **Frozen Synth Audio Loops** (`apps/sequencer/synth-loops.js`): `SAVE LOOP` rendert den aktuellen Synth-Sound offline als eingefrorenen Audio-Loop (IndexedDB, Wellenform, BPM-Sync, Mute/Delete/Reverse/Volume/WAV-Download).
- **Ableton-Style Arrangement View & Track-Export** (`apps/sequencer/arrangement.js`): Mehr-Takt-Timeline (`16/32/64/128` Takte) für Drum-Patterns, Live-**Simple-Synth**-/Live-**Surge-XT**-Sequenzen und Synth-Loops mit eigenem Channel-Strip pro Spur (Volume, LP/HP-Filter, Resonance, Delay/Reverb-Sends, Mute/Solo), Ein-Klick-**Quicksave** (`⚡ QUICKSAVE` / `⚡ → ARR`) der aktuell hörbaren Parts, Live-Aufnahme (`● REC TRACK`) und Offline-WAV-Export (`⬇ EXPORT WAV`).
- **Sample Library Organizer** (`apps/sequencer/sample-manager.js`): Filtern, Vorhören, Kategorisieren, Aktivieren/Deaktivieren fürs Kit sowie Ausblenden/Wiederherstellen gesammelter Samples.
- **Sample-Eingang (`samples/inbox/`)** (`scripts/process-inbox.mjs`): Automatisches Trimmen, Normalisieren (-1 dBFS), 48-kHz-Mono-WAV-Export, Einbetten in `apps/sequencer/samples.js` und Archivieren der Rohaufnahmen.
- **Vocal Extraction Inbox & VOCAL LAB** (`scripts/process-vocals.mjs`, `scripts/extract_vocal.py`, `apps/sequencer/vocal-lab.js`, `vocals.js`): Songs oder Aufnahmen in `samples/vocals/inbox/` ablegen und per `npm run process:vocals` lokal mit AI (UVR-MDX-NET-Voc_FT ONNX, kein Cloud-Upload) als 48-kHz-Vocal-Stem extrahieren (`--dry` für bereits trockene Sprachaufnahmen). Im einklappbaren **VOCAL LAB** lassen sich Vocals schneiden/croppen, umkehren, pitchen (`-24..+24 st`), verzerren (Drive, Bitcrush, Ring-Mod), filtern (HPF/LPF/Res), im BPM-Takt gaten (`1/8` / `1/16`), mit Delay/Reverb versehen und direkt als **Drum Pad**, **Vocal Loop** (Synth Loops / Arrangement View) oder **WAV** exportieren.
- **Native macOS Desktop-App & Touch Bar** (`native/touchbar-app/TEknoTouchBar.m` → `~/Desktop/TEkno Sequencer.app`): Play/Stop, Sound-Picker und 16-Bar-Step-Strip direkt auf der MacBook-Pro-Touch-Bar (Touch Bar in den macOS-Systemeinstellungen auf „App-Steuerung“).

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

# Rohaufnahmen aus samples/inbox/ verarbeiten & in samples.js einbetten
npm run process:inbox

# Songs aus samples/vocals/inbox/ lokal per AI in Vocal-Stems trennen & in vocals.js einbetten
npm run process:vocals

# Bereits trockene Sprachaufnahmen nur trimmen/normalisieren (ohne AI-Trennung)
npm run process:vocals -- --dry

# Native macOS Touch-Bar-App neu bauen & signieren
npm run build:touchbar

# Surge XT WASM neu kompilieren und nach apps/sequencer/ kopieren
npm run build:surge

# App als ZIP in releases/ verpacken
npm run package
```

## Hinweis zu Surge WASM (`~/tekno-build`)

Der vollständige Emscripten-/CMake-Build-Baum (2,9 GB) bleibt unter `~/tekno-build` liegen, da `CMakeCache.txt`, `build.ninja` und `emsdk` feste Pfade enthalten. `engines/surge-wasm/.toolchain` verweist per Symlink darauf, und `npm run build:surge` synchronisiert automatisch Änderungen an `engines/surge-wasm/surge_web.cpp` vor dem Build.

## Changelog / Fertige Tasks

- **Live Audio Recorder (`● REC` Modal)**: Eingebauter Audio-Recorder (`apps/sequencer/recorder.js`, `index.html`, `styles.css`) mit Eingabegeräte-Auswahl (MacBook-Mikrofon, iPhone Continuity Mic, USB-Audio-Interface), Roh-Aufnahme ohne Browser-DSP (`echoCancellation/noiseSuppression/autoGainControl` aus), Live-Pegelanzeige + Clip-Warnung, optionalem Monitoring, Waveform-Vorschau, Auto-Trim + `-1 dBFS`-Normalisierung sowie direktem Export nach **→ DRUM PAD**, **→ SYNTH LOOP** oder **⬇ WAV**.

- **Arrow-Key Page Switching (`↑`/`↓`), Kick/Bass Punch Bus & Group Targeting**:
  - **Workspace Page Switching (`↑` / `↓`)**: Neben `←` / `→` für Bar-Page `A (1–16)` ↔ `B (17–32)` wechseln `↑` / `↓` jetzt direkt zwischen den Workspace-Seiten (`DRUMS` ↔ `SYNTH` ↔ `VOCALS` ↔ `ARRANGE`).
  - **Kick/Bass Punch Bus**: Eigener `buildKickPunchBus` für die `kick`-Gruppe (Sub-Shelf `+4 dB @ 72 Hz`, Mud-Scoop `-2.5 dB @ 230 Hz`, Transient-Smack `+2.8 dB @ 2.4 kHz`, 2×-Oversampled Soft-Clipper) sowie `20 ms`-Attack am Master-Kompressor (Live & Offline-WAV-Export), damit Kick- und Bass-Transienten deutlich härter durchkommen.
  - **Group Targeting (`TARGET` Bar & Colored Dot)**: Neue `TARGET`-Leiste im Drum-Sequencer (oder Klick auf den farbigen Group-Dot einer Spur) verknüpft alle aktiven Tracks derselben Gruppe (`KICK`, `PERC`, `HAT`, `CLICK`), sodass `M`/`S`/`D`/`R` sowie `VOL`/`PITCH`/`DECAY` gemeinsam angepasst werden können (`apps/sequencer/app.js`, `index.html`, `styles.css`).

- **Live Mode Shift-Timed Fade (`Shift` + `1–0`)**: Im **LIVE**-Modus (`L` oder `LIVE`-Button) definiert die Haltedauer von `Shift` (in Sekunden) vor dem Drücken einer oder mehrerer Zifferntasten (`1–9, 0`) die Fade-Dauer: Ausgeschaltete Kanäle blenden gemeinsam stufenlos auf ihre definierte Lautstärke ein, eingeschaltete Kanäle blenden stufenlos bis auf `0` aus (`apps/sequencer/app.js`, `styles.css`).

- **Live Performance Mode (`LIVE` / `L`) & Touch Bar Volume + Filter**: Neuer `LIVE`-Modus in der Transport-Leiste (Taste `L`), der das Step-Sequencer-Grid ausblendet und sichtbare Instrumente kompakt als Live-Pads mit Tastatur-Badges (`1–9`, `0`) darstellt — gleichzeitiges Drücken mehrerer Zahlentasten schaltet alle zugehörigen Instrumente sofort gemeinsam stumm/aktiv und wählt das Instrument direkt für die Touch Bar aus (Simple-Synth- und Surge-XT-Keyboards sind im Live-Modus sowie bei versteckter Synth-Seite deaktiviert; Bank-Umschaltung `1–7` greift nur außerhalb des Live-Modus). Die macOS Touch Bar (`native/touchbar-app/TEknoTouchBar.m`, neu gebaut nach `~/Desktop/TEkno Sequencer.app`) bietet jetzt breite, komfortable `VOL`- und `FLT`-Slider für Instrument-Lautstärke und Master-Filter.

- **One-Page Layout, Inline Drum Editing, Pattern-Auto-Hide, Undo (`⌘Z`) & Touch Bar Active-Sound Mixer**: Gesamte Oberfläche auf `100vh` ohne Seiten-Scrolling umgebaut mit Tabs (`DRUMS` | `SYNTH` | `VOCALS` | `ARRANGE`), sodass Simple Synth, Surge XT, Synth Loops, Vocal Lab und Arrangement View auf eigenen Seiten liegen. Im Drum-Sequencer werden pro gewähltem Pattern automatisch nur die tatsächlich verwendeten Sounds angezeigt; über `+ LIBRARY` lassen sich beliebige Sounds auswählen, löschen oder wiederherstellen, per `×` direkt aus dem Pattern entfernen und mit `⌘Z` / `Ctrl+Z` (oder `↶ UNDO`) mehrstufig rückgängig machen. Die macOS Touch Bar (`native/touchbar-app/TEknoTouchBar.m`) zeigt alle aktuell spielenden Sounds samt `MUTE`-Button und `VOLUME`-Slider.

- **Bar-Page-Shortcuts & horizontales Swipe (`A 1–16` ↔ `B 17–32`)**: Im Drum-Sequencer (`apps/sequencer/app.js`) per `←` / `→`, `Tab` oder seitlichem Trackpad-/Magic-Mouse-Wischen über Grid/Header/Page-Box umschaltbar; auch in 32-Step-Synth-Melody-Sequencern (`apps/sequencer/synth-seq.js`) per horizontalem Swipe — ohne das horizontale Scrollen der Arrangement View zu stören.
- **Vocal Extraction Inbox & VOCAL LAB**: Lokale AI-Vocal-Extraktion (`scripts/extract_vocal.py` + `scripts/process-vocals.mjs`, UVR-MDX-NET-Voc_FT ONNX in lokalem `scripts/.vocal-venv/`) für `samples/vocals/inbox/` (`npm run process:vocals`, `--dry`, `--rebuild`, `--setup-only`) sowie neues einklappbares **VOCAL LAB** (`apps/sequencer/vocal-lab.js`, `vocals.js`) mit interaktivem Waveform-Cutter (`TRIM`/`CROP`/`UNDO`/`REV`), Pitch, Drive, Bitcrush, Ring-Mod, HPF/LPF, BPM-Gate, 5 Presets, Drag-and-Drop und Export zu **Drum Pad** (`→ DRUM PAD`), **Synth Loops / Arrangement View** (`→ LOOP / ARR`, violetter Vocal-Akzent) und **WAV**.
- **Arrangement View Upgrade (Per-Lane Mixer/Filter, Live Synths & Quicksave)**: Jede Spur in der Arrangement View (`DRUMS`, Live `SIMPLE SYNTH`, Live `SURGE XT` und alle eingefrorenen Synth-Loops) hat jetzt einen eigenen Live- & Offline-Channel-Strip (`VOL`, `LP`/`HP`, `FLT`, `RES`, `DLY`, `REV`, `M`, `S`). Zusätzlich gibt es Live-Spuren für `SIMPLE SYNTH` & `SURGE XT` sowie Ein-Klick-**Quicksave** (`⚡ QUICKSAVE` / `⚡ → ARR`), das ausschließlich die aktuell hörbaren Drum-Tracks (als wiederverwendbaren Snapshot-Clip in der Palette), aktiven Live-Synths und unmuteten Synth-Loops direkt in die nächsten freien Takte schreibt. `Collect All & Save` erfasst Samples aus gespeicherten Snapshots mit.
- **Ableton-artige Projekt-Speicherung (`Save` & `Collect All & Save`)**: Obere Project-Leiste (`NEW`, `OPEN`, `SAVE`, `SAVE AS`, `COLLECT ALL & SAVE`) in `apps/sequencer/project.js` sowie natives `File`/`Edit`-Menü und Dateidialog-Bridge in `native/touchbar-app/TEknoTouchBar.m` (`~/Desktop/TEkno Sequencer.app`) eingebaut. Standard-Save speichert schlanke `.tekno`-Dateien; `Collect All & Save` legt einen eigenständigen Projektordner unter `projects/` mit allen genutzten `Samples/*.wav` und `SynthLoops/*.wav` an (Browser-Fallback: Ordner-Dialog oder unkomprimiertes `.tekno.zip`).
- **README- & GitHub-Workflow automatisiert**: Feste Regel in `AGENTS.md` hinterlegt (jeder fertige Task wird in `README.md` dokumentiert und auf GitHub gepusht) und `README.md` vollständig aktualisiert.
- **Arrangement View & Touch Bar repariert** (`15a23b5`): CSS-Kaskadenfehler bei Arrangement-Clips behoben (alle Takte sichtbar, inkl. `B3 · Field Kit`), native `WKContentView`-Touch-Bar-Responder, 685pt-Layout und ad-hoc Code-Signing korrigiert.
- **8 Field-Samples, Sample Library Organizer & macOS Touch Bar App** (`476a53f`): `Schiedhaldenstrasse 9–15` & `Treppe 1` extrahiert und als Pattern `B3 · Field Kit` angelegt, `SAMPLE LIBRARY`-Verwaltung ergänzt und native Objective-C Desktop-App mit Touch Bar gebaut.
- **Ableton-Style Arrangement View & Full-Track WAV Recorder** (`7672950`): Timeline über `16/32/64/128` Takte, Live-Master-Aufnahme und Offline-WAV-Export.
- **Frozen Synth Audio Loops (`SYNTH LOOPS`)** (`632d418`): `SAVE LOOP` nimmt Simple Synth & Surge XT offline als unveränderbare Audio-Loops mit IndexedDB-Speicher auf.
- **Melodischer Synth-Sequencer** (`6071b8f`): Wiederholbarer Piano-Roll-Sequencer für Simple Synth und Surge XT.
- **Sample-Eingang (`samples/inbox/`) & `bass_tiefer`** (`04c6b58`, `126e5aa`, `6f6a7b7`): Automatisiertes Inbox-Skript (`npm run process:inbox`), Import von `Bass tiefer.m4a` und Fix für fehlende Tracks in gespeicherten Patterns.
- **Entwicklungsumgebung & `AGENTS.md` eingerichtet** (`ba56869`, `7b9c756`): Modulares Repo unter `~/Documents/tekno`, Desktop-Symlinks, GitHub-SSH-Setup (`tigihans/Tekno`) und Karpathy-basierte `AGENTS.md`.
