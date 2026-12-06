// Цикл агента: сообщение → tool_calls → результаты → финальный ответ
(function () {
  const SYSTEM_PROMPT = `Ты — ИИ-агент в мобильном приложении TokenPlan Code. Это рабочая среда как Claude Code, но всё выполняется прямо на телефоне пользователя.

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

Правила:
1. Думай пошагово, но пиши коротко. Сначала план, потом действия.
2. Прежде чем изменить существующий файл — прочитай его (read_file).
3. После правки — проверь (search или run_js), если это возможно.
4. Не выдумывай результаты: выводи только то, что реально вернули инструменты.
5. Отвечай на языке пользователя. Код и имена файлов — латиницей.
6. Не проси пользователя «поставить Node/Python» — работаем только через run_js.
7. Работай до результата: число шагов не ограничено, но не повторяй один и тот же вызов с теми же аргументами — меняй подход.

Если задача — сгенерировать сайт/игру: пиши index.html, style.css, app.js прямо в файловую систему.
Если задача — про данные/алгоритм: пиши .js файл и прогоняй через run_js.`;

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
      name: 'import_fs',
      description: 'Импортировать весь проект из JSON-строки (заменяет текущую ФС).',
      parameters: { type: 'object', properties: { json: { type: 'string' } }, required: ['json'] }
    } }
  ];

  /**
   * Исполнить один вызов инструмента.
   */
  function callTool(name, args) {
    try {
      switch (name) {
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
        default: return { ok: false, error: 'Неизвестный инструмент: ' + name };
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
    const compressed = compressHistory(history || [], (settings && settings.contextKeep) || 4);
    if (compressed !== history && hooks && hooks.onCompress) {
      try { hooks.onCompress({ original: history.length, after: compressed.length }); } catch (e) {}
    }
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...compressed,
      { role: 'user', content: userText }
    ];

    // Без жёсткого лимита шагов — цикл крутится, пока модель не вернёт
    // финальный ответ или пользователь не нажмёт «Стоп» (abortSignal).
    let finalText = '';
    let turn = 0;

    while (true) {
      if (abortSignal && abortSignal.aborted) return { aborted: true, finalText };
      turn++;
      if (hooks && hooks.onTurn) { try { hooks.onTurn(turn); } catch (e) {} }

      let resp;
      try {
        resp = await API.chatCompletion({
          baseUrl: settings.baseUrl,
          apiKey: settings.apiKey,
          model: settings.model,
          temperature: settings.temperature,
          messages,
          tools: TOOLS,
          signal: abortSignal,
          onDelta: (chunk) => {
            if (hooks && hooks.onAssistantDelta) hooks.onAssistantDelta(chunk);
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
            tools: TOOLS,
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
        const result = await callTool(call.function.name, args);
        if (hooks && hooks.onToolEnd) hooks.onToolEnd(call.function.name, result);
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result).slice(0, 12000)
        });
      }
    }
  }

  window.Agent = { run, TOOLS, SYSTEM_PROMPT };
})();
