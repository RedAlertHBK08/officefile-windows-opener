'use strict';

const params = new URLSearchParams(location.search);
const doc = params.get('doc') || 'docx-basic.docx';
const type = (params.get('type') || doc.split('.').pop() || 'docx').toLowerCase();
const action = params.get('action') || 'save';
const auto = params.get('auto') !== '0';
const edit = params.get('edit') === '1';
const recoveryMs = Number(params.get('recoveryMs') || 0);
const iframe = document.getElementById('editor');
const statusEl = document.getElementById('status');

const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

const state = {
  doc,
  type,
  edit,
  action,
  ready: false,
  loaded: false,
  dirty: false,
  saved: null,
  recovery: null,
  error: null,
  lastEvent: null,
  console: []
};

window.__test = state;

const pending = new Map();
let seq = 0;
let busy = false;
let autoSaveTimer = null;
let recoveryTimer = null;

function setStatus(html) {
  statusEl.innerHTML = html;
}

function refreshStatus() {
  const lines = [
    `<b>${doc}</b> (${type})`,
    state.error ? `<span class="err">ERROR: ${state.error}</span>` : '',
    state.loaded ? '<span class="ok">编辑器已加载</span>' : '加载中…',
    state.dirty ? '有未保存修改' : '',
    state.saved ? `<span class="ok">已保存 ${state.saved.size} bytes</span>` : '',
    state.recovery ? `<span class="ok">恢复副本 ${state.recovery.size} bytes</span>` : '',
    state.lastEvent ? `event: ${state.lastEvent}` : ''
  ].filter(Boolean);
  setStatus(lines.join('<br>'));
}

function fail(error) {
  state.error = String((error && error.message) || error);
  refreshStatus();
  console.error('[M0]', state.error);
}

function postConfig() {
  const editorConfig = {
    mode: 'edit',
    lang: 'zh-CN',
    user: { id: 'local-user', name: '本地用户' },
    customization: {
      autosave: false,
      forcesave: false,
      plugins: false,
      feedback: false,
      chat: false,
      comments: true,
      help: false,
      compactHeader: false
    }
  };
  const documentType = type === 'xlsx' ? 'cell' : type === 'pptx' ? 'slide' : 'word';
  const config = {
    document: {
      url: new URL(`/__doc/${encodeURIComponent(doc)}`, location.origin).href,
      title: doc,
      fileType: type,
      key: `m0-${type}-${Date.now()}`,
      permissions: { edit: true, download: true, print: true }
    },
    documentType,
    editorConfig,
    width: '100%',
    height: '100%'
  };
  iframe.contentWindow.postMessage({ type: 'onlyoffice-config', docConfig: config }, location.origin);
}

function requestSave(kind) {
  return new Promise((resolve, reject) => {
    const requestId = `m0-${kind}-${++seq}`;
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error(`${kind} timeout`));
    }, 120000);
    pending.set(requestId, {
      resolve: (buf) => { clearTimeout(timer); resolve(buf); },
      reject: (err) => { clearTimeout(timer); reject(err); }
    });
    iframe.contentWindow.postMessage({
      type: 'onlyoffice-save',
      requestId,
      format: type
    }, location.origin);
  });
}

async function doSave(kind) {
  if (busy) return null;
  busy = true;
  refreshStatus();
  try {
    const buffer = await requestSave(kind);
    const endpoint = kind === 'recovery'
      ? `/__recovery/${encodeURIComponent(doc)}`
      : `/__save/${encodeURIComponent(doc)}`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': MIME[type] || 'application/octet-stream' },
      body: new Uint8Array(buffer)
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(`${kind} HTTP ${response.status}: ${JSON.stringify(data)}`);
    const record = { ...data, bytes: buffer.byteLength, at: Date.now() };
    if (kind === 'save') {
      state.saved = record;
      state.save = record;
      state.dirty = false;
    } else {
      state.recovery = record;
    }
    refreshStatus();
    return record;
  } catch (error) {
    fail(error);
    return null;
  } finally {
    busy = false;
  }
}

window.__saveNow = () => doSave('save');
window.__recoveryNow = () => doSave('recovery');
window.__state = () => state;

window.addEventListener('message', async (event) => {
  if (!iframe.contentWindow || event.source !== iframe.contentWindow) return;
  const data = event.data;
  if (!data || !data.type) return;
  state.lastEvent = data.type;
  refreshStatus();

  if (data.type === 'onlyoffice-ready') {
    state.ready = true;
    postConfig();
    return;
  }

  if (data.type === 'onlyoffice-document-ready') {
    state.loaded = true;
    refreshStatus();
    if (auto && action === 'save') {
      autoSaveTimer = setTimeout(() => { autoSaveTimer = null; window.__saveNow(); }, 3000);
    } else if (auto && action === 'recovery') {
      setTimeout(() => { window.__recoveryNow(); }, 1500);
    }
    if (recoveryMs > 0) {
      recoveryTimer = setInterval(() => {
        if (state.dirty && !busy) window.__recoveryNow();
      }, recoveryMs);
    }
    return;
  }

  if (data.type === 'onlyoffice-state-change') {
    state.dirty = !!data.modified;
    refreshStatus();
    return;
  }

  if (data.type === 'onlyoffice-saved') {
    const req = data.requestId && pending.get(data.requestId);
    if (req) {
      pending.delete(data.requestId);
      if (data.ok && data.buffer) req.resolve(data.buffer);
      else req.reject(new Error(data.error || 'save failed'));
    }
    return;
  }

  if (data.type === 'onlyoffice-open-error') {
    fail(data.error || 'open error');
    return;
  }

  if (data.type === 'onlyoffice-request-close') {
    return;
  }
});

window.addEventListener('error', (event) => {
  fail(event.error || event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  fail(event.reason || 'unhandled rejection');
});

refreshStatus();
iframe.src = '/editor/onlyoffice.html';
