# Vocal Samples Inbox

Drop any song or audio recording (`.wav`, `.mp3`, `.m4a`, `.aif`, `.aiff`, `.caf`, `.ogg`, `.flac`) into `samples/vocals/inbox/` and run:

```bash
# AI vocal stem separation (UVR-MDX-NET-Voc_FT ONNX, local CPU)
npm run process:vocals

# Already-dry voice recording (skip AI separation, trim + normalize only)
npm run process:vocals -- --dry
```

Extracted 48 kHz mono stems are saved to `samples/vocals/<name>_vocals.wav`, embedded into `apps/sequencer/vocals.js` (auto-loaded in **VOCAL LAB**), and the raw input file is archived to `samples/vocals/.raw-archive/`.
