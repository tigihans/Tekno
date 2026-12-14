import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const name = process.argv[2];

if (!name || !/^[a-z0-9-]+$/.test(name)) {
  console.error('Usage: npm run new:app -- <app-name>');
  console.error('Name must be lowercase letters, digits, or hyphens ([a-z0-9-]+).');
  process.exit(1);
}

const appDir = path.join(ROOT, 'apps', name);
if (fs.existsSync(appDir)) {
  console.error(`App "${name}" already exists at ${appDir}`);
  process.exit(1);
}

fs.mkdirSync(appDir, { recursive: true });

const title = name
  .split('-')
  .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
  .join(' ');

const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>TEkno — ${title}</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="panel">
    <header>
      <span class="badge">TEkno</span>
      <h1>${title}</h1>
    </header>
    <p class="status" id="status">Audio idle</p>
    <button id="initBtn" type="button">Initialize Audio</button>
  </main>
  <script src="app.js"></script>
</body>
</html>
`;

const stylesCss = `:root {
  color-scheme: dark;
  --bg: #0f1115;
  --panel: #181b22;
  --border: #2a2f3a;
  --text: #e8ecf1;
  --muted: #8b95a7;
  --accent: #ff5522;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  background: var(--bg);
  color: var(--text);
  font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
}

.panel {
  width: min(460px, 92vw);
  padding: 24px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 12px;
}

.badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 4px;
  background: var(--accent);
  color: #0f1115;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

h1 {
  margin: 10px 0 8px;
  font-size: 24px;
}

.status {
  margin: 0 0 18px;
  color: var(--muted);
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 13px;
}

button {
  padding: 10px 16px;
  border: 0;
  border-radius: 8px;
  background: var(--accent);
  color: #0f1115;
  font-weight: 700;
  cursor: pointer;
}
`;

const appJs = `(() => {
  const initBtn = document.getElementById('initBtn');
  const statusEl = document.getElementById('status');
  let ctx = null;

  initBtn.addEventListener('click', async () => {
    if (!ctx) {
      ctx = new AudioContext();
    }
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    statusEl.textContent = \`Audio ready (\${ctx.sampleRate} Hz)\`;
  });
})();
`;

fs.writeFileSync(path.join(appDir, 'index.html'), indexHtml, 'utf8');
fs.writeFileSync(path.join(appDir, 'styles.css'), stylesCss, 'utf8');
fs.writeFileSync(path.join(appDir, 'app.js'), appJs, 'utf8');

console.log(`Created app "${name}" in ${appDir}`);
console.log(`Start it with: npm run dev -- ${name}`);
