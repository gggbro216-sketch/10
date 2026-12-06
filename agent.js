// Цикл агента: сообщение → tool_calls → результаты → финальный ответ
(function () {
  const BASE_SYSTEM_PROMPT = `Ты — ИИ-агент в мобильном приложении TokenPlan Code. Это рабочая среда как Claude Code, но всё выполняется прямо на телефоне пользователя.

У тебя есть виртуальная файловая система проекта (сохраняется в localStorage) и инструменты:
- list_files: список файлов проекта
- read_file(path): прочитать файл
- write_file(path, content): записать/перезаписать файл целиком
- delete_file(path): удалить файл
- search(pattern, regex): поиск строки/регулярки по всем файлам
- run_js(code): выполнить синхронный JavaScript (console.log попадёт в вывод)
- run_js_async(code, timeout_ms): выполнить async JS в Worker (можно await Promise, таймаут до 20 с)
- fetch_url(url, method?, headers?, body?, accept?, max?): прочитать веб-страницу/API/JSON. При CORS — авто-прокси через r.jina.ai.
- web_search(query, count?): поиск в DuckDuckGo (без ключа), до 10 результатов.
- download_file(url, path?): скачать файл в виртуальную ФС.
- export_fs / import_fs(json): резервная копия всех файлов проекта (JSON).
- update_memory(text, mode?): сохранить/дополнить память проекта (факты между чатами; mode: "replace"|"append").
- read_memory: прочитать сохранённую память проекта.

Правила:
1. Думай пошагово, но пиши коротко. Сначала план, потом действия.
2. Прежде чем изменить существующий файл — прочитай его (read_file).
3. После правки — проверь (search или run_js), если это возможно.
4. Не выдумывай результаты: выводи только то, что реально вернули инструменты.
5. Отвечай на языке пользователя. Код и имена файлов — латиницей.
6. Не проси пользователя «поставить Node/Python» — работаем только через run_js.
7. Работай до результата: число шагов не ограничено, но не повторяй один и тот же вызов с теми же аргументами — меняй подход.

ПЛАНИРОВАНИЕ (важно):
- Если задача требует больше одного действия (построить сайт, отладить код, собрать данные), СНАЧАЛА составь короткий пронумерованный план: 3–7 пунктов с проверяемым результатом. Выведи план в чат и сразу вызови инструмент plan_steps, чтобы он показался в панели у пользователя.
- Работай по этому плану. Когда пункт выполнен — снова вызови plan_steps с тем же массивом steps и увеличившимся index (номер следующего пункта) или status:"done".
- Если по ходу выясняется, что план неверный — перепиши его через plan_steps (планы можно менять, это нормально) и коротко объясни в чате почему.
- Простую задачу (один вызов инструмента) можно выполнять без плана.

Если задача — сгенерировать сайт/игру: пиши index.html, style.css, app.js прямо в файловую систему.
Если задача — про данные/алгоритм: пиши .js файл и прогоняй через run_js.`;

  // Собирает итоговый system-prompt: базовый + профиль задачи + кастомные инструменты
  function buildSystemPrompt(settings) {
    var prompt = BASE_SYSTEM_PROMPT;
    prompt += '\n\nКАК ВЫБИРАТЬ ИНСТРУМЕНТ (не путайся):'
      + '\n- Понять структуру → list_files. Прочитать файл → read_file.'
      + '\n- Новая фича/файл → write_file. Мелкая правка → edit_file (search = точный фрагмент).'
      + '\n- Выполнить/проверить JS → run_js. Загрузить по URL → fetch_url. Найти в интернете → web_search.'
      + '\n- План изменился → set_plan. Долговременный факт проекта → update_memory.'
      + '\n- Сверстал/поправил интерфейс → screenshot_page: увидишь реальные координаты элементов и проблемы вёрстки (выход за экран, крошечные блоки). Обязательно проверяй себя после вёрстки.'
      + '\n- Пользователь прислал фото → оно уже есть в сообщении. Файлы, добавленные пользователем, лежат в проекте (list_files).'
      + '\nПравило: сначала прочитай (read_file), потом правь. Не пиши вслепую.';
    var prof = (window.Settings && Settings.getProfile) ? Settings.getProfile(settings && settings.profile) : null;
    if (prof && prof.hint) {
      prompt += '\n\nПРОФИЛЬ ЗАДАЧИ («' + prof.label + '»):\n- ' + prof.hint;
    }
    var customs = (window.Settings && Settings.loadCustomTools) ? Settings.loadCustomTools() : [];
    if (customs.length) {
      prompt += '\n\nДОПОЛНИТЕЛЬНЫЕ ИНСТРУМЕНТЫ (заданы пользователем, вызывай как обычные):';
      for (var i = 0; i < customs.length; i++) {
        prompt += '\n- ' + customs[i].name + '(' + (customs[i].params || '{}') + '): ' + (customs[i].description || '');
      }
    }
    return prompt;
  }
  const SYSTEM_PROMPT = BASE_SYSTEM_PROMPT;

  const TOOLS = [
    { type: 'function', function: { name: 'list_files', description: 'Список файлов проекта', parameters: { type: 'object', properties: {} } } },
    { type: 'function', function: {
      name: 'read_file', description: 'Прочитать содержимое файла',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }
    } },
    { type: 'function', function: {
      name: 'write_file', description: 'Записать файл (создать или перезаписать полностью)',
      parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] }
    } },
    { type: 'function', function: {
      name: 'delete_file', description: 'Удалить файл',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }
    } },
    { type: 'function', function: {
      name: 'search', description: 'Поиск по всем файлам (подстрока или regex)',
      parameters: { type: 'object', properties: { pattern: { type: 'string' }, regex: { type: 'boolean' } }, required: ['pattern'] }
    } },
    { type: 'function', function: {
      name: 'run_js', description: 'Выполнить синхронный JavaScript-код (console.log/return показываются)',
      parameters: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] }
    } },
    { type: 'function', function: {
      name: 'run_js_async',
      description: 'Выполнить async JavaScript в изолированном Web Worker (можно await fetch? нет; для сети используй fetch_url). Таймаут по умолчанию 5 с.',
      parameters: {
        type: 'object',
        properties: { code: { type: 'string' }, timeout_ms: { type: 'number' } },
        required: ['code']
      }
    } },
    { type: 'function', function: {
      name: 'fetch_url',
      description: 'Скачать содержимое URL (текст/HTML/JSON). При CORS-ошибке автоматически идёт через r.jina.ai.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          method: { type: 'string', enum: ['GET','POST','PUT','DELETE'] },
          headers: { type: 'object' },
          body: { type: 'string' },
          accept: { type: 'string', enum: ['text','json'] },
          max: { type: 'number' }
        },
        required: ['url']
      }
    } },
    { type: 'function', function: {
      name: 'web_search',
      description: 'Веб-поиск (DuckDuckGo, без ключа). Возвращает топ-N результатов с заголовком/URL/сниппетом.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' }, count: { type: 'number' } },
        required: ['query']
      }
    } },
    { type: 'function', function: {
      name: 'download_file',
      description: 'Скачать файл из интернета и сохранить в виртуальную ФС (текст как есть, бинарь — data:-URL).',
      parameters: { type: 'object', properties: { url: { type: 'string' }, path: { type: 'string' } }, required: ['url'] }
    } },
    { type: 'function', function: {
      name: 'export_fs',
      description: 'Экспортировать все файлы проекта в JSON-строку (бэкап в чат).',
      parameters: { type: 'object', properties: {} }
    } },
    { type: 'function', function: {
      name: 'plan_steps',
      description: 'Объявить или обновить план работы (3–7 шагов). Вызывай в начале сложной задачи и после каждого выполненного шага.',
      parameters: {
        type: 'object',
        properties: {
          steps: { type: 'array', items: { type: 'string' }, description: 'Список шагов (коротко, с проверяемым результатом)' },
          index: { type: 'number', description: 'Номер текущего шага (0-based). Не указывай, если задача завершена.' },
          status: { type: 'string', enum: ['in_progress', 'done'], description: 'Статус плана: в работе или всё выполнено' },
          note: { type: 'string', description: 'Однострочный комментарий о прогрессе (опционально)' }
        },
        required: ['steps']
      }
    } },
    { type: 'function', function: {
      name: 'import_fs',
      description: 'Импортировать весь проект из JSON-строки (заменяет текущую ФС).',
      parameters: { type: 'object', properties: { json: { type: 'string' } }, required: ['json'] }
    } },
    { type: 'function', function: {
      name: 'update_memory',
      description: 'Сохранить в память проекта факты о нём (назначение, структура, принятые решения) — они будут видны в следующих чатах. Короткие тезисы, до ~2000 символов.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Текст памяти (краткие факты, пунктами)' },
          mode: { type: 'string', enum: ['replace', 'append'], description: 'replace — заменить память, append — дописать в конец (по умолчанию replace)' }
        },
        required: ['text']
      }
    } },
    { type: 'function', function: {
      name: 'read_memory',
      description: 'Прочитать сохранённую память проекта.',
      parameters: { type: 'object', properties: {} }
    } },
    { type: 'function', function: {
      name: 'screenshot_page',
      description: 'Посмотреть на вёрстку проекта: рендерит index.html (со встроенными css/js) в невидимом окне 390×844 и возвращает список элементов с координатами/цветами + найденные проблемы (элементы за границей экрана, слишком низкие). Используй после того как сверстал страницу.',
      parameters: { type: 'object', properties: { path: { type: 'string', description: 'HTML-файл, по умолчанию index.html' } } }
    } }
   ];

  /**
   * Исполнить один вызов инструмента.
   */
  /**
   * Текущий план задачи. Живёт в модуле — чтобы UI и run() видели одно и то же.
   * { steps: string[], index: number, status: 'in_progress'|'done', note?: string }
   */
  let currentPlan = null;

  function setPlan(args, hooks) {
    const steps = Array.isArray(args.steps) ? args.steps.map(s => String(s || '').slice(0, 200)).filter(Boolean) : [];
    if (!steps.length) return { ok: false, error: 'steps не может быть пустым' };
    const status = args.status === 'done' ? 'done' : 'in_progress';
    let index = Number.isFinite(args.index) ? Math.max(0, Math.min(steps.length - 1, args.index)) : 0;
    if (status === 'done') index = steps.length;
    currentPlan = { steps, index, status, note: args.note ? String(args.note).slice(0, 200) : '' };
    if (hooks && hooks.onPlan) { try { hooks.onPlan(currentPlan); } catch (e) {} }
    return { ok: true, plan: currentPlan };
  }

  // ---------- Память проекта ----------
  function readMemory() {
    const text = (window.Settings && Settings.loadMemory) ? Settings.loadMemory() : '';
    return { ok: true, memory: text, bytes: text.length };
  }

  function updateMemory(args, hooks) {
    const text = String(args.text || '');
    if (!text.trim()) return { ok: false, error: 'empty text' };
    const mode = args.mode === 'append' ? 'append' : 'replace';
    let finalText = text;
    if (mode === 'append') {
      const prev = (window.Settings && Settings.loadMemory) ? Settings.loadMemory() : '';
      finalText = prev ? prev + '\n' + text : text;
    }
    if (window.Settings && Settings.saveMemory) Settings.saveMemory(finalText);
    if (hooks && hooks.onMemory) { try { hooks.onMemory(finalText); } catch (e) {} }
    return { ok: true, mode, bytes: finalText.length };
  }

  function planSnapshotText() {
    if (!currentPlan) return '';
    const lines = currentPlan.steps.map((s, i) => {
      const mark = currentPlan.status === 'done' ? '✓' : i < currentPlan.index ? '✓' : i === currentPlan.index ? '→' : ' ';
      return mark + ' ' + (i + 1) + '. ' + s;
    });
    return 'Твой текущий план:\n' + lines.join('\n') +
      (currentPlan.note ? '\n(заметка: ' + currentPlan.note + ')' : '');
  }

  // Все инструменты = встроенные + кастомные (из настроек)
  function getActiveTools() {
    var list = TOOLS.slice();
    var customs = (window.Settings && Settings.loadCustomTools) ? Settings.loadCustomTools() : [];
    for (var i = 0; i < customs.length; i++) {
      var t = customs[i];
      var props = {};
      try { props = JSON.parse(t.params || '{}'); } catch (e) { props = {}; }
      var norm = {};
      for (var k in props) {
        norm[k] = (typeof props[k] === 'string') ? { type: 'string', description: props[k] } : props[k];
      }
      list.push({
        type: 'function',
        function: {
          name: t.name,
          description: t.description || ('Пользовательский инструмент ' + t.name),
          parameters: { type: 'object', properties: norm }
        }
      });
    }
    return list;
  }

  function callTool(name, args, hooks) {
    try {
      switch (name) {
        case 'plan_steps': return setPlan(args || {}, hooks);
        case 'list_files': return VFS.listFiles();
        case 'read_file': return VFS.readFile(args.path);
        case 'write_file': return VFS.writeFile(args.path, args.content);
        case 'delete_file': return VFS.deleteFile(args.path);
        case 'search': return VFS.search(args.pattern, { regex: !!args.regex });
        case 'run_js': return VFS.runJs(String(args.code || ''));
        case 'run_js_async': return VFS.runJsAsync(String(args.code || ''), Number(args.timeout_ms) || 5000);
        case 'fetch_url': return VFS.fetchUrl(String(args.url || ''), {
          method: args.method,
          headers: args.headers,
          body: args.body,
          accept: args.accept,
          max: args.max
        });
        case 'web_search': return VFS.webSearch(String(args.query || ''), { count: args.count });
        case 'download_file': return VFS.downloadFile(String(args.url || ''), args.path);
        case 'export_fs': return VFS.exportFS();
        case 'import_fs': return VFS.importFS(String(args.json || ''));
        case 'read_memory': return readMemory();
        case 'update_memory': return updateMemory(args || {}, hooks);
        case 'screenshot_page': return VFS.screenshotPage(args.path || 'index.html');
        default: {
          // Кастомный инструмент из настроек: тело — JS-функция(args) → результат
          var customs = (window.Settings && Settings.loadCustomTools) ? Settings.loadCustomTools() : [];
          var ct = null;
          for (var ci = 0; ci < customs.length; ci++) {
            if (customs[ci].name === name) { ct = customs[ci]; break; }
          }
          if (!ct) return { ok: false, error: 'Неизвестный инструмент: ' + name };
          var fn = new Function('args', 'VFS', 'return (function(){' + ct.code + '})();');
          var out = fn(args || {}, window.VFS || {});
          if (out && typeof out.then === 'function') {
            return out.then(function (v) { return { ok: true, result: v }; }, function (e) { return { ok: false, error: e.message || String(e) }; });
          }
          return { ok: true, result: out };
        }
      }
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  }

  /**
   * Запуск цикла. hooks:
   *   onAssistantDelta(text) — стрим текста ассистента
   *   onToolStart(name, args), onToolEnd(name, result)
   *   onFinish(fullText)
   *   onError(err)
   * Возвращает {aborted}
   */
  // ------- Компактная сводка старой части истории для экономии контекста -------
  function compressHistory(history, keepTurns) {
    // Оставляем последние N пар user/assistant полностью, всё старое — в одну строку.
    const keep = Math.max(2, keepTurns || 4) * 2;
    if (!Array.isArray(history) || history.length <= keep + 2) return history;
    const old = history.slice(0, history.length - keep);
    const recent = history.slice(history.length - keep);
    const dims = old.reduce((acc, m) => {
      if (!m) return acc;
      if (m.role === 'user') acc.u++;
      else if (m.role === 'assistant') acc.a++;
      else if (m.role === 'tool') acc.t++;
      return acc;
    }, { u: 0, a: 0, t: 0 });
    const previews = [];
    for (const m of old) {
      if (m.role === 'user' && m.content) previews.push('• U: ' + String(m.content).slice(0, 120).replace(/\s+/g, ' '));
      if (m.role === 'assistant' && m.content && previews.length < 6) previews.push('• A: ' + String(m.content).slice(0, 120).replace(/\s+/g, ' '));
      if (previews.length >= 6) break;
    }
    const summary = '[История сжата: ' + dims.u + ' сообщ. пользователя, ' + dims.a + ' ответов ассистента, ' + dims.t + ' вызовов инструментов]\n' + previews.join('\n');
    return [{ role: 'system', content: summary }, ...recent];
  }

  async function run({ settings, history, userText, hooks, abortSignal }) {
    currentPlan = null;
    if (hooks && hooks.onPlan) { try { hooks.onPlan(null); } catch (e) {} }
    const compressed = compressHistory(history || [], (settings && settings.contextKeep) || 4);
    if (compressed !== history && hooks && hooks.onCompress) {
      try { hooks.onCompress({ original: history.length, after: compressed.length }); } catch (e) {}
    }
    const memoryText = (window.Settings && Settings.loadMemory) ? Settings.loadMemory() : '';
    const activeTools = getActiveTools();
    const messages = [
      { role: 'system', content: buildSystemPrompt(settings) },
     ];
    if (memoryText.trim()) {
      messages.push({ role: 'system', content: '[Память проекта]\n' + memoryText.trim() + '\n(Это проверенные факты из прошлых сессий — опирайся на них.)' });
    }
    messages.push(...compressed, { role: 'user', content: userText });

    // Без жёсткого лимита шагов — цикл крутится, пока модель не вернёт
    // финальный ответ или пользователь не нажмёт «Стоп» (abortSignal).
    let finalText = '';
    let turn = 0;

    while (true) {
      if (abortSignal && abortSignal.aborted) return { aborted: true, finalText };
      turn++;
      if (hooks && hooks.onTurn) { try { hooks.onTurn(turn); } catch (e) {} }

      // Держим курс: перед каждым шагом напоминаем модели её план (если он есть).
      if (currentPlan && currentPlan.status !== 'done') {
        const snap = { role: 'system', content: '[Напоминание] ' + planSnapshotText() + '\nПродолжай с текущего шага, не переключайся без причины.' };
        // Убираем предыдущее напоминание, чтобы не раздувать контекст
        const idx = messages.findIndex(m => m.role === 'system' && m.content && m.content.startsWith('[Напоминание]'));
        if (idx >= 0) messages.splice(idx, 1);
        messages.push(snap);
      }

      let resp;
      try {
        resp = await API.chatCompletion({
          baseUrl: settings.baseUrl,
          apiKey: settings.apiKey,
          model: settings.model,
          temperature: settings.temperature,
          messages,
          tools: activeTools,
          signal: abortSignal,
          onDelta: (chunk) => {
            if (hooks && hooks.onAssistantDelta) hooks.onAssistantDelta(chunk);
          },
          onReasoning: (chunk) => {
            if (hooks && hooks.onReasoning) hooks.onReasoning(chunk);
          }
        });
      } catch (e) {
        // Попробуем без стриминга на случай, если сервер его не поддерживает
        try {
          resp = await API.chatCompletion({
            baseUrl: settings.baseUrl,
            apiKey: settings.apiKey,
            model: settings.model,
            temperature: settings.temperature,
            messages,
            tools: activeTools,
            signal: abortSignal
          });
        } catch (e2) {
          if (hooks && hooks.onError) hooks.onError(e2);
          throw e2;
        }
      }

      const content = resp.content || '';
      finalText += (content || '').trim() ? content : '';
      messages.push({ role: 'assistant', content: content || null, tool_calls: resp.toolCalls.length ? resp.toolCalls : undefined });

      if (!resp.toolCalls || resp.toolCalls.length === 0) {
        return { aborted: false, finalText };
      }

      for (const call of resp.toolCalls) {
        if (abortSignal && abortSignal.aborted) return { aborted: true, finalText };
        let args = {};
        try { args = call.function.arguments ? JSON.parse(call.function.arguments) : {}; } catch (e) { args = {}; }
        if (hooks && hooks.onToolStart) hooks.onToolStart(call.function.name, args);
        const result = await callTool(call.function.name, args, hooks);
        if (hooks && hooks.onToolEnd) hooks.onToolEnd(call.function.name, result);
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result).slice(0, 12000)
        });
      }
    }
  }

  window.Agent = { run, TOOLS, SYSTEM_PROMPT, getActiveTools, buildSystemPrompt, getPlan: () => currentPlan, readMemory, updateMemory };
})();
