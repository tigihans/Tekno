import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APPS_DIR = path.join(ROOT, 'apps');
const SHARED_DIR = path.join(ROOT, 'shared');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};

const RELOAD_SNIPPET = `<script>
(() => {
  const es = new EventSource('/__reload');
  es.addEventListener('reload', () => location.reload());
})();
</script>`;

function parseArgs(argv) {
  let appName = 'sequencer';
  let port = 3000;
  let openBrowser = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--open') {
      openBrowser = true;
    } else if (arg === '--port' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) {
        port = parsed;
      }
      i += 1;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number.parseInt(arg.slice(7), 10);
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) {
        port = parsed;
      }
    } else if (!arg.startsWith('-')) {
      appName = arg;
    }
  }

  return { appName, port, openBrowser };
}

function listAvailableApps() {
  if (!fs.existsSync(APPS_DIR)) return [];
  return fs
    .readdirSync(APPS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function resolveSafeFile(baseDir, reqPath) {
  const cleanPath = decodeURIComponent(reqPath.split('?')[0]);
  const relative = cleanPath.replace(/^\/+/, '') || 'index.html';
  const target = path.resolve(baseDir, relative);
  if (target !== baseDir && !target.startsWith(`${baseDir}${path.sep}`)) {
    return null;
  }
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    return path.join(target, 'index.html');
  }
  return target;
}

function injectReloadSnippet(html) {
  if (html.includes('</body>')) {
    return html.replace('</body>', `${RELOAD_SNIPPET}\n</body>`);
  }
  return `${html}\n${RELOAD_SNIPPET}\n`;
}

function startServer(appName, appDir, initialPort, openBrowser) {
  const clients = new Set();

  const server = http.createServer((req, res) => {
    const reqUrl = req.url || '/';
    const urlPath = reqUrl.split('?')[0];

    if (urlPath === '/__reload') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    let filePath = null;
    if (urlPath.startsWith('/shared/')) {
      filePath = resolveSafeFile(SHARED_DIR, urlPath.slice('/shared/'.length));
    } else {
      filePath = resolveSafeFile(appDir, urlPath);
    }

    if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';

    if (ext === '.html') {
      const html = fs.readFileSync(filePath, 'utf8');
      const body = Buffer.from(injectReloadSnippet(html), 'utf8');
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': body.length,
        'Cache-Control': 'no-cache',
      });
      res.end(body);
      return;
    }

    const stat = fs.statSync(filePath);
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Read error');
    });
    stream.pipe(res);
  });

  let debounceTimer = null;
  const notifyReload = () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      for (const client of clients) {
        client.write('event: reload\ndata: now\n\n');
      }
    }, 150);
  };

  const watchers = [appDir, SHARED_DIR]
    .filter((dir) => fs.existsSync(dir))
    .map((dir) =>
      fs.watch(dir, { recursive: true }, (_eventType, filename) => {
        if (filename && path.basename(filename) === '.DS_Store') return;
        notifyReload();
      }),
    );

  const tryListen = (port) => {
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        tryListen(port + 1);
      } else {
        console.error(err);
        process.exit(1);
      }
    });

    server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${port}`;
      const apps = listAvailableApps();
      console.log(`TEkno dev server running`);
      console.log(`  App:  ${appName} (${appDir})`);
      console.log(`  URL:  ${url}`);
      console.log(`  Apps: ${apps.join(', ') || '(none)'}`);
      if (openBrowser) {
        execFile('open', [url]);
      }
    });
  };

  const shutdown = () => {
    clearTimeout(debounceTimer);
    for (const w of watchers) w.close();
    for (const c of clients) c.end();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  tryListen(initialPort);
}

const { appName, port, openBrowser } = parseArgs(process.argv.slice(2));
const appDir = path.join(APPS_DIR, appName);

if (!fs.existsSync(appDir) || !fs.statSync(appDir).isDirectory()) {
  const apps = listAvailableApps();
  console.error(`App "${appName}" not found in ${APPS_DIR}.`);
  console.error(`Available apps: ${apps.join(', ') || '(none)'}`);
  process.exit(1);
}

startServer(appName, appDir, port, openBrowser);
