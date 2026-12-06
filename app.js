// Связка UI ↔ API ↔ Agent
(function () {
  const $ = (sel) => document.querySelector(sel);

  const chatEl = $('#chat');
  const inputEl = $('#input');
  const sendBtn = $('#btn-send');
  const emptyHint = $('#empty-hint');
  const modelBadge = $('#model-badge');
  const progress = $('#progress');
  const progressText = $('#progress-text');
  const progressTool = $('#progress-tool');
  const typingEl = $('#typing');

  const drawer = $('#drawer');
  const scrim = $('#scrim');
  const fileListEl = $('#file-list');

  const settingsEl = $('#settings');
  const inBaseUrl = $('#in-base-url');
  const inApiKey = $('#in-api-key');
  const inModel = $('#in-model');
  const inTemp = $('#in-temp');
  const modelListEl = $('#model-list');
  const settingsStatus = $('#settings-status');

  // ---------- Состояние чата ----------
  let history = [];       // [{role, content}]
  let running = false;
  let currentAbort = null;

  // ---------- Настройки ----------
  let settings = Settings.load();

  function refreshModelBadge() {
    if (!settings.apiKey || !settings.model) {
      modelBadge.textContent = 'не настроено';
      modelBadge.classList.remove('ok');
    } else {
      modelBadge.textContent = settings.model;
      modelBadge.classList.add('ok');
    }
  }

  function openSettings() {
    inBaseUrl.value = settings.baseUrl || '';
    inApiKey.value = settings.apiKey || '';
    inModel.value = settings.model || '';
    inTemp.value = settings.temperature != null ? settings.temperature : 0.3;
    settingsStatus.textContent = '';
    settingsStatus.className = 'status';
    settingsEl.classList.add('open');
  }

  async function testConnection() {
    settingsStatus.textContent = 'Проверяю…';
    settingsStatus.className = 'status';
    try {
      const baseUrl = inBaseUrl.value.trim() || settings.baseUrl;
      const apiKey = inApiKey.value.trim();
      const res = await API.check(baseUrl, apiKey);
      settingsStatus.textContent = 'OK, моделей: ' + res.models.length;
      settingsStatus.className = 'status ok';
      if (res.models.length) {
        modelListEl.innerHTML = res.models
          .slice(0, 200)
          .map((id) => '<option value="' + escapeAttr(id) + '"></option>')
          .join('');
        if (!inModel.value && res.models[0]) inModel.value = res.models[0];
      }
    } catch (e) {
      settingsStatus.textContent = 'Ошибка: ' + (e.message || e);
      settingsStatus.className = 'status err';
    }
  }

  function saveSettings() {
    settings = Settings.save({
      baseUrl: inBaseUrl.value,
      apiKey: inApiKey.value,
      model: inModel.value,
      temperature: inTemp.value
    });
    refreshModelBadge();
    settingsEl.classList.remove('open');
  }

  // ---------- Утилиты рендера ----------
  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function escapeAttr(s) { return escapeHtml(s); }

  // Простейшая подсветка кода внутри ``` блоков + inline `code`
  function renderMarkdown(text) {
    let html = escapeHtml(text);
    // fenced code blocks
    html = html.replace(/```([a-z0-9]*)\n([\s\S]*?)```/gi, (_, lang, code) => {
      return '<pre><code>' + code + '</code></pre>';
    });
    // inline code
    html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    return html;
  }

  // Прогресс-стрип: «шаг N» + текущий инструмент
  function showProgress() { progress.hidden = false; }
  function hideProgress() { progress.hidden = true; progressTool.textContent = ''; setToolState(null); }
  function setToolState(state) {
    // state: null | {name, phase:'run'|'done'|'err'}
    if (!state) { progressTool.className = 'progress-tool'; return; }
    progressTool.textContent = (state.phase === 'run' ? '→ ' : state.phase === 'err' ? '✗ ' : '✓ ') + state.name;
    progressTool.className = 'progress-tool ' + state.phase;
  }
  function setTurn(turn) { progressText.textContent = 'шаг ' + turn; }
  function showTyping(on) { typingEl.hidden = !on; }

  function hideHint() {
    if (emptyHint) emptyHint.style.display = 'none';
  }

  function scrollToBottom() {
    chatEl.scrollTop = chatEl.scrollHeight;
  }

  function addUserMessage(text) {
    hideHint();
    const el = document.createElement('div');
    el.className = 'msg msg-user';
    el.textContent = text;
    chatEl.appendChild(el);
    scrollToBottom();
    return el;
  }

  function addAssistantMessage() {
    hideHint();
    const el = document.createElement('div');
    el.className = 'msg msg-assistant';
    el._raw = '';
    chatEl.appendChild(el);
    scrollToBottom();
    return {
      el,
      append(chunk) {
        el._raw += chunk;
        el.innerHTML = renderMarkdown(el._raw);
        scrollToBottom();
      },
      finalize() {
        el.innerHTML = renderMarkdown(el._raw);
        scrollToBottom();
      },
      setText(text) {
        el._raw = text;
        el.innerHTML = renderMarkdown(text);
        scrollToBottom();
      }
    };
  }

  function addErrorMessage(text) {
    hideHint();
    const el = document.createElement('div');
    el.className = 'msg msg-error';
    el.textContent = '⚠ ' + text;
    chatEl.appendChild(el);
    scrollToBottom();
  }

  function addToolBlock(name, args) {
    hideHint();
    const el = document.createElement('div');
    el.className = 'tool collapsed';
    el.innerHTML =
      '<div class="tool-head"><span class="dot"></span><span>' +
      escapeHtml(name) + '</span><span class="tool-hint">детали ▸</span></div>' +
      '<div class="tool-body">выполняется…</div>';
    const head = el.querySelector('.tool-head');
    head.addEventListener('click', () => el.classList.toggle('collapsed'));
    chatEl.appendChild(el);
    scrollToBottom();
    return el;
  }

  function summarizeArgs(args) {
    try {
      const s = JSON.stringify(args || {});
      return s.length > 48 ? s.slice(0, 46) + '…' : s;
    } catch (e) { return ''; }
  }

  function formatToolResult(result) {
    if (result && result.ok === false) return '❌ ' + (result.error || 'ошибка');
    if (result && Array.isArray(result.results)) {
      return 'Найдено: ' + result.results.length + '\n' +
        result.results.map((r) => r.path + ':' + r.line + '  ' + r.text).join('\n');
    }
    if (result && result.output !== undefined) {
      const parts = [];
      if (result.ok) parts.push('✔ ok');
      else parts.push('❌ ' + (result.error || 'ошибка'));
      if (result.output) parts.push(result.output);
      if (result.result !== undefined) parts.push('→ ' + result.result);
      return parts.join('\n');
    }
    if (result && result.content !== undefined) return result.content.slice(0, 4000);
    if (result && result.path && result.bytes !== undefined) return '✔ записано: ' + result.path + ' (' + result.bytes + ' байт)';
    if (Array.isArray(result)) return result.map((f) => f.name + '  (' + f.size + ' б)').join('\n') || '(пусто)';
    try { return JSON.stringify(result, null, 2).slice(0, 4000); } catch (e) { return String(result); }
  }

  // ---------- Панель проекта ----------
  function refreshFileList() {
    const list = VFS.listFiles();
    if (!list.length) {
      fileListEl.innerHTML = '<div class="none">Пока пусто. Агент создаст файлы, когда ты дашь задачу.</div>';
      return;
    }
    fileListEl.innerHTML = list.map((f) =>
      '<div class="file-item" data-path="' + escapeAttr(f.name) + '">' +
      '<span>' + escapeHtml(f.name) + '</span>' +
      '<span class="size">' + f.size + ' б</span></div>'
    ).join('');
    fileListEl.querySelectorAll('.file-item').forEach((el) => {
      el.addEventListener('click', () => viewFile(el.dataset.path));
    });
  }

  function viewFile(path) {
    const r = VFS.readFile(path);
    if (!r.ok) return;
    const msg = addAssistantMessage();
    msg.setText('**' + path + '**\n\n```\n' + r.content + '\n```');
    closeDrawer();
  }

  function openDrawer() {
    refreshFileList();
    drawer.classList.add('open');
    scrim.classList.add('show');
  }
  function closeDrawer() {
    drawer.classList.remove('open');
    scrim.classList.remove('show');
  }

  // ---------- Отправка сообщения ----------
  async function sendMessage() {
    if (running) return;
    const text = inputEl.value.trim();
    if (!text) return;

    if (!settings.apiKey || !settings.baseUrl || !settings.model) {
      openSettings();
      settingsStatus.textContent = 'Заполни Base URL, ключ и модель';
      settingsStatus.className = 'status err';
      return;
    }

    inputEl.value = '';
    autosize();
    addUserMessage(text);
    history.push({ role: 'user', content: text });

    running = true;
    sendBtn.classList.add('stop');
    sendBtn.textContent = '■';
    currentAbort = new AbortController();
    showProgress();
    setTurn(1);
    showTyping(false);

    let assistant = null;
    let toolBlocks = [];
    let hadError = false;

    try {
      const result = await Agent.run({
        settings,
        history: history.slice(0, -1), // без последнего user, agent добавит сам
        userText: text,
        abortSignal: currentAbort.signal,
        hooks: {
          onTurn: (turn) => { setTurn(turn); showTyping(true); },
          onCompress: (info) => {
            if (info && info.original > info.after) {
              setToolState(null);
              progressTool.textContent = '🗜 сжато ' + info.original + '→' + info.after;
              progressTool.className = 'progress-tool comp';
              setTimeout(() => { if (progressTool.classList.contains('comp')) setToolState(null); }, 2500);
            }
          },
          onAssistantDelta: (chunk) => {
            showTyping(false);
            if (!assistant) assistant = addAssistantMessage();
            assistant.append(chunk);
          },
          onToolStart: (name, args) => {
            // Перед tool call — фиксируем предыдущий текстовый блок
            showTyping(false);
            setToolState({ name, phase: 'run' });
            assistant = null;
            toolBlocks.push({ name, el: addToolBlock(name, args) });
          },
          onToolEnd: (name, result) => {
            const b = toolBlocks[toolBlocks.length - 1];
            const ok = !(result && result.ok === false) && !(result && result.error);
            setToolState({ name, phase: ok ? 'done' : 'err' });
            if (!b) return;
            b.el.classList.add('done');
            if (!ok) b.el.classList.add('err');
            const body = b.el.querySelector('.tool-body');
            body.textContent = formatToolResult(result);
            // Для многострочных результатов раскрываем, для коротких — оставляем свёрнутыми
            const text = body.textContent;
            if (text.length < 200 && text.indexOf('\n') === -1) {
              b.el.classList.remove('collapsed');
            }
            refreshFileList();
            scrollToBottom();
          },
          onError: (e) => {
            hadError = true;
            addErrorMessage(e.message || String(e));
          }
        }
      });

      // Если модель не стримила (или финальный текст пришёл без deltas),
      // но в Agent.run накопился finalText — покажем его.
      if (!assistant && result && result.finalText) {
        assistant = addAssistantMessage();
        assistant.setText(result.finalText);
      }
      if (assistant) assistant.finalize();

      // История: сохраняем текстовый ответ ассистента
      const answerText = (assistant && assistant.el._raw) || (result && result.finalText) || '';
      if (answerText) history.push({ role: 'assistant', content: answerText });
    } catch (e) {
      if (!hadError) addErrorMessage(e.message || String(e));
    } finally {
      running = false;
      sendBtn.classList.remove('stop');
      sendBtn.textContent = '➤';
      currentAbort = null;
      showTyping(false);
      hideProgress();
      refreshFileList();
      scrollToBottom();
    }
  }

  function stopRun() {
    if (currentAbort) {
      currentAbort.abort();
      addErrorMessage('Остановлено пользователем');
    }
  }

  // ---------- Автовысота textarea ----------
  function autosize() {
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight, 130) + 'px';
  }

  // ---------- Обработчики ----------
  sendBtn.addEventListener('click', () => {
    if (running) stopRun();
    else sendMessage();
  });

  inputEl.addEventListener('input', autosize);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      sendMessage();
    }
  });

  $('#btn-settings').addEventListener('click', openSettings);
  $('#btn-save').addEventListener('click', saveSettings);
  $('#btn-test').addEventListener('click', testConnection);

  $('#btn-files').addEventListener('click', openDrawer);
  $('#btn-drawer-close').addEventListener('click', closeDrawer);
  scrim.addEventListener('click', () => {
    closeDrawer();
  });

  $('#btn-new-file').addEventListener('click', () => {
    const path = prompt('Имя файла:', 'note.txt');
    if (!path) return;
    const r = VFS.writeFile(path, '');
    if (r.ok) refreshFileList();
  });

  $('#btn-clear-chat').addEventListener('click', () => {
    if (!confirm('Начать новый чат? История сообщений будет очищена (файлы останутся).')) return;
    history = [];
    chatEl.innerHTML = '';
    if (emptyHint) { emptyHint.style.display = ''; chatEl.appendChild(emptyHint); }
    closeDrawer();
  });

  // Быстрые модели
  document.querySelectorAll('.chip[data-base]').forEach((chip) => {
    chip.addEventListener('click', () => {
      inBaseUrl.value = chip.dataset.base;
      inModel.value = chip.dataset.model;
    });
  });

  // Свайп для закрытия drawer/настроек
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeDrawer();
      settingsEl.classList.remove('open');
    }
  });

  // Инициализация
  refreshModelBadge();
  refreshFileList();
  autosize();

  // Демо-режим: если ?mock=1 — фейковый API без сети (для тестов)
  if (location.search.includes('mock=1')) {
    API.chatCompletion = async (opts) => {
      const last = opts.messages[opts.messages.length - 1];
      if (last && last.role === 'user' && !opts.messages.some((m) => m.role === 'tool')) {
        return {
          content: '',
          toolCalls: [{
            id: 'call_demo_w',
            type: 'function',
            function: { name: 'write_file', arguments: JSON.stringify({ path: 'hello.txt', content: 'Привет из мок-агента!' }) }
          }]
        };
      }
      return { content: 'Готово! Записал hello.txt. Проверь панель файлов.', toolCalls: [] };
    };
    API.check = async () => ({ ok: true, models: ['mock-model'] });
    settings = { ...settings, baseUrl: 'mock', apiKey: 'mock', model: 'mock-model' };
    refreshModelBadge();
  }
})();
