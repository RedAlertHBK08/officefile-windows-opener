import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const DIST = process.env.TEST_DIST || 'D:\\Dev\\onlyoffice-personal-opener\\dist';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9333;
const PROFILE = path.join(DIST, '.edge-prod-profile');
const SHOTS = path.join(DIST, 'prod-shots');
const BASE = 'http://127.0.0.1:8090';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout, label) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { const v = await fn(); if (v) return v; } catch {}
    await sleep(500);
  }
  throw new Error('timeout: ' + label);
}

class Cdp {
  constructor(url) { this.url = url; this.id = 0; this.pending = new Map(); this.errors = []; this.console = []; }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id) {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
        return;
      }
      if (m.method === 'Page.javascriptDialogOpening') {
        this.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
      }
      if (m.method === 'Runtime.exceptionThrown') {
        this.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      }
      if (m.method === 'Runtime.consoleAPICalled') {
        this.console.push((m.params.args || []).map((a) => a.value ?? a.description).join(' '));
      }
    };
  }
  send(method, params = {}, timeout = 20000) {
    return new Promise((res, rej) => {
      const id = ++this.id;
      const t = setTimeout(() => { this.pending.delete(id); rej(new Error('cdp timeout ' + method)); }, timeout);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(t); res(v); },
        reject: (e) => { clearTimeout(t); rej(e); }
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, awaitPromise = false) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  }
  async shot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await fsp.writeFile(file, Buffer.from(r.data, 'base64'));
  }
}

async function main() {
  await fsp.mkdir(SHOTS, { recursive: true });
  const state = fs.readFileSync(path.join(DIST, 'state', 'server.txt'), 'utf8');
  const port = /port=(\d+)/.exec(state)[1];
  const secret = /secret=([0-9a-f]+)/.exec(state)[1];
  if (port !== '8090') throw new Error('unexpected port ' + port);

  const TYPE = process.env.TEST_TYPE || 'docx';
  const SAMPLE = path.join('D:\\Dev\\onlyoffice-personal-opener\\spike\\samples', TYPE + '-basic.' + TYPE);
  const testPath = path.join(DIST, 'test-web.' + TYPE);
  fs.copyFileSync(SAMPLE, testPath);
  const p = Buffer.from(testPath, 'utf8').toString('base64url');
  const open = await (await fetch(`${BASE}/__open?k=${secret}&p=${p}`)).text();
  const [sid, token] = open.split('|');
  console.log('session', sid, 'token len', token.length);

  fs.rmSync(PROFILE, { recursive: true, force: true });
  const child = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-allow-origins=*', `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${PROFILE}`, '--window-size=1600,1000', 'about:blank'
  ], { stdio: 'ignore' });

  let cdp;
  try {
    await waitFor(async () => {
      try { return (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok; } catch { return false; }
    }, 20000, 'cdp');
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const page = list.find((t) => t.type === 'page');
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.connect();
    globalThis.__cdp = cdp;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');

    const url = `${BASE}/?sid=${encodeURIComponent(sid)}&t=${encodeURIComponent(token)}`;
    await cdp.send('Page.navigate', { url });
    await waitFor(async () => {
      return await cdp.eval(`document.getElementById('saveState') && document.getElementById('saveState').textContent.indexOf('已保存') >= 0`);
    }, 120000, 'editor ready');
    await cdp.shot(path.join(SHOTS, 'loaded.png'));
    console.log('loaded');
    await sleep(2000);

    // Save without edits first.
    await cdp.eval(`document.getElementById('saveButton').click()`);
    try {
      await waitFor(async () => {
        return await cdp.eval(`document.getElementById('saveState').textContent.indexOf('已保存') >= 0`);
      }, 30000, 'save complete');
    } catch (e) {
      console.log('state', await cdp.eval(`JSON.stringify({save:document.getElementById('saveState').textContent,toast:document.getElementById('toast').textContent})`));
      console.log('debug state', await cdp.eval(`JSON.stringify(window.__oopener && window.__oopener.state())`));
      throw e;
    }
    console.log('save button ok');

    // Click into the document and insert text, then save.
    if (TYPE === 'docx') {
    const rect = await cdp.eval(`(() => {
      const f = document.getElementById('editor');
      const r = f.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height * 0.58 };
    })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await sleep(500);
    await cdp.send('Input.insertText', { text: '生产外壳测试' });
    await sleep(800);
    await cdp.shot(path.join(SHOTS, 'edited.png'));
    await cdp.eval(`document.getElementById('saveButton').click()`);
    await waitFor(async () => {
      return await cdp.eval(`document.getElementById('saveState').textContent.indexOf('已保存') >= 0`);
    }, 60000, 'save edited');
    await cdp.shot(path.join(SHOTS, 'saved.png'));
    console.log('edit+save ok');
    }
    console.log('errors', JSON.stringify(cdp.errors));
  } finally {
    try { cdp?.ws.close(); } catch {}
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  }
  console.log('saved file size', fs.statSync(testPath).size);
}

main().catch((e) => {
  console.error(e);
  const c = globalThis.__cdp;
  if (c) {
    console.log('console events:', JSON.stringify(c.console));
    console.log('page errors:', JSON.stringify(c.errors));
  }
  process.exit(1);
});

