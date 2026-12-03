(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search);
  var sid = params.get('sid') || '';
  var token = params.get('t') || '';
  var iframe = document.getElementById('editor');
  var loading = document.getElementById('loading');
  var fatalBox = document.getElementById('fatal');
  var fatalMessage = document.getElementById('fatalMessage');
  var fileNameEl = document.getElementById('fileName');
  var fileIcon = document.getElementById('fileIcon');
  var favicon = document.getElementById('favicon');
  var saveStateEl = document.getElementById('saveState');
  var saveButton = document.getElementById('saveButton');
  var toastEl = document.getElementById('toast');
  var recoveryBanner = document.getElementById('recoveryBanner');
  var recoveryText = document.getElementById('recoveryText');

  var status = null;
  var ready = false;
  var dirty = false;
  var busy = false;
  var saveSeq = 0;
  var pending = {};
  var heartbeatFails = 0;
  var toastTimer = null;
  var recoveryTimer = null;
  var heartbeatTimer = null;
  var closing = false;

  function showFatal(message) {
    fatalMessage.textContent = String(message || '未知错误');
    fatalBox.classList.add('show');
    loading.classList.remove('show');
  }

  function hideFatal() {
    fatalBox.classList.remove('show');
  }

  function toast(message, isError) {
    toastEl.textContent = message;
    toastEl.className = 'toast show' + (isError ? ' error' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.className = 'toast';
    }, isError ? 9000 : 4000);
  }

  function setState(text, cls) {
    saveStateEl.textContent = text;
    saveStateEl.className = 'state' + (cls ? ' ' + cls : '');
  }

  function updateDirty() {
    if (!ready) return;
    if (busy) {
      setState('保存中…', '');
    } else if (dirty) {
      setState('未保存', 'dirty');
    } else {
      setState('已保存', 'ok');
    }
  }

  function metaFor(type) {
    if (type === 'xlsx') {
      return { icon: '/icons/xlsx.svg', short: 'XLSX', label: 'Excel 表格' };
    }
    if (type === 'pptx') {
      return { icon: '/icons/pptx.svg', short: 'PPTX', label: 'PowerPoint 演示文稿' };
    }
    return { icon: '/icons/docx.svg', short: 'DOCX', label: 'Word 文档' };
  }

  function apiUrl(path) {
    return path + (path.indexOf('?') >= 0 ? '&' : '?') + 't=' + encodeURIComponent(token);
  }

  async function loadStatus() {
    var response = await fetch(apiUrl('/__status/' + encodeURIComponent(sid)), {
      cache: 'no-store',
      credentials: 'same-origin'
    });
    if (!response.ok) throw new Error('无法获取文档信息（HTTP ' + response.status + '）');
    return await response.json();
  }

  function documentType(type) {
    if (type === 'xlsx') return 'cell';
    if (type === 'pptx') return 'slide';
    return 'word';
  }

  function postConfig() {
    var docUrl = new URL(
      '/__doc/' + encodeURIComponent(sid) + '/' + encodeURIComponent(status.fileName),
      window.location.origin
    ).href + '?t=' + encodeURIComponent(token);
    var config = {
      document: {
        url: docUrl,
        title: status.fileName,
        fileType: status.fileType,
        key: sid + '-' + (Date.parse(status.mtimeUtc) || Date.now()),
        permissions: {
          edit: !status.readOnly,
          download: true,
          print: true
        }
      },
      documentType: documentType(status.fileType),
      editorConfig: {
        mode: status.readOnly ? 'view' : 'edit',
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
      },
      width: '100%',
      height: '100%'
    };
    iframe.contentWindow.postMessage({ type: 'onlyoffice-config', docConfig: config }, window.location.origin);
  }

  function requestSave(kind) {
    return new Promise(function (resolve, reject) {
      var requestId = kind + '-' + (++saveSeq);
      var timer = setTimeout(function () {
        delete pending[requestId];
        reject(new Error('保存超时'));
      }, 120000);
      pending[requestId] = {
        resolve: function (buffer) { clearTimeout(timer); resolve(buffer); },
        reject: function (error) { clearTimeout(timer); reject(error); }
      };
      iframe.contentWindow.postMessage({
        type: 'onlyoffice-save',
        requestId: requestId,
        format: status.fileType
      }, window.location.origin);
    });
  }

  async function saveBuffer(kind, buffer, force) {
    var endpoint = kind === 'recovery'
      ? '/__recovery/' + encodeURIComponent(sid)
      : '/__save/' + encodeURIComponent(sid);
    var url = apiUrl(endpoint) + (kind === 'save' && force ? '&force=1' : '');
    var headers = { 'Content-Type': mimeFor(status.fileType) };
    if (kind === 'save') {
      headers['X-Base-Mtime'] = status.mtimeUtc;
      headers['X-Base-Size'] = String(status.size);
    }
    var response = await fetch(url, {
      method: 'PUT',
      headers: headers,
      body: new Uint8Array(buffer),
      credentials: 'same-origin',
      cache: 'no-store'
    });
    var data = null;
    try { data = await response.json(); } catch (e) { data = null; }
    if (!response.ok || !data || !data.ok) {
      var error = new Error((data && data.message) || ('保存失败 HTTP ' + response.status));
      error.code = data && data.code;
      throw error;
    }
    return data;
  }

  function mimeFor(type) {
    if (type === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (type === 'pptx') return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }

  async function doSave(kind, preBuffer, force) {
    if (!ready) {
      if (kind === 'save') toast('编辑器还在加载，请稍候再保存', true);
      return;
    }
    if (busy) {
      if (kind === 'save') toast('正在保存，请稍候', false);
      return;
    }
    if (!status) return;
    if (status.readOnly && kind === 'save') {
      toast('文件是只读的', true);
      return;
    }

    busy = true;
    saveButton.disabled = true;
    updateDirty();
    try {
      var buffer = preBuffer || await requestSave(kind);
      var data = await saveBuffer(kind, buffer, force);
      if (kind === 'save') {
        status.size = data.size;
        status.mtimeUtc = data.mtime;
        dirty = false;
        updateDirty();
        if (data.savedAs) {
          toast('原文件被占用，已保存副本：\n' + data.savedAs, false);
        } else {
          toast('已保存到 ' + status.fileName, false);
        }
      } else {
        toast('已写恢复副本 ' + new Date().toLocaleTimeString(), false);
      }
      refreshRecoveryBanner();
    } catch (error) {
      if (kind === 'save' && error.code === 'conflict' && !force) {
        var overwrite = window.confirm('文件已被其他程序修改。\n\n选择“确定”覆盖原文件，选择“取消”保留当前修改。');
        if (overwrite) {
          busy = false;
          saveButton.disabled = false;
          await doSave('save', null, true);
          return;
        }
        toast('未保存：文件已被其他程序修改', true);
      } else if (kind === 'save') {
        toast((error.message || '保存失败') + '\n修改仍在编辑器中，可重试。', true);
      }
      setState(kind === 'save' ? '保存失败' : '恢复副本失败', 'error');
    } finally {
      busy = false;
      saveButton.disabled = status.readOnly;
      if (kind === 'save' && !dirty) updateDirty();
    }
  }

  async function refreshRecoveryBanner() {
    try {
      var response = await fetch(apiUrl('/__recovery/' + encodeURIComponent(sid)), {
        cache: 'no-store',
        credentials: 'same-origin'
      });
      if (!response.ok) return;
      var data = await response.json();
      if (!data.exists) {
        recoveryBanner.classList.remove('show');
        return;
      }
      var savedAt = Date.parse(data.savedAtUtc || '');
      var originalAt = Date.parse(status.mtimeUtc || '');
      if (savedAt && originalAt && savedAt <= originalAt) {
        recoveryBanner.classList.remove('show');
        return;
      }
      recoveryText.textContent = '发现 ' + (data.savedAtUtc ? new Date(data.savedAtUtc).toLocaleString() : '较早')
        + ' 的恢复副本，是否恢复？';
      recoveryBanner.classList.add('show');
    } catch (e) {
      // ignore
    }
  }

  async function restoreRecovery() {
    if (!confirm('恢复会先备份当前原文件，然后用恢复副本覆盖。继续？')) return;
    try {
      var response = await fetch(apiUrl('/__restore/' + encodeURIComponent(sid)), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store'
      });
      var data = await response.json();
      if (!response.ok || !data.ok) throw new Error((data && data.message) || ('HTTP ' + response.status));
      recoveryBanner.classList.remove('show');
      toast('已恢复。正在重新加载…', false);
      setTimeout(function () { window.location.reload(); }, 700);
    } catch (error) {
      toast('恢复失败：' + (error.message || error), true);
    }
  }

  async function discardRecovery() {
    if (!confirm('丢弃恢复副本后无法撤回。继续？')) return;
    try {
      var response = await fetch(apiUrl('/__discard-recovery/' + encodeURIComponent(sid)), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      recoveryBanner.classList.remove('show');
      toast('已丢弃恢复副本', false);
    } catch (error) {
      toast('丢弃失败：' + (error.message || error), true);
    }
  }

  function startHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(async function () {
      if (closing) return;
      try {
        var response = await fetch(apiUrl('/__heartbeat/' + encodeURIComponent(sid)), {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store'
        });
        if (response.ok) {
          heartbeatFails = 0;
        } else {
          heartbeatFails++;
        }
      } catch (e) {
        heartbeatFails++;
      }
      if (heartbeatFails >= 3) {
        setState('本地服务已停止', 'error');
      }
    }, 20000);
  }

  function startRecoveryTimer() {
    if (recoveryTimer) clearInterval(recoveryTimer);
    recoveryTimer = setInterval(function () {
      if (!closing && ready && dirty && !busy && status && !status.readOnly) {
        doSave('recovery');
      }
    }, 60000);
  }

  function bindMessage() {
    window.addEventListener('message', function (event) {
      if (!iframe.contentWindow || event.source !== iframe.contentWindow) return;
      if (event.origin !== window.location.origin) return;
      var data = event.data;
      if (!data || !data.type) return;

      if (data.type === 'onlyoffice-ready') {
        postConfig();
        return;
      }
      if (data.type === 'onlyoffice-document-ready') {
        ready = true;
        loading.classList.remove('show');
        saveButton.disabled = !!status.readOnly;
        setState(status.readOnly ? '只读' : '已保存', status.readOnly ? '' : 'ok');
        startHeartbeat();
        startRecoveryTimer();
        refreshRecoveryBanner();
        return;
      }
      if (data.type === 'onlyoffice-state-change') {
        dirty = !!data.modified;
        updateDirty();
        return;
      }
      if (data.type === 'onlyoffice-saved') {
        if (data.requestId && pending[data.requestId]) {
          var p = pending[data.requestId];
          delete pending[data.requestId];
          if (data.ok && data.buffer) p.resolve(data.buffer);
          else p.reject(new Error(data.error || '保存失败'));
          return;
        }
        // The editor's own Save button / autosave stream has no requestId.
        if (data.ok && data.buffer && !busy) {
          doSave('save', data.buffer);
        }
        return;
      }
      if (data.type === 'onlyoffice-saveas') {
        // The editor's built-in Save/Save As action produces a temporary
        // download URL; route that buffer back to /__save so the original
        // file is updated instead of silently downloading a copy.
        if (data.ok && data.buffer) {
          if (!busy) doSave('save', data.buffer);
        } else if (!data.ok) {
          toast('保存失败：' + (data.error || '未知错误'), true);
        }
        return;
      }
      if (data.type === 'onlyoffice-open-error') {
        showFatal(data.error || '文档打开失败');
        return;
      }
      if (data.type === 'onlyoffice-request-close') {
        return;
      }
    });
  }

  async function init() {
    if (!sid || !token) {
      showFatal('链接缺少会话信息。\n请通过资源管理器的“打开方式”重新打开文档。');
      return;
    }

    try {
      status = await loadStatus();
    } catch (error) {
      showFatal(error.message || String(error));
      return;
    }

    var meta = metaFor(status.fileType);
    fileIcon.src = meta.icon;
    fileIcon.alt = meta.short;
    fileIcon.title = meta.label;
    if (favicon) favicon.href = meta.icon;
    fileNameEl.textContent = status.fileName;
    document.title = status.fileName + ' (' + meta.short + ') - ONLYOFFICE Personal 文档编辑器';
    saveButton.disabled = true;

    bindMessage();
    iframe.addEventListener('error', function () {
      showFatal('编辑器页面加载失败。请确认安装目录中的 web/editor 资源完整。');
    });
    iframe.src = '/editor/onlyoffice.html?v=2';

    saveButton.addEventListener('click', function () { doSave('save'); });
    document.addEventListener('keydown', function (event) {
      // The editor iframe handles its own Ctrl+S; this covers focus on the shell.
      if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 's') {
        event.preventDefault();
        doSave('save');
      }
    });
    document.getElementById('fatalRetry').addEventListener('click', function () {
      hideFatal();
      window.location.reload();
    });
    document.getElementById('recoveryRestore').addEventListener('click', restoreRecovery);
    document.getElementById('recoveryDiscard').addEventListener('click', discardRecovery);

    window.addEventListener('beforeunload', function (event) {
      if (dirty) {
        event.preventDefault();
        event.returnValue = '';
      }
    });
    window.addEventListener('pagehide', function () {
      // Do not close the server session here: pagehide also fires on reload and
      // would make the reloaded page (and its recovery prompt) fail with 403.
      // Sessions expire by TTL / idle cleanup instead.
      closing = true;
    });
    window.addEventListener('pageshow', function () {
      closing = false;
    });
  }

  window.__oopener = {
    save: function () { return doSave('save'); },
    recovery: function () { return doSave('recovery'); },
    state: function () { return { ready: ready, dirty: dirty, busy: busy, status: status }; }
  };

  init();
})();

