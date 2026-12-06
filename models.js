// models.js — пресеты провайдеров + загрузка списка моделей по API-ключу
(function () {
  var PROVIDERS = [
    { id: 'openai',     label: 'OpenAI',        baseUrl: 'https://api.openai.com/v1',       needsKey: true },
    { id: 'openrouter', label: 'OpenRouter',    baseUrl: 'https://openrouter.ai/api/v1',    needsKey: true },
    { id: 'groq',       label: 'Groq',          baseUrl: 'https://api.groq.com/openai/v1',  needsKey: true },
    { id: 'deepseek',   label: 'DeepSeek',      baseUrl: 'https://api.deepseek.com/v1',     needsKey: true },
    { id: 'mistral',    label: 'Mistral',       baseUrl: 'https://api.mistral.ai/v1',       needsKey: true },
    { id: 'together',   label: 'Together',      baseUrl: 'https://api.together.xyz/v1',     needsKey: true },
    { id: 'ollama',     label: 'Ollama (лок.)', baseUrl: 'http://localhost:11434/v1',       needsKey: false },
    { id: 'custom',     label: 'Своё (URL)',    baseUrl: '',                                 needsKey: true }
  ];

  var CACHE_KEY = 'tp-code-models';

  function getProviders() { return PROVIDERS.slice(); }
  function getProvider(id) {
    for (var i = 0; i < PROVIDERS.length; i++) if (PROVIDERS[i].id === id) return PROVIDERS[i];
    return PROVIDERS[PROVIDERS.length - 1];
  }

  // Кэш: { baseUrl: { ts, list:[{id,label}] } }
  function loadCache() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function saveCache(obj) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(obj)); } catch (e) {} }

  function cachedModels(baseUrl) {
    var c = loadCache();
    return (c[baseUrl] && Array.isArray(c[baseUrl].list)) ? c[baseUrl].list : null;
  }

  function headers(apiKey) {
    var h = { 'Content-Type': 'application/json' };
    if (apiKey) h['Authorization'] = 'Bearer ' + apiKey;
    return h;
  }

  // Запрос списка моделей: GET {base}/models
  function fetchModels(baseUrl, apiKey) {
    baseUrl = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl) return Promise.reject(new Error('Не задан baseUrl'));
    var url = baseUrl + '/models';
    return fetch(url, { method: 'GET', headers: headers(apiKey) })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status + (r.status === 401 ? ' — неверный ключ' : ''));
        return r.json();
      })
      .then(function (json) {
        var arr = (json && (json.data || json.models)) || [];
        var list = [];
        for (var i = 0; i < arr.length; i++) {
          var m = arr[i];
          var id = typeof m === 'string' ? m : (m.id || m.name || m.model);
          if (!id) continue;
          // отсеиваем явно не-чат модели
          if (/embed|whisper|tts|dall|audio|moderation|rerank|image/i.test(id)) continue;
          list.push({ id: id, label: id });
        }
        list.sort(function (a, b) { return a.id.localeCompare(b.id); });
        if (!list.length) throw new Error('Список моделей пуст');
        var c = loadCache(); c[baseUrl] = { ts: Date.now(), list: list }; saveCache(c);
        return list;
      });
  }

  // Принимает свежий список моделей (опц.), объединяет с кэшем.
  // Всегда возвращает массив объектов { id, label }.
  function mergeWithCache(baseUrl, fresh) {
    var map = Object.create(null);
    var cached = cachedModels(baseUrl) || [];
    (cached || []).forEach(function (m) {
      if (!m) return;
      var id = typeof m === 'string' ? m : m.id;
      if (!id) return;
      map[id] = { id: id, label: (m.label || id) };
    });
    (fresh || []).forEach(function (m) {
      if (!m) return;
      var id = typeof m === 'string' ? m : m.id;
      if (!id) return;
      map[id] = { id: id, label: (m.label || id) };
    });
    var out = Object.keys(map).map(function (id) { return map[id]; });
    out.sort(function (a, b) { return a.id.localeCompare(b.id); });
    // сохраняем объединение в кэш, чтобы следующий openSettings был с данными
    if (fresh && fresh.length && baseUrl) {
      try {
        var c = loadCache();
        c[baseUrl] = { ts: Date.now(), list: out };
        saveCache(c);
      } catch (e) { /* ignore quota */ }
    }
    return out;
  }

  window.Models = {
    getProviders: getProviders,
    getProvider: getProvider,
    fetchModels: fetchModels,
    cachedModels: cachedModels,
    mergeWithCache: mergeWithCache
  };
})();
