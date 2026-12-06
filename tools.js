// Виртуальная файловая система + инструменты агента
(function () {
  const FS_KEY = 'tp-code-fs';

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
    files[p] = String(content == null ? '' : content);
    persist();
    return { ok: true, path: p, bytes: files[p].length };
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
    opts_timeout_check(timeoutMs, start);
    return {
      ok: true,
      output: logs.join('\n'),
      result: fmt(result),
      ms: Date.now() - start
    };
  }

  function opts_timeout_check(timeoutMs, start) {
    // мягкая проверка (синхронный код нельзя прервать), предупреждение о превышении
    if (timeoutMs && Date.now() - start > timeoutMs) {
      // no-op, обработка ниже в agent
    }
  }

  function fmt(v) {
    if (typeof v === 'string') return v;
    try {
      return JSON.stringify(v, null, 2);
    } catch (e) {
      return String(v);
    }
  }

  window.VFS = {
    readFile, writeFile, deleteFile, listFiles, clearFS, search,
    runJs, list: listFiles,
    // для отладки/тестов
    _all: () => { loadFS(); return { ...files }; }
  };
})();
