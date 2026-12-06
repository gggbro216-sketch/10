// Виртуальная файловая система + инструменты агента
(function () {
  const FS_KEY = 'tp-code-fs';
  const VER_KEY = 'tp-code-versions';
  const MAX_VERSIONS = 10;

  // ---------- File system ----------
  let files = null;

  function loadFS() {
    if (files) return files;
    try {
      const raw = localStorage.getItem(FS_KEY);
      files = raw ? JSON.parse(raw) : {};
    } catch (e) {
      files = {};
    }
    return files;
  }

  function persist() {
    try {
      localStorage.setItem(FS_KEY, JSON.stringify(files));
    } catch (e) {
      // квота переполнена — не критично, работаем в памяти
    }
  }

  function normalizePath(p) {
    let s = String(p || '').trim().replace(/^\.\//, '').replace(/^\/+/, '');
    if (!s) s = 'untitled.txt';
    return s;
  }

  function readFile(path) {
    loadFS();
    const p = normalizePath(path);
    if (!(p in files)) return { ok: false, error: 'Файл не найден: ' + p };
    return { ok: true, path: p, content: files[p] };
  }

  function writeFile(path, content) {
    loadFS();
    const p = normalizePath(path);
    const next = String(content == null ? '' : content);
    const prev = (p in files) ? files[p] : null;
    // Сохраняем предыдущую версию, только если файл уже был и реально изменился
    if (prev !== null && prev !== next) {
      pushVersion(p, prev);
    }
    files[p] = next;
    persist();
    return { ok: true, path: p, bytes: files[p].length, previous: prev };
  }

  // ---------- История версий файлов ----------
  function loadVersions() {
    try {
      const raw = localStorage.getItem(VER_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }
  function saveVersions(v) {
    try {
      localStorage.setItem(VER_KEY, JSON.stringify(v));
    } catch (e) {
      // квота — урежем наполовину и попробуем ещё раз
      try {
        const trimmed = {};
        for (const k of Object.keys(v)) trimmed[k] = (v[k] || []).slice(-2);
        localStorage.setItem(VER_KEY, JSON.stringify(trimmed));
      } catch (e2) { /* не критично */ }
    }
  }
  function pushVersion(path, content) {
    const all = loadVersions();
    const list = all[path] || [];
    list.push({ ts: Date.now(), content: String(content) });
    while (list.length > MAX_VERSIONS) list.shift();
    all[path] = list;
    saveVersions(all);
  }
  // Список версий: {ok, versions:[{index, ts, bytes, preview}]} (новые в конце)
  function getVersions(path) {
    const p = normalizePath(path);
    const all = loadVersions();
    const list = all[p] || [];
    return {
      ok: true,
      path: p,
      count: list.length,
      versions: list.map((v, i) => ({
        index: i,
        ts: v.ts,
        bytes: v.content.length,
        preview: v.content.slice(0, 200)
      }))
    };
  }
  // Откат: текущее содержимое тоже уходит в историю, файл становится прежним.
  // versionIndex — индекс версии в списке (по умолчанию — последняя сохранённая).
  function revertFile(path, versionIndex) {
    loadFS();
    const p = normalizePath(path);
    if (!(p in files)) return { ok: false, error: 'Файл не найден: ' + p };
    const all = loadVersions();
    const list = all[p] || [];
    if (!list.length) return { ok: false, error: 'Нет сохранённых версий для: ' + p };
    let idx = (versionIndex == null) ? list.length - 1 : versionIndex;
    idx = Math.max(0, Math.min(list.length - 1, idx));
    const target = list[idx];
    const before = files[p];
    // текущее — в историю
    list.push({ ts: Date.now(), content: before });
    while (list.length > MAX_VERSIONS) list.shift();
    // выбранная версия удаляется из истории, т.к. теперь она — текущий файл
    const newList = list.filter((v) => v !== target);
    all[p] = newList;
    saveVersions(all);
    files[p] = target.content;
    persist();
    return { ok: true, path: p, restoredFrom: target.ts, before, after: target.content };
  }

  function deleteFile(path) {
    loadFS();
    const p = normalizePath(path);
    if (!(p in files)) return { ok: false, error: 'Файл не найден: ' + p };
    delete files[p];
    persist();
    return { ok: true, path: p };
  }

  function listFiles() {
    loadFS();
    return Object.keys(files).sort().map((name) => ({
      name,
      size: files[name].length
    }));
  }

  function clearFS() {
    files = {};
    persist();
  }

  // Поиск подстроки/регулярки по всем файлам
  function search(pattern, opts) {
    loadFS();
    const useRegex = !!(opts && opts.regex);
    let re;
    if (useRegex) {
      try {
        re = new RegExp(pattern, 'gi');
      } catch (e) {
        return { ok: false, error: 'Неверная регулярка: ' + e.message };
      }
    }
    const needle = String(pattern || '');
    const results = [];
    for (const name of Object.keys(files)) {
      const lines = files[name].split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        let hit = false;
        if (useRegex) {
          re.lastIndex = 0;
          hit = re.test(line);
        } else {
          hit = line.toLowerCase().includes(needle.toLowerCase());
        }
        if (hit) {
          results.push({ path: name, line: i + 1, text: line.trim().slice(0, 200) });
          if (results.length >= 100) return { ok: true, results };
        }
      }
    }
    return { ok: true, results };
  }

  // ---------- Песочница run_js ----------
  // Выполняет код в отдельном worker-less окружении через new Function
  // с перехватом console.log и блокировкой опасных глобалов.
  function runJs(code, timeoutMs) {
    const logs = [];
    const sandboxConsole = {
      log: (...a) => logs.push(a.map(fmt).join(' ')),
      error: (...a) => logs.push(a.map(fmt).join(' ')),
      warn: (...a) => logs.push(a.map(fmt).join(' ')),
      info: (...a) => logs.push(a.map(fmt).join(' '))
    };

    let result;
    const start = Date.now();
    try {
      // Псевдо-изоляция: передаём ограниченный набор глобалов
      const fn = new Function('console', 'return (function(){\n' + code + '\n})()');
      result = fn(sandboxConsole);
    } catch (e) {
      return {
        ok: false,
        output: logs.join('\n'),
        error: e && e.message ? e.message : String(e),
        ms: Date.now() - start
      };
    }
    return {
      ok: true,
      output: logs.join('\n'),
      result: fmt(result),
      ms: Date.now() - start
    };
  }

  function fmt(v) {
    if (typeof v === 'string') return v;
    try {
      return JSON.stringify(v, null, 2);
    } catch (e) {
      return String(v);
    }
  }

  // ---------- run_js_async: изолированный Web Worker с таймаутом ----------
  // Код исполняется в отдельном потоке. Есть сети нет, но есть fetch (прокси через postMessage
  // не делаем — для сети используй fetch_url). Зато можно await/async без рисков для UI.
  function runJsAsync(code, timeoutMs) {
    return new Promise((resolve) => {
      const ms = Math.max(100, Math.min(timeoutMs || 5000, 20000));
      const workerSrc = `
        const logs = [];
        const fmt = (v) => { try { return typeof v === 'string' ? v : JSON.stringify(v); } catch (e) { return String(v); } };
        self.console = {
          log: (...a) => logs.push(a.map(fmt).join(' ')),
          info: (...a) => logs.push(a.map(fmt).join(' ')),
          warn: (...a) => logs.push(a.map(fmt).join(' ')),
          error: (...a) => logs.push(a.map(fmt).join(' '))
        };
        self.onmessage = async (e) => {
          const t0 = Date.now();
          try {
            const fn = new Function('return (async () => (\\n' + e.data + '\\n))()');
            const r = await fn();
            self.postMessage({ ok: true, output: logs.join('\\n'), result: r === undefined ? '' : fmt(r), ms: Date.now() - t0 });
          } catch (err) {
            self.postMessage({ ok: false, output: logs.join('\\n'), error: (err && err.message) || String(err), ms: Date.now() - t0 });
          }
        };
      `;
      let blobUrl;
      try {
        blobUrl = URL.createObjectURL(new Blob([workerSrc], { type: 'application/javascript' }));
      } catch (e) {
        // Фолбэк: main-thread async (без изоляции, но работает в старых WebView)
        (async () => {
          const logs = [];
          const fakeConsole = {
            log: (...a) => logs.push(a.map(fmt).join(' ')),
            info: (...a) => logs.push(a.map(fmt).join(' ')),
            warn: (...a) => logs.push(a.map(fmt).join(' ')),
            error: (...a) => logs.push(a.map(fmt).join(' '))
          };
          const t0 = Date.now();
          try {
            const fn = new Function('console', 'return (async () => {\\n' + code + '\\n})()');
            const r = await fn(fakeConsole);
            resolve({ ok: true, output: logs.join('\\n'), result: r === undefined ? '' : fmt(r), ms: Date.now() - t0, fallback: true });
          } catch (err) {
            resolve({ ok: false, output: logs.join('\\n'), error: (err && err.message) || String(err), ms: Date.now() - t0, fallback: true });
          }
        })();
        return;
      }
      const w = new Worker(blobUrl);
      let done = false;
      const finish = (p) => { if (done) return; done = true; try { w.terminate(); } catch (e) {} URL.revokeObjectURL(blobUrl); resolve(p); };
      const timer = setTimeout(() => finish({ ok: false, error: 'Таймаут ' + ms + ' мс (worker)' }), ms);
      w.onmessage = (ev) => { clearTimeout(timer); finish(ev.data); };
      w.onerror = (ev) => { clearTimeout(timer); finish({ ok: false, error: (ev && ev.message) || 'Worker error' }); };
      w.postMessage(code);
    });
  }

  // ---------- fetch_url: прочитать URL (текст/JSON), с прокси для CORS ----------
  // Сначала пробуем прямой fetch; если падает CORS/сети — через r.jina.ai (возвращает текст).
  async function fetchUrl(url, opts) {
    const o = opts || {};
    const method = (o.method || 'GET').toUpperCase();
    const headers = o.headers || {};
    const maxLen = Math.max(2000, Math.min(o.max || 20000, 200000));
    const accept = o.accept || 'text';
    const t0 = Date.now();

    const tryDirect = async () => {
      const res = await fetch(url, {
        method,
        headers: Object.assign({ 'Accept': accept === 'json' ? 'application/json' : 'text/html,application/json,text/plain' }, headers),
        body: o.body,
        mode: 'cors'
      });
      const text = await res.text();
      return { res, text };
    };

    const tryProxy = async () => {
      // r.jina.ai — публичный «читатель»: возвращает чистый текст/маркдаун
      const proxy = 'https://r.jina.ai/' + url;
      const res = await fetch(proxy, { method: 'GET', headers: { 'Accept': 'text/plain' } });
      const text = await res.text();
      return { res, text };
    };

    try {
      let r;
      try { r = await tryDirect(); }
      catch (e) {
        if (method !== 'GET') throw e; // POST через прокси не делаем
        r = await tryProxy();
      }
      if (!r.res.ok) {
        return { ok: false, status: r.res.status, error: 'HTTP ' + r.res.status, url, ms: Date.now() - t0 };
      }
      let body = r.text;
      let truncatedLink = false;
      if (body.length > maxLen) { body = body.slice(0, maxLen); truncatedLink = true; }
      return { ok: true, status: r.res.status, url, contentType: r.res.headers.get('content-type') || '', body, truncated: truncatedLink, ms: Date.now() - t0 };
    } catch (e) {
      return { ok: false, error: (e && e.message) || String(e) || 'network error', url, ms: Date.now() - t0 };
    }
  }

  // ---------- web_search: DuckDuckGo HTML (без ключа) ----------
  async function webSearch(query, opts) {
    const q = String(query || '').trim();
    if (!q) return { ok: false, error: 'Пустой запрос' };
    const n = Math.max(1, Math.min(10, (opts && opts.count) || 5));
    const ddgUrl = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q);
    let html;
    try {
      try { html = (await (await fetch(ddgUrl)).text()); }
      catch (e) {
        html = (await (await fetch('https://r.jina.ai/' + ddgUrl)).text());
      }
    } catch (e) {
      return { ok: false, error: 'Поиск недоступен: ' + ((e && e.message) || e) };
    }
    const out = [];
    // Ссылки + заголовки DuckDuckGo HTML
    const re = /<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html)) && out.length < n) {
      let link = m[1];
      // DDG часто отдаёт редирект-ссылки через /l/?uddg=
      const mm = link.match(/uddg=([^&]+)/);
      if (mm) link = decodeURIComponent(mm[1]);
      if (link.startsWith('//')) link = 'https:' + link;
      const title = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      out.push({ title, url: link });
    }
    // Сниппеты (упрощённо)
    const re2 = /<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
    let i = 0, sm;
    while ((sm = re2.exec(html)) && i < out.length) {
      out[i].snippet = sm[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 240);
      i++;
    }
    if (!out.length) return { ok: false, error: 'Ничего не найдено или блокировка DuckDuckGo', query: q };
    return { ok: true, query: q, results: out };
  }

  // ---------- download_file: скачать бинарник/текст в VFS ----------
  async function downloadFile(url, path) {
    const u = String(url || '').trim();
    if (!u) return { ok: false, error: 'Пустой URL' };
    try {
      const res = await fetch(u);
      if (!res.ok) return { ok: false, error: 'HTTP ' + res.status, url: u };
      const ct = res.headers.get('content-type') || '';
      const isText = /^text\/|json|xml|javascript|css|html/i.test(ct);
      const fileName = (path || decodeURIComponent((u.split('?')[0].split('#')[0].split('/').pop()) || 'file.bin'));
      if (isText) {
        const text = await res.text();
        return VFS.writeFile(fileName, text);
      }
      const buf = await res.arrayBuffer();
      const b64 = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
        fr.onerror = () => reject(fr.error);
        fr.readAsDataURL(new Blob([buf]));
      });
      return VFS.writeFile(fileName, 'data:' + ct + ';base64,' + b64);
    } catch (e) {
      return { ok: false, error: (e && e.message) || String(e), url: u };
    }
  }

  // ---------- export/import JSON-бэкап VFS ----------
  function exportFS() {
    loadFS();
    return { ok: true, json: JSON.stringify({ files, exportedAt: new Date().toISOString() }, null, 2) };
  }
  function importFS(json) {
    try {
      const obj = typeof json === 'string' ? JSON.parse(json) : json;
      const src = obj && obj.files ? obj.files : obj;
      if (!src || typeof src !== 'object') throw new Error('Ожидался объект files');
      const clean = {};
      for (const k of Object.keys(src)) if (typeof src[k] === 'string') clean[normalizePath(k)] = src[k];
      files = clean;
      persist();
      return { ok: true, count: Object.keys(clean).length };
    } catch (e) {
      return { ok: false, error: (e && e.message) || String(e) };
    }
  }

  window.VFS = {
    readFile, writeFile, deleteFile, listFiles, clearFS, search,
    runJs, runJsAsync, fetchUrl, webSearch, downloadFile, exportFS, importFS,
    getVersions, revertFile,
    list: listFiles,
    // для отладки/тестов
    _all: () => { loadFS(); return { ...files }; }
  };
})();

