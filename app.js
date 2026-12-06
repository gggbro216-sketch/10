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
  const planPanel = $('#plan-panel');
  const planStepsEl = $('#plan-steps');
  const planToggleBtn = $('#btn-plan-toggle');

  const searchBar = $('#search-bar');
  const searchInput = $('#search-input');
  const searchCount = $('#search-count');
  const btnSearch = $('#btn-search');
  const searchPrev = $('#search-prev');
  const searchNext = $('#search-next');
  const searchClose = $('#search-close');
  const tokenCounter = $('#token-counter');

  const drawer = $('#drawer');
  const scrim = $('#scrim');
  const fileListEl = $('#file-list');

  // ---------- Нативный диалог (замена prompt/alert/confirm в WebView) ----------
  const dlg = $('#dialog');
  const dlgTitle = $('#dialog-title');
  const dlgMsg = $('#dialog-message');
  const dlgInput = $('#dialog-input');
  const dlgOk = $('#dialog-ok');
  const dlgCancel = $('#dialog-cancel');
  let dlgResolve = null;

  function uiDialog(opts) {
    return new Promise((resolve) => {
      opts = opts || {};
      const isPrompt = !!opts.input;
      const isConfirm = !!opts.confirm;
      if (dlgTitle) {
        if (opts.title) { dlgTitle.textContent = opts.title; dlgTitle.hidden = false; }
        else { dlgTitle.hidden = true; }
      }
      if (dlgMsg) dlgMsg.textContent = opts.message || '';
      if (dlgInput) {
        if (isPrompt) {
          dlgInput.hidden = false;
          dlgInput.value = opts.value || '';
        } else {
          dlgInput.hidden = true;
          dlgInput.value = '';
        }
      }
      if (dlgCancel) dlgCancel.hidden = !(isPrompt || isConfirm);
      if (dlgOk) dlgOk.textContent = opts.okText || 'OK';
      dlg.hidden = false;
      dlgResolve = (val) => {
        dlg.hidden = true;
        dlgResolve = null;
        if (dlg) dlg.classList.remove('open');
        resolve(val);
      };
      setTimeout(() => {
        if (isPrompt) { dlgInput.focus(); dlgInput.select(); }
        else if (dlgOk) dlgOk.focus();
      }, 30);
    });
  }
  function uiPrompt(message, defaultValue, title) {
    return uiDialog({ message, value: defaultValue || '', title: title || 'Ввод', input: true, confirm: true });
  }
  function uiConfirm(message, title) {
    return uiDialog({ message, title: title || 'Вопрос', confirm: true });
  }
  function uiAlert(message, title) {
    return uiDialog({ message, title: title || 'Готово', confirm: false });
  }
  if (dlgOk) dlgOk.addEventListener('click', () => {
    if (!dlgResolve) return;
    const v = dlgInput && !dlgInput.hidden ? dlgInput.value : true;
    dlgResolve(v);
  });
  if (dlgCancel) dlgCancel.addEventListener('click', () => {
    if (dlgResolve) dlgResolve(null);
  });
  if (dlgInput) dlgInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (dlgOk) dlgOk.click(); }
    if (e.key === 'Escape') { e.preventDefault(); if (dlgCancel) dlgCancel.click(); }
  });

  const settingsEl = $('#settings');
  const inBaseUrl = $('#in-base-url');
  const inApiKey = $('#in-api-key');
  const inModel = $('#in-model');
  const inTemp = $('#in-temp');
  const inProfile = $('#in-profile');
  const inCustomTools = $('#in-custom-tools');
  const inMemory = $('#in-memory');
  const settingsStatus = $('#settings-status');

  // ---------- Состояние чата ----------
  let history = [];       // [{role, content}]
  const SESSION_KEY = 'tp-code-session';
  const PENDING_KEY = 'tp-code-pending';
  // Автосохранение чата: чтобы после закрытия приложения история и
  // незавершённая задача не терялись.
  function saveSession() {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(history.slice(-60)));
    } catch (e) {}
  }
  function setPending(on) {
    try {
      if (on) localStorage.setItem(PENDING_KEY, JSON.stringify({ at: Date.now() }));
      else localStorage.removeItem(PENDING_KEY);
    } catch (e) {}
  }
  function hasPending() {
    try { return !!localStorage.getItem(PENDING_KEY); } catch (e) { return false; }
  }
  // Восстановление истории из localStorage при старте приложения.
  function loadSession() {
    let raw = null;
    try { raw = localStorage.getItem(SESSION_KEY); } catch (e) { return; }
    if (!raw) return;
    let arr = null;
    try { arr = JSON.parse(raw); } catch (e) { return; }
    if (!Array.isArray(arr) || !arr.length) return;
    history = arr.filter((m) => m && (m.role === 'user' || m.role === 'assistant')).map((m) => ({
      role: m.role,
      content: m.content
    }));
  }
  let running = false;
  let currentAbort = null;

  // ---------- Настройки ----------
  let settings = Settings.load();

  function refreshModelBadge() {
    var s = Settings.load();
    var badge = document.getElementById('model-badge');
    if (badge) {
      badge.textContent = s.model || 'модель';
      badge.hidden = !s.model;
    }
    var qm = document.getElementById('quick-model');
    if (qm) {
      var cached = (window.Models && Models.cachedModels(s.baseUrl)) || [];
      var ids = cached.map(function (m) { return m.id; });
      if (s.model && ids.indexOf(s.model) < 0) ids.unshift(s.model);
      if (!ids.length && s.model) ids = [s.model];
      qm.innerHTML = '';
      if (!ids.length) {
        var o0 = document.createElement('option');
        o0.value = ''; o0.textContent = '— модель —';
        qm.appendChild(o0);
      }
      ids.forEach(function (id) {
        var o = document.createElement('option');
        o.value = id; o.textContent = id;
        if (id === s.model) o.selected = true;
        qm.appendChild(o);
      });
    }
    var qe = document.getElementById('quick-effort');
    if (qe) qe.value = s.reasoningEffort || 'medium';
  }

  // Заполняет быстрые селекторы модели и effort в topbar
  function refreshQuickSelectors() {
    var s = Settings.load();
    var qm = document.getElementById('quick-model');
    var qe = document.getElementById('quick-effort');
    if (qm) {
      var cached = (window.Models && Models.cachedModels(s.baseUrl)) || [];
      var ids = cached.map(function (m) { return m.id; });
      if (s.model && ids.indexOf(s.model) < 0) ids.unshift(s.model);
      if (!ids.length) ids = s.model ? [s.model] : [];
      qm.innerHTML = '';
      if (!ids.length) {
        var o0 = document.createElement('option');
        o0.value = ''; o0.textContent = '— модель —';
        qm.appendChild(o0);
      }
      for (var i = 0; i < ids.length; i++) {
        var o = document.createElement('option');
        o.value = ids[i]; o.textContent = ids[i];
        if (ids[i] === s.model) o.selected = true;
        qm.appendChild(o);
      }
    }
    if (qe) qe.value = s.reasoningEffort || 'medium';
  }

  function openSettings() {
    var s = Settings.load();
    var sel = document.getElementById('in-provider');
    if (sel && window.Models) {
      sel.innerHTML = '';
      Models.getProviders().forEach(function (p) {
        var o = document.createElement('option');
        o.value = p.id; o.textContent = p.label;
        sel.appendChild(o);
      });
    }
    if (sel) sel.value = s.provider || 'openai';
    if (inBaseUrl) inBaseUrl.value = s.baseUrl || '';
    if (inApiKey) inApiKey.value = s.apiKey || '';
    if (inTemp) inTemp.value = s.temperature;
    if (inProfile) inProfile.value = s.profile || 'general';
    var eff = document.getElementById('in-effort');
    if (eff) eff.value = s.reasoningEffort || 'medium';
    var sr = document.getElementById('in-show-reasoning');
    if (sr) sr.checked = s.showReasoning !== false;
    var msel = document.getElementById('in-model');
    if (msel) {
      msel.innerHTML = '';
      var cached = window.Models ? Models.cachedModels(s.baseUrl) : null;
      if (cached && cached.length) {
        cached.forEach(function (m) {
          var o = document.createElement('option');
          o.value = m.id; o.textContent = m.label;
          if (m.id === s.model) o.selected = true;
          msel.appendChild(o);
        });
      } else {
        var o0 = document.createElement('option');
        o0.value = s.model || ''; o0.textContent = s.model || '— нажми ↻ —';
        msel.appendChild(o0);
      }
    }
    var mm = document.getElementById('in-model-manual');
    if (mm) mm.value = '';
    var mt = document.getElementById('in-memory');
    if (mt) mt.value = Settings.loadMemory();
    var ct = document.getElementById('in-custom-tools');
    if (ct) {
      var list = Settings.loadCustomTools();
      ct.value = list.length ? JSON.stringify(list, null, 2) : '';
    }
    var st = document.getElementById('settings-status');
    if (st) { st.textContent = ''; st.className = 'status'; }
    var modal = document.getElementById('settings');
    if (modal) modal.classList.add('open');
  }

  async function testConnection() {
    if (settingsStatus) {
      settingsStatus.textContent = 'Проверяю…';
      settingsStatus.className = 'status';
    }
    try {
      const baseUrl = (inBaseUrl ? inBaseUrl.value.trim() : '') || settings.baseUrl;
      const apiKey = inApiKey ? inApiKey.value.trim() : '';
      const res = await API.check(baseUrl, apiKey);
      const ids = (res && res.models) ? res.models : [];
      if (settingsStatus) {
        settingsStatus.textContent = 'OK, моделей: ' + ids.length;
        settingsStatus.className = 'status ok';
      }
      if (ids.length) {
        var merged = Models.mergeWithCache(baseUrl, ids.map(function (id) { return { id: id, label: id }; }));
        if (inModel) {
          inModel.innerHTML = '';
          merged.forEach(function (m) {
            var o = document.createElement('option');
            o.value = m.id; o.textContent = m.label;
            if (m.id === settings.model) o.selected = true;
            inModel.appendChild(o);
          });
          if (!inModel.value && merged[0]) inModel.value = merged[0].id;
        }
        refreshModelBadge();
      }
    } catch (e) {
      if (settingsStatus) {
        settingsStatus.textContent = 'Ошибка: ' + (e.message || e);
        settingsStatus.className = 'status err';
      }
    }
  }
  async function loadModelList() {
    if (settingsStatus) {
      settingsStatus.textContent = 'Загружаю модели…';
      settingsStatus.className = 'status';
    }
    try {
      const baseUrl = (inBaseUrl ? inBaseUrl.value.trim() : '') || settings.baseUrl;
      const apiKey = inApiKey ? inApiKey.value.trim() : '';
      if (!baseUrl) throw new Error('Укажи Base URL');
      const list = await Models.fetchModels(baseUrl, apiKey);
      const merged = Models.mergeWithCache(baseUrl, list);
      if (inModel) {
        inModel.innerHTML = '';
        merged.forEach(function (m) {
          var o = document.createElement('option');
          o.value = m.id; o.textContent = m.label;
          if (m.id === settings.model) o.selected = true;
          inModel.appendChild(o);
        });
        if (!inModel.value && merged[0]) inModel.value = merged[0].id;
      }
      if (settingsStatus) {
        settingsStatus.textContent = merged.length
          ? 'OK, моделей: ' + merged.length
          : 'Список пуст — проверь ключ/URL';
        settingsStatus.className = 'status' + (merged.length ? ' ok' : ' err');
      }
      refreshModelBadge();
    } catch (e) {
      if (settingsStatus) {
        settingsStatus.textContent = 'Ошибка: ' + (e.message || e);
        settingsStatus.className = 'status err';
      }
    }
  }

  function saveSettings() {
      var manual = document.getElementById('in-model-manual');
      var msel = document.getElementById('in-model');
      var model = (manual && manual.value.trim()) || (msel ? msel.value : '') || '';
      var eff = document.getElementById('in-effort');
      var sr = document.getElementById('in-show-reasoning');
      var input = {
        provider: (document.getElementById('in-provider') || {}).value || 'openai',
        baseUrl: document.getElementById('in-base-url').value,
        apiKey: document.getElementById('in-api-key').value,
        model: model,
        temperature: document.getElementById('in-temp').value,
        profile: document.getElementById('in-profile').value,
        reasoningEffort: eff ? eff.value : 'medium',
        showReasoning: sr ? sr.checked : true
      };
      var saved = Settings.save(input) || Settings.load();
      // ОБЯЗАТЕЛЬНО синхронизируем глобальную settings, иначе sendMessage видит старые/пустые данные
      settings = saved;
      refreshModelBadge();
      if (typeof refreshQuickSelectors === 'function') refreshQuickSelectors();
      var ct = document.getElementById('in-custom-tools');
      if (ct) {
        try {
          var parsed = ct.value.trim() ? JSON.parse(ct.value) : [];
          Settings.saveCustomTools(parsed);
        } catch (e) {
          var st = document.getElementById('settings-status');
          if (st) { st.textContent = '✗ Ошибка JSON: ' + e.message; st.className = 'status err'; }
          return saved;
        }
      }
      var mt = document.getElementById('in-memory');
      if (mt) Settings.saveMemory(mt.value);
      var modal = document.getElementById('settings');
      if (modal) modal.classList.remove('open');
      var st2 = document.getElementById('settings-status');
      if (st2) { st2.textContent = '✓ Сохранено'; st2.className = 'status ok'; }
      return saved;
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

  // ---------- Панель плана (plan_steps) ----------
  let planCollapsed = false;
  function renderPlan(plan) {
    if (!plan || !plan.steps || !plan.steps.length) {
      planPanel.hidden = true;
      planStepsEl.innerHTML = '';
      return;
    }
    planPanel.hidden = false;
    planPanel.classList.toggle('done', plan.status === 'done');
    planStepsEl.classList.toggle('hidden', planCollapsed);
    planToggleBtn.textContent = planCollapsed ? '+' : '−';
    planStepsEl.innerHTML = plan.steps.map((s, i) => {
      const done = plan.status === 'done' || i < plan.index;
      const cur = !done && i === plan.index;
      const cls = done ? 'step done' : cur ? 'step cur' : 'step';
      const mark = done ? '✓' : cur ? '→' : '·';
      return '<li class="' + cls + '"><span class="mk">' + mark + '</span><span class="txt">' + escapeHtml(s) + '</span></li>';
    }).join('');
    if (plan.note) {
      planStepsEl.innerHTML += '<li class="note">' + escapeHtml(plan.note) + '</li>';
    }
  }
  if (planToggleBtn) {
    planToggleBtn.addEventListener('click', () => {
      planCollapsed = !planCollapsed;
      planStepsEl.classList.toggle('hidden', planCollapsed);
      planToggleBtn.textContent = planCollapsed ? '+' : '−';
    });
  }

  function hideHint() {
    if (emptyHint) emptyHint.style.display = 'none';
  }

  // ---------- Счётчик токенов (приблизительно) ----------
  // грубая оценка: ~4 символа на токен + 4 токена накладных расходов на сообщение
  function countTokens(arr) {
    let total = 0;
    (arr || []).forEach((m) => {
      const c = m && m.content ? String(m.content) : '';
      total += Math.ceil(c.length / 4) + 4;
    });
    return total;
  }

  function updateTokenCounter() {
    if (!tokenCounter) return;
    const n = countTokens(history);
    tokenCounter.textContent = '~' + n.toLocaleString('ru-RU') + ' токенов';
  }

  function scrollToBottom() {
    chatEl.scrollTop = chatEl.scrollHeight;
  }

  function addUserMessage(text, images) {
    hideHint();
    const el = document.createElement('div');
    el.className = 'msg msg-user';
    if (images && images.length) {
      const wrap = document.createElement('div');
      wrap.className = 'msg-images';
      images.forEach((src) => {
        const img = document.createElement('img');
        img.src = src;
        img.alt = 'вложение';
        img.className = 'msg-thumb';
        img.addEventListener('click', () => {
          const big = document.createElement('div');
          big.className = 'img-lightbox';
          const b = document.createElement('img');
          b.src = src;
          big.appendChild(b);
          big.addEventListener('click', () => big.remove());
          document.body.appendChild(big);
        });
        wrap.appendChild(img);
      });
      el.appendChild(wrap);
    }
    if (text) {
      const t = document.createElement('div');
      t.className = 'msg-text';
      t.textContent = text;
      el.appendChild(t);
    }
    chatEl.appendChild(el);
    scrollToBottom();
    return el;
  }

  function addAssistantMessage(histIndex) {
    const el = document.createElement('div');
    el.className = 'msg assistant';
    const role = document.createElement('div');
    role.className = 'role';
    role.textContent = 'assistant';
    const body = document.createElement('div');
    body.className = 'body';
    el.appendChild(role);
    el.appendChild(body);
    chatEl.appendChild(el);
    scrollToBottom();
    let acc = '';
    // Стрим по кадрам: копим дельты и перерисовываем не чаще раза за кадр.
    // Так текст «течёт» плавно даже если сервер присылает куски пачками.
    let pending = '';
    let rafId = 0;
    function flush() {
      rafId = 0;
      if (!pending) return;
      acc += pending;
      pending = '';
      body.innerHTML = renderMarkdown(acc) + '<span class="stream-caret"></span>';
      scrollToBottom();
    }
    function scheduleFlush() {
      if (rafId) return;
      rafId = (typeof requestAnimationFrame === 'function')
        ? requestAnimationFrame(flush)
        : setTimeout(flush, 33);
    }
    const api = {
      el: el,
      append: function (chunk) {
        if (!chunk) return;
        pending += chunk;
        el.classList.add('streaming');
        scheduleFlush();
      },
      finalize: function () {
        if (rafId) { try { cancelAnimationFrame(rafId); } catch (e) {} rafId = 0; }
        if (pending) { acc += pending; pending = ''; }
        el.classList.remove('streaming');
        body.innerHTML = renderMarkdown(acc);
        if (!el.querySelector('.copy-btn')) {
          const cp = document.createElement('button');
          cp.className = 'copy-btn';
          cp.textContent = 'копировать';
          cp.onclick = function () {
            navigator.clipboard.writeText(body.textContent || '').then(function () {
              cp.textContent = '✓ скопировано';
              cp.classList.add('copied');
              setTimeout(function () { cp.textContent = 'копировать'; cp.classList.remove('copied'); }, 1200);
            }).catch(function () { cp.textContent = 'не удалось'; });
          };
          el.appendChild(cp);
        }
      },
      setText: function (text) {
        acc = text;
        body.innerHTML = renderMarkdown(acc);
        api.finalize();
      }
    };
    return api;
  }

  function addErrorMessage(text) {
    hideHint();
    const el = document.createElement('div');
    el.className = 'msg msg-error';
    el.textContent = '⚠ ' + text;
    chatEl.appendChild(el);
    scrollToBottom();
  }

  // ---------- Поиск по истории чата ----------
  let searchHits = [];
  let searchIdx = 0;

  function clearSearchHits() {
    searchHits.forEach((m) => {
      const p = m.parentNode;
      if (!p) return;
      p.replaceChild(document.createTextNode(m.textContent), m);
      p.normalize();
    });
    searchHits = [];
    searchIdx = 0;
    if (searchCount) searchCount.textContent = '0/0';
  }

  function highlightInNode(node, ql, needle) {
    // node — textNode
    const text = node.nodeValue;
    if (!text) return;
    const lower = text.toLowerCase();
    let i = 0;
    let from = 0;
    const frag = document.createDocumentFragment();
    while ((i = lower.indexOf(needle, from)) !== -1) {
      if (i > from) frag.appendChild(document.createTextNode(text.slice(from, i)));
      const mk = document.createElement('mark');
      mk.className = 'search-hit';
      mk.textContent = text.slice(i, i + ql);
      frag.appendChild(mk);
      searchHits.push(mk);
      from = i + ql;
    }
    if (from > 0) {
      if (from < text.length) frag.appendChild(document.createTextNode(text.slice(from)));
      node.parentNode.replaceChild(frag, node);
    }
  }

  function walkAndHighlight(root, ql, needle) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (n.parentNode && n.parentNode.classList && n.parentNode.classList.contains('search-hit')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach((node) => {
      if (node.nodeValue.toLowerCase().includes(needle)) highlightInNode(node, ql, needle);
    });
  }

  function focusSearchHit(idx) {
    if (!searchHits.length) {
      if (searchCount) searchCount.textContent = '0/0';
      return;
    }
    if (idx < 0) idx = searchHits.length - 1;
    if (idx >= searchHits.length) idx = 0;
    searchIdx = idx;
    searchHits.forEach((m, i) => m.classList.toggle('current', i === searchIdx));
    if (searchCount) searchCount.textContent = (searchIdx + 1) + '/' + searchHits.length;
    const cur = searchHits[searchIdx];
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function runSearch(query) {
    clearSearchHits();
    const q = (query || '').trim();
    if (!q) { if (searchCount) searchCount.textContent = '0/0'; return; }
    const needle = q.toLowerCase();
    // поиск по всем сообщениям чата (кроме resume-row — этот блок служебный)
    chatEl.querySelectorAll('.msg').forEach((msg) => walkAndHighlight(msg, q.length, needle));
    if (searchHits.length) focusSearchHit(0);
    else if (searchCount) searchCount.textContent = '0/0';
  }

  function openSearch() {
    searchBar.hidden = false;
    searchInput.focus();
    if (searchInput.value) runSearch(searchInput.value);
  }

  function closeSearch() {
    searchBar.hidden = true;
    clearSearchHits();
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

  // ---------- Diff двух текстов (простой построчный) ----------
  function diffLines(oldText, newText) {
    const a = (oldText == null ? '' : String(oldText)).split('\n');
    const b = (newText == null ? '' : String(newText)).split('\n');
    const n = a.length, m = b.length;
    // LCS-матрица (файлы небольшие, O(n*m) приемлемо)
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { out.push({ t: 'ctx', text: a[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ t: 'del', text: a[i] }); i++; }
      else { out.push({ t: 'add', text: b[j] }); j++; }
    }
    while (i < n) { out.push({ t: 'del', text: a[i] }); i++; }
    while (j < m) { out.push({ t: 'add', text: b[j] }); j++; }
    return out;
  }

  // Свернуть длинные участки неизменённых строк (оставить контекст ±2)
  function compactDiff(rows, ctx) {
    const c = ctx == null ? 2 : ctx;
    const keep = new Array(rows.length).fill(false);
    rows.forEach((r, idx) => { if (r.t !== 'ctx') keep[idx] = true; });
    for (let k = 0; k < rows.length; k++) {
      if (!keep[k]) continue;
      for (let d = 1; d <= c; d++) {
        if (k - d >= 0) keep[k - d] = true;
        if (k + d < rows.length) keep[k + d] = true;
      }
    }
    const out = [];
    let skipped = 0;
    rows.forEach((r, idx) => {
      if (keep[idx]) {
        if (skipped) { out.push({ t: 'skip', text: '… ' + skipped + ' строк без изменений …' }); skipped = 0; }
        out.push(r);
      } else skipped++;
    });
    if (skipped) out.push({ t: 'skip', text: '… ' + skipped + ' строк без изменений …' });
    return out;
  }

  function renderDiffHtml(oldText, newText) {
    const rows = compactDiff(diffLines(oldText || '', newText || ''));
    const added = rows.filter((r) => r.t === 'add').length;
    const removed = rows.filter((r) => r.t === 'del').length;
    const head = '<div class="diff-sum">+' + added + ' −' + removed + '</div>';
    const body = rows.map((r) => {
      const sign = r.t === 'add' ? '+' : r.t === 'del' ? '−' : r.t === 'skip' ? '' : ' ';
      return '<div class="diff-line ' + r.t + '">' +
        '<span class="diff-sign">' + sign + '</span>' +
        '<span class="diff-text">' + escapeHtml(r.text || '') + '</span></div>';
    }).join('');
    return head + '<div class="diff">' + body + '</div>';
  }

  // Спец-вывод для write_file: diff + кнопка отката (если у файла была предыдущая версия)
  function renderWriteResult(bodyEl, path, previous, nextContent) {
    bodyEl.innerHTML = renderDiffHtml(previous || '', nextContent || '');
    if (previous == null) {
      const note = document.createElement('div');
      note.className = 'diff-note';
      note.textContent = '✔ новый файл: ' + path;
      bodyEl.appendChild(note);
      return;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-revert';
    btn.textContent = '↩ Откатить';
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const r = VFS.revertFile(path);
      if (!r.ok) { btn.textContent = '❌ ' + (r.error || 'ошибка'); return; }
      // Перерисовать diff: показываем «откат как обратную правку»
      renderWriteResult(bodyEl, path, nextContent, r.after);
      refreshFileList();
      scrollToBottom();
    });
    bodyEl.appendChild(btn);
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
  const PROMPT_HISTORY_KEY = 'tp-code-prompt-history';
  let promptHistory = [];
  let promptHistIdx = 0;
  try { promptHistory = JSON.parse(localStorage.getItem(PROMPT_HISTORY_KEY) || '[]') || []; } catch (e) { promptHistory = []; }
  promptHistIdx = promptHistory.length;

  async function sendMessage(explicitText) {
      if (running) return;
      let text = (typeof explicitText === 'string') ? explicitText.trim() : inputEl.value.trim();
      if (!text) return;

      if (text.charAt(0) === '/') {
        const parts = text.split(/\s+/);
        const cmd = parts[0];
        if (cmd === '/new' || cmd === '/clear') {
          inputEl.value = '';
          history = [];
          chatEl.innerHTML = '';
          if (emptyHint) { emptyHint.style.display = ''; chatEl.appendChild(emptyHint); }
          if (typeof updateTokenCounter === 'function') updateTokenCounter();
          return;
        }
        if (cmd === '/help') {
          inputEl.value = '';
          addErrorMessage('Команды: /new, /model <id>, /effort off|low|medium|high, /help');
          return;
        }
        if (cmd === '/model' && parts[1]) {
          const s = Settings.load();
          s.model = parts.slice(1).join(' ');
          Settings.save(s);
          settings = Settings.load();
          refreshModelBadge();
          if (typeof refreshQuickSelectors === 'function') refreshQuickSelectors();
          inputEl.value = '';
          addErrorMessage('Модель: ' + s.model);
          return;
        }
        if (cmd === '/effort' && parts[1]) {
          const eff = parts[1];
          if (['off', 'low', 'medium', 'high'].indexOf(eff) < 0) { addErrorMessage('Уровень: off|low|medium|high'); return; }
          const s = Settings.load();
          s.reasoningEffort = eff;
          Settings.save(s);
          settings = Settings.load();
          refreshModelBadge();
          if (typeof refreshQuickSelectors === 'function') refreshQuickSelectors();
          inputEl.value = '';
          addErrorMessage('Уровень: ' + eff);
          return;
        }
      }

      // Перед проверкой всегда перечитываем настройки из хранилища — источник истины localStorage
      settings = Settings.load();

      // Fallback: пустая модель/URL в localStorage не должны блокировать отправку.
      // Берём первое непустое значение из селектов или дефолт, и сохраняем обратно.
      if (!settings.model) {
        var _im = document.getElementById('in-model');
        var _imm = document.getElementById('in-model-manual');
        var _pick = (_im && _im.value) || (_imm && _imm.value) || (Settings.DEFAULTS && Settings.DEFAULTS.model) || '';
        if (_pick) { settings.model = _pick; try { Settings.save(settings); } catch (e) {} }
      }
      if (!settings.baseUrl) {
        settings.baseUrl = (Settings.DEFAULTS && Settings.DEFAULTS.baseUrl) || '';
        try { Settings.save(settings); } catch (e) {}
      }

      if (!settings.apiKey || !settings.baseUrl || !settings.model) {
        openSettings();
        if (settingsStatus) {
          settingsStatus.textContent = 'Заполни Base URL, ключ и модель';
          settingsStatus.className = 'status err';
        }
        return;
      }

      text = text.trim();
      // Фото, прикреплённые к сообщению: уходят в модель как image_url + data URL
      var _imgs = (typeof attachments !== 'undefined' && attachments) ? attachments.map(function (a) { return a.dataUrl; }) : [];
      if (!text && !_imgs.length) return;
      promptHistory.push(text || '[фото]');
      if (promptHistory.length > 50) promptHistory = promptHistory.slice(-50);
      try { localStorage.setItem(PROMPT_HISTORY_KEY, JSON.stringify(promptHistory)); } catch (e) {}
      promptHistIdx = promptHistory.length;

      if (typeof explicitText !== 'string') {
        inputEl.value = '';
        autosize();
      }
      addUserMessage(text, _imgs);
      if (_imgs.length) {
        history.push({
          role: 'user',
          content: [
            { type: 'text', text: text || 'Посмотри на изображение.' },
            ..._imgs.map(function (src) { return { type: 'image_url', image_url: { url: src } }; })
          ]
        });
        attachments = [];
        renderAttachments();
      } else {
        history.push({ role: 'user', content: text });
      }
      if (typeof updateTokenCounter === 'function') updateTokenCounter();
      await runAgentLoop();
    }

  // Прогон агента по уже добавленному в history последнему user-сообщению.
  // Используется и из sendMessage, и из кнопки «Продолжить» (fork диалога).
  async function runAgentLoop() {
    if (running) return;
    const last = history[history.length - 1];
    const text = last && last.role === 'user' ? last.content : '';
    if (!text) return;

    running = true;
    setPending(true);
    sendBtn.classList.add('stop');
    sendBtn.textContent = '■';
    currentAbort = new AbortController();
    showProgress();
    setTurn(1);
    showTyping(false);

    let assistant = null;
    let toolBlocks = [];
    const reasoningEnabled = Settings.load().showReasoning !== false;
    let reasoningBox = null, reasoningBody = null, reasoningText = '';
    let reasoningStart = 0, reasoningTimer = null;
    function ensureReasoning() {
      if (reasoningBox || !reasoningEnabled) return;
      reasoningBox = document.createElement('div');
      reasoningBox.className = 'reasoning-box';
      const head = document.createElement('div');
      head.className = 'rb-head';
      head.textContent = '💭 Размышления ';
      const timeSpan = document.createElement('span');
      timeSpan.className = 'rb-time';
      head.appendChild(timeSpan);
      head.onclick = function () { reasoningBox.classList.toggle('open'); };
      const body = document.createElement('div');
      body.className = 'rb-body';
      reasoningBox.appendChild(head);
      reasoningBox.appendChild(body);
      chatEl.appendChild(reasoningBox);
      reasoningBody = body;
      reasoningStart = Date.now();
      reasoningTimer = setInterval(function () {
        timeSpan.textContent = Math.floor((Date.now() - reasoningStart) / 1000) + ' с';
      }, 500);
      scrollToBottom();
    }
    function finishReasoning() {
      if (reasoningTimer) { clearInterval(reasoningTimer); reasoningTimer = null; }
    }

    try {
      await Agent.run({
        settings,
        history: history.slice(0, -1),
        userText: text,
        abortSignal: currentAbort.signal,
        hooks: {
          onTurn: function (turn) { setTurn(turn); showTyping(true); },
          onPlan: function (plan) { renderPlan(plan); },
          onCompress: function (info) {
            if (info && info.original > info.after) {
              setToolState(null);
              progressTool.textContent = '🗜 сжато ' + info.original + '→' + info.after;
              progressTool.className = 'progress-tool comp';
            }
          },
          onAssistantDelta: function (chunk) {
            finishReasoning();
            showTyping(false);
            if (!assistant) assistant = addAssistantMessage(history.length);
            assistant.append(chunk);
          },
          onReasoning: function (chunk) {
            if (!reasoningEnabled) return;
            ensureReasoning();
            reasoningText += chunk;
            if (reasoningBody) { reasoningBody.textContent = reasoningText; reasoningBody.scrollTop = reasoningBody.scrollHeight; }
            scrollToBottom();
          },
          onToolStart: function (name, args) {
            showTyping(false);
            setToolState({ name: name, phase: 'run' });
            assistant = null;
            toolBlocks.push({ name: name, el: addToolBlock(name, args) });
          },
          onToolEnd: function (name, result) {
            const ok = !(result && result.ok === false) && !(result && result.error);
            setToolState({ name: name, phase: ok ? 'done' : 'err' });
          },
          onError: function (e) { addErrorMessage(e && e.message ? e.message : String(e)); },
          onStepDone: function () {}
        }
      });
    } catch (e) {
      addErrorMessage(e && e.message ? e.message : String(e));
    } finally {
      finishReasoning();
      running = false;
      setPending(false);
      sendBtn.classList.remove('stop');
      sendBtn.textContent = '➤';
      showTyping(false);
      setToolState(null);
      hideProgress();
      saveSession();
      try { if (typeof updateTokenCounter === 'function') updateTokenCounter(); } catch (e) {}
    }
  }

  // Продолжить прерванный ход без явного «Продолжай» — используется при восстановлении сессии.
  function resumeLastTurn() {
    if (running) return;
    const cont = 'Продолжай с этого места.';
    addUserMessage(cont);
    history.push({ role: 'user', content: cont });
    saveSession();
    sendMessage(cont);
  }
  window.__resumeApi = {
    resumeLastTurn,
    hasPending,
    load: loadSession,
    get length() { return history.length; },
    get last() { return history[history.length - 1]; }
  };

  // Кнопка «Продолжить с этого сообщения» под ответом ассистента.
  function attachResumeButton(el) {
    if (!el || el.querySelector('.resume-row')) return;
    const row = document.createElement('div');
    row.className = 'resume-row';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'resume-btn';
    btn.textContent = '↻ Продолжить отсюда';
    btn.title = 'Обрезать историю до этого сообщения и продолжить';
    btn.addEventListener('click', () => resumeFrom(el));
    row.appendChild(btn);
    el.appendChild(row);
  }

  // Обрезает историю до указанного ответа ассистента (включительно) и продолжает.
  async function resumeFrom(el) {
    if (running) return;
    const idx = Number(el.getAttribute('data-hist'));
    if (!(idx >= 0) || idx >= history.length) return;
    // Обрезаем историю: оставляем всё до этого assistant включительно,
    // затем добавляем пустой user-стимул «продолжай», чтобы агент продолжил.
    history = history.slice(0, idx + 1);
    if (typeof updateTokenCounter === 'function') updateTokenCounter();
    // Удаляем все сообщения в чате после выбранного
    let node = el.nextElementSibling;
    while (node) {
      const next = node.nextElementSibling;
      node.remove();
      node = next;
    }
    const cont = 'Продолжай с этого места.';
    addUserMessage(cont);
    history.push({ role: 'user', content: cont });
    await runAgentLoop();
  }

  function stopRun() {
    if (currentAbort) {
      currentAbort.abort();
      addErrorMessage('Остановлено пользователем');
    }
  }
  // ---------- Экспорт/импорт всей сессии ----------
  const SESSION_FIELDS = ['baseUrl', 'model', 'temperature', 'maxTokens', 'profile'];

  function buildSession() {
    let fsExport = { files: {} };
    try {
      const r = VFS.exportFS();
      if (r && r.ok) fsExport = JSON.parse(r.json);
    } catch (e) { /* пусто */ }
    const safeSettings = {};
    SESSION_FIELDS.forEach((k) => { if (settings[k] !== undefined) safeSettings[k] = settings[k]; });
    const planSnap = (window.Agent && Agent.getPlan) ? Agent.getPlan() : null;
    const memory = (window.Settings && Settings.loadMemory) ? Settings.loadMemory() : '';
    const customTools = (window.Settings && Settings.loadCustomTools) ? Settings.loadCustomTools() : [];
    return {
      app: 'TokenPlan Code',
      version: 1,
      exportedAt: new Date().toISOString(),
      history: history.slice(),
      files: fsExport.files || {},
      plan: planSnap,
      memory: memory,
      customTools: customTools,
      settings: safeSettings
    };
  }

  function exportSession() {
    try {
      const data = buildSession();
      const json = JSON.stringify(data, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const d = new Date();
      const stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
        String(d.getDate()).padStart(2, '0') + '_' + String(d.getHours()).padStart(2, '0') +
        String(d.getMinutes()).padStart(2, '0');
      const name = 'tokenplan-session-' + stamp + '.json';
      // Android WebView не умеет a.download — сохраняем через мост (MainActivity.saveFile)
      if (window.AndroidBridge && typeof window.AndroidBridge.saveFile === 'function') {
        window.AndroidBridge.saveFile(name, json);
        closeDrawer();
        return;
      }
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
      closeDrawer();
    } catch (e) {
      alert('Экспорт не удался: ' + (e.message || e));
    }
  }

  function replayHistoryIntoChat() {
    chatEl.innerHTML = '';
    if (emptyHint) emptyHint.style.display = history.length ? 'none' : '';
    if (!history.length && emptyHint) chatEl.appendChild(emptyHint);
    history.forEach((msg, i) => {
      if (!msg) return;
      if (msg.role === 'user') {
        addUserMessage(String(msg.content || ''));
      } else if (msg.role === 'assistant') {
        const a = addAssistantMessage(i);
        a.setText(String(msg.content || ''));
        a.finalize();
        attachResumeButton(a.el);
      }
    });
    scrollToBottom();
  }

  function applySession(obj) {
    if (!obj || typeof obj !== 'object') throw new Error('Неверный формат файла');
    if (!Array.isArray(obj.history)) throw new Error('Нет поля history');
    // 1) история
    history = obj.history.filter((m) => m && (m.role === 'user' || m.role === 'assistant')).map((m) => ({
      role: m.role,
      content: String(m.content || '')
    }));
    // 2) файлы
    if (obj.files && typeof obj.files === 'object') {
      try { VFS.importFS({ files: obj.files }); } catch (e) { /* игнор */ }
    }
    // 3) память
    if (window.Settings && Settings.saveMemory) {
      Settings.saveMemory(typeof obj.memory === 'string' ? obj.memory : '');
    }
    // 4) кастомные инструменты
    if (window.Settings && Settings.saveCustomTools && Array.isArray(obj.customTools)) {
      Settings.saveCustomTools(obj.customTools);
    }
    // 5) настройки (без ключа!)
    if (obj.settings && typeof obj.settings === 'object') {
      settings = { ...settings, ...obj.settings };
      // ключ оставляем текущий, если импортируемый не задан
      Settings.save(settings);
    }
    // 6) план
    if (obj.plan && window.Agent) {
      if (Array.isArray(obj.plan)) {
        renderPlan(obj.plan);
      } else if (Array.isArray(obj.plan.steps)) {
        renderPlan(obj.plan.steps);
      }
    }
    // 7) перерисовать чат
    replayHistoryIntoChat();
    refreshModelBadge();
    refreshFileList();
    if (inProfile) inProfile.value = settings.profile || 'general';
    if (inMemory && window.Settings) inMemory.value = Settings.loadMemory();
  }

  // ---------- Мини-ZIP: распаковка встроенными средствами (без библиотек) ----------
  // Читает central directory, поддерживает метод store (0) и deflate (8) через DecompressionStream.
  async function unzipToVFS(file) {
    const buf = new Uint8Array(await file.arrayBuffer());
    function u16(o) { return buf[o] | (buf[o + 1] << 8); }
    function u32(o) { return (buf[o] | (buf[o + 1] << 8) | (buf[o + 2] << 16) | (buf[o + 3] << 24)) >>> 0; }
    // Найти End Of Central Directory (EOCD): сигнатура 0x06054b50
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
      if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Не ZIP-архив');
    const count = u16(eocd + 10);
    let off = u32(eocd + 16);
    let added = 0, failed = 0;
    for (let n = 0; n < count; n++) {
      if (u32(off) !== 0x02014b50) break;
      const method = u16(off + 10);
      const compSize = u32(off + 20);
      const nameLen = u16(off + 28);
      const extraLen = u16(off + 30);
      const commentLen = u16(off + 32);
      const localOff = u32(off + 42);
      const nameBytes = buf.subarray(off + 46, off + 46 + nameLen);
      const name = new TextDecoder('utf-8').decode(nameBytes);
      // Пропускаем папки и метаданные
      if (name.endsWith('/') || name.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(name)) {
        off += 46 + nameLen + extraLen + commentLen;
        continue;
      }
      // Локальный заголовок: смещение данных = localOff + 30 + имя_локальное + extra_локальное
      const lNameLen = u16(localOff + 26);
      const lExtraLen = u16(localOff + 28);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const comp = buf.subarray(dataStart, dataStart + compSize);
      let raw;
      if (method === 0) {
        raw = comp;
      } else if (method === 8) {
        if (typeof DecompressionStream === 'undefined') { failed++; off += 46 + nameLen + extraLen + commentLen; continue; }
        const ds = new DecompressionStream('deflate-raw');
        const stream = new Blob([comp]).stream().pipeThrough(ds);
        raw = new Uint8Array(await new Response(stream).arrayBuffer());
      } else {
        failed++; off += 46 + nameLen + extraLen + commentLen; continue;
      }
      const text = new TextDecoder('utf-8').decode(raw);
      const r = VFS.writeFile(name, text);
      if (r && r.ok) added++; else failed++;
      off += 46 + nameLen + extraLen + commentLen;
    }
    return { ok: added > 0, added, failed };
  }

  function importSessionFromFile(file) {
    if (!file) return;
    const name = (file.name || 'import.bin').replace(/^.*?[\\/]/, '');
    // ZIP-архив — распаковываем в проект
    if (/\.zip$/i.test(name)) {
      unzipToVFS(file).then((r) => {
        refreshFileList();
        closeDrawer();
        uiAlert('Архив распакован: ' + r.added + ' файл(ов)' + (r.failed ? ', пропущено: ' + r.failed : '') + '.', 'Импорт');
      }).catch((e) => uiAlert('Не удалось распаковать ZIP: ' + (e.message || e), 'Ошибка'));
      return;
    }
    const isJson = /\.json$/i.test(name) && (!file.type || file.type === '' || /json/i.test(file.type));
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      if (isJson) {
        try {
          const obj = JSON.parse(text);
          applySession(obj);
          closeDrawer();
          uiAlert('Сессия восстановлена: ' + history.length + ' сообщений, ' +
            Object.keys(VFS._all ? VFS._all() : {}).length + ' файлов.', 'Импорт');
        } catch (e) {
          // JSON невалидный — сохраняем как обычный файл
          const r = VFS.writeFile(name, text);
          if (!r || !r.ok) { uiAlert('Импорт не удался: ' + (r && r.error || e.message || e), 'Ошибка'); return; }
          refreshFileList();
          closeDrawer();
          uiAlert('JSON не похож на сессию — сохранён как файл: ' + name, 'Импорт');
        }
      } else {
        const r = VFS.writeFile(name, text);
        if (!r || !r.ok) { uiAlert('Не удалось сохранить: ' + (r && r.error || name), 'Ошибка'); return; }
        refreshFileList();
        closeDrawer();
        uiAlert('Файл добавлен в проект: ' + name + ' (' + text.length + ' симв.)', 'Импорт');
      }
    };
    reader.onerror = () => uiAlert('Не удалось прочитать файл', 'Ошибка');
    reader.readAsText(file);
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
    if (e.key !== 'Enter') return;
    // Пока идёт IME-композиция (китайский/японский ввод) — не мешаем
    if (e.isComposing || e.keyCode === 229) return;
    // Shift+Enter — перенос строки (по умолчанию textarea и так делает это)
    if (e.shiftKey) return;
    // Enter или Ctrl/Cmd+Enter — отправить
    e.preventDefault();
    if (running) return;
    sendMessage();
  });

  $('#btn-settings').addEventListener('click', openSettings);
  $('#btn-save').addEventListener('click', saveSettings);
  $('#btn-test').addEventListener('click', testConnection);
  const loadModelsBtn = $('#btn-load-models');
  if (loadModelsBtn) loadModelsBtn.addEventListener('click', loadModelList);
  // Чипы быстрой настройки провайдера: подставляют Base URL и модель
  document.querySelectorAll('.quick-models .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const base = chip.getAttribute('data-base') || '';
      const model = chip.getAttribute('data-model') || '';
      if (inBaseUrl && base) inBaseUrl.value = base;
      if (inModel && model) {
        if (![...inModel.options].some(o => o.value === model)) {
          const o = document.createElement('option');
          o.value = model; o.textContent = model;
          inModel.appendChild(o);
        }
        inModel.value = model;
      }
      const manual = document.getElementById('in-model-manual');
      if (manual) manual.value = '';
      if (settingsStatus) {
        settingsStatus.textContent = 'Подставлено: ' + model + ' — жми ↻ для загрузки списка или Проверить';
        settingsStatus.className = 'status';
      }
    });
  });
  const memClearBtn = $('#btn-memory-clear');
  if (memClearBtn) memClearBtn.addEventListener('click', () => {
    Settings.clearMemory();
    if (inMemory) inMemory.value = '';
  });

  $('#btn-files').addEventListener('click', openDrawer);
  $('#btn-drawer-close').addEventListener('click', closeDrawer);
  const expBtn = $('#btn-export-session');
  if (expBtn) expBtn.addEventListener('click', exportSession);
  const impBtn = $('#btn-import-session');
  const impFile = $('#import-file');
  if (impBtn && impFile) {
    impBtn.addEventListener('click', () => impFile.click());
    impFile.addEventListener('change', () => {
      const f = impFile.files && impFile.files[0];
      importSessionFromFile(f);
      impFile.value = '';
    });
  }
  // Импорт проекта из нескольких файлов: разложить в VFS с сохранением относительных путей.
  const impProjBtn = $('#btn-import-project');
  const impProjFiles = $('#import-project-files');
  if (impProjBtn && impProjFiles) {
    impProjBtn.addEventListener('click', () => impProjFiles.click());
    impProjFiles.addEventListener('change', () => {
      const list = impProjFiles.files || [];
      if (!list.length) { impProjFiles.value = ''; return; }
      let ok = 0, fail = 0;
      const pending = list.length;
      let done = 0;
      const finish = () => {
        done++;
        if (done < pending) return;
        refreshFileList();
        closeDrawer();
        uiAlert('Импортировано: ' + ok + ' файл(ов)' + (fail ? ', ошибок: ' + fail : '') + '.', 'Импорт проекта');
        impProjFiles.value = '';
      };
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        const relPath = (f.webkitRelativePath || f.name || 'file_' + i).replace(/^.*?[\\/]/, '');
        const reader = new FileReader();
        reader.onload = () => {
          const r = VFS.writeFile(relPath, String(reader.result || ''));
          if (r && r.ok) ok++; else fail++;
          finish();
        };
        reader.onerror = () => { fail++; finish(); };
        reader.readAsText(f);
      }
    });
  }
  // ---------- Добавление существующих файлов в проект ----------
  // (в отличие от «Новый файл», здесь мы не создаём пустышку, а читаем
  //  содержимое с устройства и кладём в VFS под исходным именем)
  const BIN_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|pdf|zip|woff2?|ttf|otf|mp3|mp4|wav|ogg)$/i;
  async function addFilesToProject(fileList) {
    const list = Array.from(fileList || []);
    if (!list.length) return 0;
    let ok = 0, fail = 0;
    for (const f of list) {
      const name = (f.webkitRelativePath || f.name || '').replace(/^.*?[\\/]/, '') || ('file_' + Date.now());
      if (/\.zip$/i.test(name) && typeof unzipToVFS === 'function') {
        const res = await unzipToVFS(f).catch(() => null);
        if (res) { ok += res.added || 0; fail += res.failed || 0; } else fail++;
      } else if (BIN_EXT.test(name)) {
        // бинарный файл — читаем как data URL и сохраняем как есть
        const dataUrl = await new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result || ''));
          r.onerror = () => rej(r.error || new Error('read error'));
          r.readAsDataURL(f);
        }).catch(() => '');
        if (!dataUrl) { fail++; continue; }
        const r = VFS.writeFile(name, dataUrl);
        if (r && r.ok) ok++; else fail++;
      } else {
        const text = await new Promise((res) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result || ''));
          r.onerror = () => res(null);
          r.readAsText(f);
        });
        if (text == null) { fail++; continue; }
        const r = VFS.writeFile(name, text);
        if (r && r.ok) ok++; else fail++;
      }
    }
    refreshFileList();
    return { ok, fail };
  }
  const addFilesBtn = $('#btn-add-files');
  const attachInput = $('#attach-input');
  const compAttachBtn = $('#btn-attach');
  if (addFilesBtn && attachInput) addFilesBtn.addEventListener('click', () => attachInput.click());
  if (compAttachBtn && attachInput) compAttachBtn.addEventListener('click', () => attachInput.click());
  if (attachInput) attachInput.addEventListener('change', async () => {
    const r = await addFilesToProject(attachInput.files);
    attachInput.value = '';
    if (r && (r.ok || r.fail)) {
      uiAlert('Добавлено: ' + r.ok + ' файл(ов)' + (r.fail ? ', ошибок: ' + r.fail : ''), 'Проект');
    }
  });

  // ---------- Фото-вложения к сообщению ----------
  let attachments = []; // [{name, dataUrl}]
  const photoBtn = $('#btn-photo');
  const photoInput = $('#photo-input');
  const attachStrip = $('#attach-strip');
  function renderAttachments() {
    if (!attachStrip) return;
    if (!attachments.length) { attachStrip.hidden = true; attachStrip.innerHTML = ''; return; }
    attachStrip.hidden = false;
    attachStrip.innerHTML = '';
    attachments.forEach((a, i) => {
      const d = document.createElement('div');
      d.className = 'attach-item';
      d.innerHTML = '<img alt="">';
      d.querySelector('img').src = a.dataUrl;
      const rm = document.createElement('button');
      rm.className = 'attach-remove';
      rm.type = 'button';
      rm.textContent = '✕';
      rm.onclick = () => { attachments.splice(i, 1); renderAttachments(); };
      d.appendChild(rm);
      attachStrip.appendChild(d);
    });
  }
  if (photoBtn && photoInput) {
    photoBtn.addEventListener('click', () => photoInput.click());
    photoInput.addEventListener('change', () => {
      const files = Array.from(photoInput.files || []);
      photoInput.value = '';
      let left = files.length;
      if (!left) return;
      files.forEach((f) => {
        const r = new FileReader();
        r.onload = () => {
          attachments.push({ name: f.name, dataUrl: String(r.result || '') });
          renderAttachments();
          if (--left === 0) autosize();
        };
        r.readAsDataURL(f);
      });
    });
  }

  // ---------- Предпросмотр проекта ----------
  const previewEl = $('#preview');
  const previewFrame = $('#preview-frame');
  const previewEmpty = $('#preview-empty');
  const previewFileLabel = $('#preview-file');
  function buildPreviewHtml() {
    // Инлайним относительные css/js прямо в HTML — iframe.srcdoc рисует без сети.
    if (typeof VFS.buildInlineHtml !== 'function') return null;
    const r = VFS.buildInlineHtml('index.html');
    return r && r.ok ? r.html : null;
  }
  function openPreview() {
    if (!previewEl) return;
    const html = buildPreviewHtml();
    if (!html) {
      previewEmpty.hidden = false;
      previewFrame.style.display = 'none';
    } else {
      previewEmpty.hidden = true;
      previewFrame.style.display = '';
      previewFrame.srcdoc = html;
    }
    if (previewFileLabel) previewFileLabel.textContent = 'index.html';
    previewEl.hidden = false;
    requestAnimationFrame(() => previewEl.classList.add('open'));
  }
  function closePreview() {
    if (!previewEl) return;
    previewEl.classList.remove('open');
    setTimeout(() => { previewEl.hidden = true; if (previewFrame) previewFrame.srcdoc = ''; }, 220);
  }
  const previewBtn = $('#btn-preview');
  if (previewBtn) previewBtn.addEventListener('click', openPreview);
  const previewReload = $('#preview-reload');
  if (previewReload) previewReload.addEventListener('click', () => {
    const html = buildPreviewHtml();
    if (html) previewFrame.srcdoc = html;
  });
  const previewClose = $('#preview-close');
  if (previewClose) previewClose.addEventListener('click', closePreview);

  // Публичный API для тестов
  window.__sessionApi = { build: buildSession, apply: applySession, export: exportSession };
  window.__filesApi = { add: addFilesToProject, preview: openPreview, closePreview, attachments: () => attachments.slice() };
  scrim.addEventListener('click', () => {
    closeDrawer();
  });

  $('#btn-new-file').addEventListener('click', async () => {
    const path = await uiPrompt('Имя файла в проекте', 'note.txt', 'Новый файл');
    if (!path) return;
    const r = VFS.writeFile(path, '');
    if (r && r.ok) refreshFileList();
    else uiAlert('Не удалось создать файл: ' + (r && r.error || path), 'Ошибка');
  });

  $('#btn-clear-chat').addEventListener('click', async () => {
    const yes = await uiConfirm('Начать новый чат? История сообщений будет очищена (файлы останутся).', 'Новый чат');
    if (!yes) return;
    history = [];
    chatEl.innerHTML = '';
    if (emptyHint) { emptyHint.style.display = ''; chatEl.appendChild(emptyHint); }
    if (typeof updateTokenCounter === 'function') updateTokenCounter();
    closeDrawer();
  });

  // Быстрые модели
  document.querySelectorAll('.chip[data-base]').forEach((chip) => {
    chip.addEventListener('click', () => {
      inBaseUrl.value = chip.dataset.base;
      inModel.value = chip.dataset.model;
    });
  });

  // Поиск по истории
  if (btnSearch) btnSearch.addEventListener('click', openSearch);
  if (searchClose) searchClose.addEventListener('click', closeSearch);
  if (searchPrev) searchPrev.addEventListener('click', () => focusSearchHit(searchIdx - 1));
  if (searchNext) searchNext.addEventListener('click', () => focusSearchHit(searchIdx + 1));
  if (searchInput) {
    let searchTimer = null;
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runSearch(searchInput.value), 150);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (searchHits.length) focusSearchHit(searchIdx + (e.shiftKey ? -1 : 1));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeSearch();
      }
    });
  }
  // Публичный API для тестов
  window.__searchApi = { run: runSearch, open: openSearch, close: closeSearch, next: () => focusSearchHit(searchIdx + 1), prev: () => focusSearchHit(searchIdx - 1), get hits() { return searchHits.length; } };
  window.__tokenApi = {
    count: countTokens,
    update: updateTokenCounter,
    get text() { return tokenCounter ? tokenCounter.textContent : ''; }
  };

  // Свайп для закрытия drawer/настроек
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeDrawer();
      settingsEl.classList.remove('open');
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      openSearch();
    }
  });

  // Инициализация
  loadSession();
  if (history.length) {
    try { replayHistoryIntoChat(); } catch (e) { /* игнор */ }
  }
  refreshModelBadge();
  refreshFileList();
  autosize();
  if (typeof updateTokenCounter === 'function') updateTokenCounter();
  // Прерванная задача: приложение закрывалось во время ответа агента.
  if (hasPending() && history.length) {
    const last = history[history.length - 1];
    if (last && last.role === 'assistant') {
      setTimeout(() => {
        uiConfirm('Прошлый ответ агента был прерван. Продолжить с этого места?', 'Продолжить?')
          .then((ok) => { if (ok) resumeLastTurn(); });
      }, 400);
    }
    setPending(false);
  }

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
  // Экспорт для Android-моста: обработка системной кнопки «Назад».
  window.closeDrawer = closeDrawer;
  if (typeof closeSettings === 'function') window.closeSettings = closeSettings;
})();
