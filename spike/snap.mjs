import fs from 'node:fs';
const port = 9222;
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find((t) => t.type === 'page');
if (!page) { console.log('no page'); process.exit(1); }
console.log(page.url);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id);
    m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
  }
};
function send(method, params = {}, timeoutMs = 8000) {
  return new Promise((res, rej) => {
    const i = ++id;
    const t = setTimeout(() => { pending.delete(i); rej(new Error('timeout ' + method)); }, timeoutMs);
    pending.set(i, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
}
try {
  const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync('D:/Dev/onlyoffice-personal-opener/spike/shots/stuck.png', Buffer.from(shot.data, 'base64'));
  console.log('screenshot saved');
} catch (e) { console.log('screenshot err', e.message); }
try {
  const r = await send('Runtime.evaluate', { expression: 'document.title', returnByValue: true }, 5000);
  console.log('title', JSON.stringify(r.result));
} catch (e) { console.log('eval err', e.message); }
try {
  const r = await send('Runtime.evaluate', { expression: 'JSON.stringify(window.__test)', returnByValue: true }, 5000);
  console.log('test', JSON.stringify(r.result));
} catch (e) { console.log('test eval err', e.message); }
ws.close();
