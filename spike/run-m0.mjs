import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8123);
const CDP_PORT = Number(process.env.CDP_PORT || 9222);
const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PROFILE = path.join(HERE, '.edge-profile');
const SHOTS = path.join(HERE, 'shots');
const REPORT = path.join(HERE, 'report.json');
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs, label = 'condition', interval = 500) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeoutMs) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(interval);
  }
  throw new Error(`timeout waiting for ${label} (${timeoutMs}ms); last=${String(last)}`);
}

class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.console = [];
    this.errors = [];
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = (e) => reject(new Error('websocket error'));
    });
    this.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
        return;
      }
      this.events.push(msg);
      if (msg.method === 'Page.javascriptDialogOpening') {
        this.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
      }
      if (msg.method === 'Runtime.consoleAPICalled') {
        const args = (msg.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ');
        this.console.push({ type: msg.params.type, text: args, at: Date.now() });
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        this.errors.push({
          text: d.text,
          description: d.exception?.description,
          url: d.url,
          line: d.lineNumber,
          column: d.columnNumber
        });
      }
      if (msg.method === 'Log.entryAdded') {
        const e = msg.params.entry;
        if (e.level === 'error') this.errors.push({ text: e.text, url: e.url, source: e.source });
      }
    };
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async init() {
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Log.enable');
    await this.send('Network.enable');
  }

  async eval(expression, awaitPromise = true) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
      userGesture: true
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    }
    return r.result?.value;
  }

  async navigate(url) {
    await this.send('Page.navigate', { url });
    await waitFor(async () => {
      try {
        return (await this.eval('document.readyState', false)) === 'complete';
      } catch {
        return false;
      }
    }, 30000, 'document ready');
  }

  async screenshot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await fsp.writeFile(file, Buffer.from(r.data, 'base64'));
  }

  async close() {
    try { await this.send('Page.close'); } catch {}
    try { this.ws.close(); } catch {}
  }
}

async function startEdge() {
  fs.rmSync(PROFILE, { recursive: true, force: true });
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--remote-allow-origins=*',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${PROFILE}`,
    '--window-size=1600,1000',
    'about:blank'
  ];
  const child = spawn(EDGE, args, { stdio: 'ignore' });
  await waitFor(async () => {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      return r.ok;
    } catch {
      return false;
    }
  }, 20000, 'CDP port');
  const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target');
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.init();
  return { child, cdp };
}

async function stopEdge(child) {
  try {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {}
  await sleep(500);
}

async function stateOf(cdp) {
  return cdp.eval('JSON.stringify(window.__test)', false).then((s) => JSON.parse(s));
}

async function runCase(cdp, test) {
  const params = new URLSearchParams({
    doc: test.doc,
    type: test.type,
    action: test.action || 'save',
    auto: '0',
    edit: test.edit ? '1' : '0'
  });
  if (test.recoveryMs) params.set('recoveryMs', String(test.recoveryMs));
  const url = `${BASE}/?${params}`;
  console.log(`\n=== ${test.name} ===\n${url}`);
  await cdp.navigate(url);
  const loaded = await waitFor(async () => {
    const s = await stateOf(cdp);
    return s.loaded || s.error;
  }, test.loadTimeout || 120000, `${test.name} editor loaded`);
  console.log('loaded state:', JSON.stringify(loaded));
  await cdp.screenshot(path.join(SHOTS, `${test.name}-loaded.png`));

  if (loaded.error) throw new Error(`editor error: ${loaded.error}`);

  if (test.edit) {
    await sleep(1500);
    if (test.steps) {
      for (const step of test.steps) {
        if (step.type === 'click') {
          await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: step.x, y: step.y, button: 'left', clickCount: 1 });
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: step.x, y: step.y, button: 'left', clickCount: 1 });
          await sleep(step.waitMs || 500);
        } else if (step.type === 'text') {
          await cdp.send('Input.insertText', { text: step.text });
          await sleep(step.waitMs || 500);
        } else if (step.type === 'key') {
          await cdp.send('Input.dispatchKeyEvent', {
            type: 'keyDown', key: step.key, code: step.code || step.key,
            windowsVirtualKeyCode: step.keyCode || 13, nativeVirtualKeyCode: step.keyCode || 13
          });
          await cdp.send('Input.dispatchKeyEvent', {
            type: 'keyUp', key: step.key, code: step.code || step.key,
            windowsVirtualKeyCode: step.keyCode || 13, nativeVirtualKeyCode: step.keyCode || 13
          });
          await sleep(step.waitMs || 500);
        }
      }
    } else {
      const rect = await cdp.eval(`(() => {
        const f = document.querySelector('#editor');
        const r = f.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height * 0.58, w: r.width, h: r.height };
      })()`, false);
      console.log('click at', rect);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
      await sleep(500);
      await cdp.send('Input.insertText', { text: test.editText || 'M0编辑测试' });
      await sleep(1000);
    }
    await cdp.screenshot(path.join(SHOTS, `${test.name}-edited.png`));
  }

  if (test.action === 'recovery') {
    await cdp.eval('window.__recoveryNow()');
    const s = await waitFor(async () => {
      const x = await stateOf(cdp);
      return x.recovery || x.error;
    }, 120000, `${test.name} recovery`);
    console.log('recovery state:', JSON.stringify(s));
  } else if (test.action === 'none') {
    await sleep(test.waitMs || 3000);
  } else {
    await cdp.eval('window.__saveNow()');
    const s = await waitFor(async () => {
      const x = await stateOf(cdp);
      return x.saved || x.error;
    }, 120000, `${test.name} save`);
    console.log('save state:', JSON.stringify(s));
  }

  if (test.holdMs) await sleep(test.holdMs);
  const final = await stateOf(cdp);
  await cdp.screenshot(path.join(SHOTS, `${test.name}-final.png`));
  return { test, state: final, console: cdp.console.slice(-80), errors: cdp.errors.slice(-40) };
}

async function main() {
  await fsp.mkdir(SHOTS, { recursive: true });
  await import('./server.mjs');
  await waitFor(async () => {
    try {
      const r = await fetch(`${BASE}/__health`);
      return r.ok;
    } catch {
      return false;
    }
  }, 15000, 'spike server');

  const samples = (await (await fetch(`${BASE}/__files`)).json()).samples.map((s) => s.name);
  console.log('samples:', samples);

  const tests = [];
  if (samples.includes('docx-basic.docx')) {
    tests.push({ name: 'docx-save', doc: 'docx-basic.docx', type: 'docx', action: 'save' });
    tests.push({ name: 'docx-edit-save', doc: 'docx-basic.docx', type: 'docx', action: 'save', edit: true });
    tests.push({ name: 'docx-recovery', doc: 'docx-basic.docx', type: 'docx', action: 'recovery' });
    tests.push({ name: 'docx-recovery-timer', doc: 'docx-basic.docx', type: 'docx', action: 'none', edit: true, recoveryMs: 3000, waitMs: 7000 });
  }
  if (samples.includes('xlsx-basic.xlsx')) {
    tests.push({ name: 'xlsx-save', doc: 'xlsx-basic.xlsx', type: 'xlsx', action: 'save' });
    tests.push({
      name: 'xlsx-edit-save', doc: 'xlsx-basic.xlsx', type: 'xlsx', action: 'save', edit: true,
      steps: [
        { type: 'click', x: 512, y: 246, waitMs: 400 },
        { type: 'click', x: 190, y: 250, waitMs: 400 },
        { type: 'text', text: '99', waitMs: 400 },
        { type: 'key', key: 'Enter', code: 'Enter', keyCode: 13, waitMs: 600 }
      ]
    });
  }
  if (samples.includes('pptx-basic.pptx')) {
    tests.push({ name: 'pptx-save', doc: 'pptx-basic.pptx', type: 'pptx', action: 'save' });
    tests.push({
      name: 'pptx-edit-save', doc: 'pptx-basic.pptx', type: 'pptx', action: 'save', edit: true,
      steps: [
        { type: 'click', x: 780, y: 430, waitMs: 700 },
        { type: 'text', text: 'M0编辑测试', waitMs: 700 },
        { type: 'key', key: 'Escape', code: 'Escape', keyCode: 27, waitMs: 500 }
      ]
    });
  }

  const filter = process.env.M0_FILTER || '';
  const selected = filter ? tests.filter((t) => t.name.includes(filter)) : tests;

  const { child, cdp } = await startEdge();
  const results = [];
  try {
    for (const test of selected) {
      try {
        const r = await runCase(cdp, test);
        results.push({ ok: !r.state.error, ...r });
      } catch (error) {
        console.error(`FAILED ${test.name}:`, error);
        results.push({ ok: false, test, error: String(error), console: cdp.console.slice(-80), errors: cdp.errors.slice(-40) });
        try { await cdp.screenshot(path.join(SHOTS, `${test.name}-failed.png`)); } catch {}
      }
    }
  } finally {
    await cdp.close();
    await stopEdge(child);
  }

  const report = {
    at: new Date().toISOString(),
    base: BASE,
    samples,
    results
  };
  await fsp.writeFile(REPORT, JSON.stringify(report, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== M0 summary: ${results.length - failed.length}/${results.length} passed ===`);
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.test.name}`, r.error || '');
  console.log(`report: ${REPORT}`);
  process.exit(failed.length ? 2 : 0);
}

main().catch(async (error) => {
  console.error(error);
  try { await fsp.writeFile(REPORT, JSON.stringify({ error: String(error), at: new Date().toISOString() }, null, 2)); } catch {}
  process.exit(1);
});
