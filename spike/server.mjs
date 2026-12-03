import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(HERE, '..');
const CACHE = path.join(PROJECT, '.cache');
const SAMPLES = path.join(HERE, 'samples');
const OUT = path.join(HERE, 'out');
const RECOVERY = path.join(HERE, 'recovery');
const PORT = Number(process.env.PORT || 8123);
const MAX_BODY = 256 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.xml': 'application/xml; charset=utf-8',
  '.ftl': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

function findUpstream() {
  const roots = [];
  for (const name of fs.existsSync(CACHE) ? fs.readdirSync(CACHE) : []) {
    const p = path.join(CACHE, name);
    if (!fs.statSync(p).isDirectory()) continue;
    if (fs.existsSync(path.join(p, 'onlyoffice.html'))) {
      roots.push(p);
      continue;
    }
    for (const child of fs.readdirSync(p)) {
      const q = path.join(p, child);
      if (fs.statSync(q).isDirectory() && fs.existsSync(path.join(q, 'onlyoffice.html'))) {
        roots.push(q);
      }
    }
  }
  for (const p of roots) {
    const version = fs.readdirSync(p).find((n) => /^9\.\d+\.\d+\.\d+-[0-9a-f]+$/.test(n));
    if (version && fs.existsSync(path.join(p, version, 'vendor'))) return { root: p, version };
  }
  throw new Error('找不到上游资源。请先解压到 .cache/upstream（含 onlyoffice.html 与 9.x.x.x-.../vendor）');
}

const upstream = findUpstream();
const UPSTREAM_ROOT = upstream.root;
const VERSION_DIR = upstream.version;

function safeJoin(base, rel) {
  const full = path.resolve(base, rel);
  const normalizedBase = path.resolve(base);
  if (full !== normalizedBase && !full.startsWith(normalizedBase + path.sep)) return null;
  return full;
}

function mimeFor(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

function parseRange(value, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(value || '');
  if (!m) return null;
  let start = m[1] === '' ? null : Number(m[1]);
  let end = m[2] === '' ? null : Number(m[2]);
  if (start === null && end === null) return null;
  if (start === null) {
    start = Math.max(0, size - end);
    end = size - 1;
  } else if (end === null || end >= size) {
    end = size - 1;
  }
  if (start < 0 || end < start || start >= size) return null;
  return { start, end };
}

async function serveFile(req, res, file, opts = {}) {
  let st;
  try {
    st = await fsp.stat(file);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  if (!st.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const headers = {
    'Content-Type': opts.contentType || mimeFor(file),
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': opts.cache || 'no-cache'
  };

  const range = req.headers.range ? parseRange(req.headers.range, st.size) : null;
  if (range) {
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${st.size}`;
    headers['Content-Length'] = range.end - range.start + 1;
    res.writeHead(206, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file, { start: range.start, end: range.end }).pipe(res);
    return;
  }

  headers['Content-Length'] = st.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY) {
      const err = new Error('body too large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function json(res, status, data) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

async function writeAtomic(dir, name, buf) {
  await fsp.mkdir(dir, { recursive: true });
  const target = safeJoin(dir, name);
  if (!target) throw new Error('bad path');
  const temp = target + '.tmp-' + process.pid + '-' + Date.now();
  await fsp.writeFile(temp, buf);
  await fsp.rename(temp, target);
  return target;
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = decodeURIComponent(url.pathname);
  let status = 200;

  res.on('finish', () => {
    const ms = Date.now() - started;
    if (!pathname.includes('/vendor/') || ms > 1500) {
      console.log(`${req.method} ${url.pathname} -> ${res.statusCode} ${ms}ms`);
    }
  });

  try {
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (pathname === '/') {
        return await serveFile(req, res, path.join(HERE, 'parent.html'), { cache: 'no-cache' });
      }
      if (pathname === '/parent.js') {
        return await serveFile(req, res, path.join(HERE, 'parent.js'), { cache: 'no-cache' });
      }
      if (pathname === '/__health') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('ok');
      }
      if (pathname === '/__version') {
        return json(res, 200, { version: VERSION_DIR, root: UPSTREAM_ROOT, port: PORT });
      }
      if (pathname === '/editor/onlyoffice.html') {
        return await serveFile(req, res, path.join(UPSTREAM_ROOT, 'onlyoffice.html'), { cache: 'no-cache' });
      }
      if (pathname.startsWith('/editor/assets/')) {
        const file = safeJoin(path.join(UPSTREAM_ROOT, 'assets'), pathname.slice('/editor/assets/'.length));
        if (!file) { status = 404; res.writeHead(404); return res.end(); }
        return await serveFile(req, res, file, { cache: 'public, max-age=3600' });
      }
      const vendorPrefix = `/editor/${VERSION_DIR}/vendor/`;
      if (pathname.startsWith(vendorPrefix)) {
        const file = safeJoin(path.join(UPSTREAM_ROOT, VERSION_DIR, 'vendor'), pathname.slice(vendorPrefix.length));
        if (!file) { status = 404; res.writeHead(404); return res.end(); }
        return await serveFile(req, res, file, { cache: 'public, max-age=31536000, immutable' });
      }
      if (pathname.startsWith('/__doc/')) {
        const name = pathname.slice('/__doc/'.length);
        const file = safeJoin(SAMPLES, name);
        if (!file) { res.writeHead(400); return res.end('Bad path'); }
        return await serveFile(req, res, file, { contentType: mimeFor(file), cache: 'no-store' });
      }
      if (pathname === '/__files') {
        const list = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir).map((name) => {
          const st = fs.statSync(path.join(dir, name));
          return { name, size: st.size, mtime: st.mtime.toISOString() };
        }) : [];
        return json(res, 200, { samples: list(SAMPLES), out: list(OUT), recovery: list(RECOVERY) });
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }

    if (req.method === 'POST') {
      if (pathname.startsWith('/__save/') || pathname.startsWith('/__recovery/')) {
        const kind = pathname.startsWith('/__save/') ? 'save' : 'recovery';
        const name = pathname.slice(kind === 'save' ? '/__save/'.length : '/__recovery/'.length);
        if (!/\.(docx|xlsx|pptx)$/i.test(name)) {
          return json(res, 400, { ok: false, error: 'unsupported extension' });
        }
        const body = await readBody(req);
        if (body.length < 4 || body[0] !== 0x50 || body[1] !== 0x4b) {
          return json(res, 400, { ok: false, error: 'not a zip/OOXML file', size: body.length });
        }
        const dir = kind === 'save' ? OUT : RECOVERY;
        const target = await writeAtomic(dir, name.replace(/[\\/]/g, '_'), body);
        if (kind === 'recovery') {
          const meta = {
            originalPath: path.join(SAMPLES, name),
            fileType: path.extname(name).slice(1).toLowerCase(),
            savedAtUtc: new Date().toISOString(),
            size: body.length,
            engine: VERSION_DIR
          };
          await fsp.writeFile(target + '.json', JSON.stringify(meta, null, 2));
        }
        console.log(`[${kind}] ${name} ${body.length} bytes -> ${target}`);
        return json(res, 200, { ok: true, size: body.length, target, at: new Date().toISOString() });
      }
      if (pathname === '/__shutdown') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('bye');
        setTimeout(() => process.exit(0), 100);
        return;
      }
    }

    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
  } catch (err) {
    status = err.status || 500;
    console.error('ERR', req.method, req.url, err);
    if (!res.headersSent) json(res, status, { ok: false, error: String(err.message || err) });
    else res.end();
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`M0 server http://127.0.0.1:${PORT}`);
  console.log(`upstream: ${UPSTREAM_ROOT}`);
  console.log(`version: ${VERSION_DIR}`);
});
