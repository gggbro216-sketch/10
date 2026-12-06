// Цикл агента: сообщение → tool_calls → результаты → финальный ответ
(function () {
  const SYSTEM_PROMPT = `Ты — ИИ-агент в мобильном приложении TokenPlan Code. Это рабочая среда как Claude Code, но всё выполняется прямо на телефоне пользователя.

У тебя есть виртуальная файловая система проекта (сохраняется в localStorage) и инструменты:
- list_files: список файлов проекта
- read_file(path): прочитать файл
- write_file(path, content): записать/перезаписать файл целиком
- delete_file(path): удалить файл
- search(pattern, regex): поиск строки/регулярки по всем файлам
- run_js(code): выполнить JavaScript-код (console.log попадёт в вывод). Используй для проверки логики, тестов, вычислений.

Правила:
1. Думай пошагово, но пиши коротко. Сначала план, потом действия.
2. Прежде чем изменить существующий файл — прочитай его (read_file).
3. После правки — проверь (search или run_js), если это возможно.
4. Не выдумывай результаты: выводи только то, что реально вернули инструменты.
5. Отвечай на языке пользователя. Код и имена файлов — латиницей.
6. Не проси пользователя «поставить Node/Python» — работаем только через run_js.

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
      name: 'run_js', description: 'Выполнить JavaScript-код, вернёт console.log и значение return',
      parameters: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] }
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
  async function run({ settings, history, userText, hooks, abortSignal }) {
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...history,
      { role: 'user', content: userText }
    ];

    const MAX_TURNS = 12;
    let finalText = '';

    for (let turn = 0; turn < MAX_TURNS; turn++) {
      if (abortSignal && abortSignal.aborted) return { aborted: true, finalText };

      let streamedText = '';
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
            streamedText += chunk;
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
        const result = callTool(call.function.name, args);
        if (hooks && hooks.onToolEnd) hooks.onToolEnd(call.function.name, result);
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result).slice(0, 12000)
        });
      }
    }

    if (hooks && hooks.onError) hooks.onError(new Error('Слишком много шагов (лимит ' + MAX_TURNS + ')'));
    return { aborted: false, finalText };
  }

  window.Agent = { run, TOOLS, SYSTEM_PROMPT };
})();
