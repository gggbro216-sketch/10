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

  function mergeWithCache(baseUrl) {
    var c = cachedModels(baseUrl) || [];
    return c;
  }

  window.Models = {
    getProviders: getProviders,
    getProvider: getProvider,
    fetchModels: fetchModels,
    cachedModels: cachedModels,
    mergeWithCache: mergeWithCache
  };
})();
