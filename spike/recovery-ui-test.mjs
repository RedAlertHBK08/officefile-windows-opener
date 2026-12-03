import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const DIST = 'D:\\Dev\\onlyoffice-personal-opener\\dist';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CDP_PORT = 9444;
const PROFILE = path.join(DIST, '.edge-recovery-profile');
const BASE = 'http://127.0.0.1:8090';
const TIMER_TEST = process.env.TIMER_TEST === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout, label) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { const v = await fn(); if (v) return v; } catch {}
    await sleep(400);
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
        const p = this.pending.get(m.id); if (!p) return;
        this.pending.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
        return;
      }
      if (m.method === 'Page.javascriptDialogOpening') this.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
      if (m.method === 'Runtime.exceptionThrown') this.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled') this.console.push((m.params.args || []).map((a) => a.value ?? a.description).join(' '));
    };
  }
  send(method, params = {}, timeout = 20000) {
    return new Promise((res, rej) => {
      const id = ++this.id;
      const t = setTimeout(() => { this.pending.delete(id); rej(new Error('cdp timeout ' + method)); }, timeout);
      this.pending.set(id, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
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
  await fsp.mkdir(path.join(DIST, 'prod-shots'), { recursive: true });
  const state = fs.readFileSync(path.join(DIST, 'state', 'server.txt'), 'utf8');
  const secret = /secret=([0-9a-f]+)/.exec(state)[1];
  const testPath = path.join(DIST, 'test-recovery-ui.docx');
  fs.copyFileSync('D:\\Dev\\onlyoffice-personal-opener\\spike\\samples\\docx-basic.docx', testPath);
  const b64 = Buffer.from(testPath, 'utf8').toString('base64url');
  const [sid, token] = (await (await fetch(`${BASE}/__open?k=${secret}&p=${b64}`)).text()).split('|');
  console.log('session', sid);

  fs.rmSync(PROFILE, { recursive: true, force: true });
  const child = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-allow-origins=*', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${PROFILE}`,
    '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
  let cdp;
  try {
    await waitFor(async () => { try { return (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok; } catch { return false; } }, 20000, 'cdp');
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    cdp = new Cdp(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await cdp.connect();
    globalThis.__cdp = cdp;
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Log.enable');
    if (TIMER_TEST) {
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `(() => { const orig = window.setInterval; window.setInterval = function (fn, ms) { return orig(fn, ms === 60000 ? 2500 : ms, ...Array.prototype.slice.call(arguments, 2)); }; })();`
      });
    }
    const url = `${BASE}/?sid=${encodeURIComponent(sid)}&t=${encodeURIComponent(token)}`;
    await cdp.send('Page.navigate', { url });
    await waitFor(async () => await cdp.eval(`document.getElementById('saveState') && document.getElementById('saveState').textContent.indexOf('已保存') >= 0`), 120000, 'loaded');
    await sleep(1500);

    const rect = await cdp.eval(`(() => { const f=document.getElementById('editor'); const r=f.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height*0.58}; })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await sleep(400);
    await cdp.send('Input.insertText', { text: '恢复UI测试' });
    await sleep(700);
    if (TIMER_TEST) {
      // The app's 60s recovery interval is shortened to 2.5s by the injected
      // setInterval shim above; wait for the timer to fire on its own.
      await sleep(7000);
      const status = await (await fetch(`${BASE}/__recovery/${encodeURIComponent(sid)}?t=${encodeURIComponent(token)}`)).json();
      console.log('timer recovery status', JSON.stringify(status));
      await cdp.shot(path.join(DIST, 'prod-shots', 'recovery-timer.png'));
      if (!status.exists) throw new Error('60s recovery timer did not write a recovery copy');
    } else {
      await cdp.eval(`window.__oopener.recovery()`, true);
      await sleep(1500);
      await cdp.shot(path.join(DIST, 'prod-shots', 'recovery-written.png'));

      // Reload; recovery banner should appear.
      await cdp.send('Page.reload');
      await sleep(6000);
      console.log('after reload state', await cdp.eval(`JSON.stringify({
        ready: document.readyState,
        save: document.getElementById('saveState') && document.getElementById('saveState').textContent,
        loading: document.getElementById('loading') && document.getElementById('loading').className,
        fatal: document.getElementById('fatalMessage') && document.getElementById('fatalMessage').textContent,
        href: location.href
      })`));
      await cdp.shot(path.join(DIST, 'prod-shots', 'recovery-reloading.png'));
      await waitFor(async () => await cdp.eval(`document.getElementById('saveState') && document.getElementById('saveState').textContent.indexOf('已保存') >= 0`), 120000, 'reloaded');
      await sleep(1000);
      const banner = await cdp.eval(`document.getElementById('recoveryBanner').classList.contains('show')`);
      const bannerText = await cdp.eval(`document.getElementById('recoveryText').textContent`);
      console.log('banner', banner, bannerText);
      await cdp.shot(path.join(DIST, 'prod-shots', 'recovery-banner.png'));
      if (!banner) throw new Error('recovery banner not shown');

      await cdp.eval(`document.getElementById('recoveryRestore').click()`);
      await waitFor(async () => {
        try { return !(await cdp.eval(`document.getElementById('recoveryBanner').classList.contains('show')`)); } catch { return false; }
      }, 60000, 'restore');
      await sleep(2500);
      console.log('restored');
    }
  } finally {
    try { cdp?.ws.close(); } catch {}
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  }
  console.log('saved size', fs.statSync(testPath).size);
}

main().catch((e) => {
  console.error(e);
  const c = globalThis.__cdp;
  if (c) { console.log('console', JSON.stringify(c.console)); console.log('errors', JSON.stringify(c.errors)); }
  process.exit(1);
});
