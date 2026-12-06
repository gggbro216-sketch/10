// settings.js — настройки, профили, кастомные инструменты, память
(function () {
  var KEY = 'tp-code-settings';
  var DEFAULTS = { provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini', temperature: 0.3, profile: 'general', reasoningEffort: 'medium', showReasoning: true };

  function load() {
    try {
      var o = {};
      for (var dk in DEFAULTS) if (DEFAULTS.hasOwnProperty(dk)) o[dk] = DEFAULTS[dk];
      var r = localStorage.getItem(KEY);
      if (r) { var p = JSON.parse(r); for (var k in p) if (p.hasOwnProperty(k)) o[k] = p[k]; }
      return o;
   } catch (e) {
      var f = {};
      for (var fk in DEFAULTS) if (DEFAULTS.hasOwnProperty(fk)) f[fk] = DEFAULTS[fk];
      return f;
   }
  }

  function clamp(v, a, b, fb) { return (typeof v === 'number' && isFinite(v)) ? Math.min(b, Math.max(a, v)) : fb; }

  function save(s) {
    var eff = String(s.reasoningEffort || 'medium');
    if (['low', 'medium', 'high', 'off'].indexOf(eff) < 0) eff = 'medium';
    var c = {
      provider: String(s.provider || 'openai'),
      baseUrl: String(s.baseUrl || '').trim().replace(/\/+$/, ''),
      apiKey: String(s.apiKey || '').trim(),
      model: String(s.model || '').trim(),
      temperature: clamp(Number(s.temperature), 0, 2, 0.3),
      profile: String(s.profile || 'general'),
      reasoningEffort: eff,
      showReasoning: !!s.showReasoning
    };
    localStorage.setItem(KEY, JSON.stringify(c));
    return c;
  }

  var PROFILES = {
    general:  { label: 'Обычный', hint: '' },
    coding:   { label: 'Кодовый', hint: 'Пиши минимальные диффы, соблюдай стиль кода, перед «готово» прогоняй через run_js.' },
    reviewer: { label: 'Ревьюер', hint: 'Ревью: баги, гонки, безопасность, крайние случаи. Указывай файл:строку.' },
    brief:    { label: 'Краткий', hint: 'Отвечай 1–3 строки без вступлений.' }
  };
  function getProfile(id) { return PROFILES[id] || PROFILES.general; }

  var TOOLS_KEY = 'tp-code-custom-tools';
  function loadCustomTools() {
    try { var r = localStorage.getItem(TOOLS_KEY); if (!r) return []; var a = JSON.parse(r); return Array.isArray(a) ? a.slice(0, 10) : []; } catch (e) { return []; }
  }
  function saveCustomTools(list) {
    var clean = [];
    if (Array.isArray(list)) {
      for (var i = 0; i < list.length && i < 10; i++) {
        var t = list[i];
        var name = String(t.name || '').trim().replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 40);
        var code = String(t.code || '').slice(0, 4000);
        if (name && code) clean.push({
          name: name,
          description: String(t.description || '').slice(0, 300),
          params: String(t.params || '{"arg":"string"}').slice(0, 400),
          code: code
        });
      }
    }
    try { if (clean.length) localStorage.setItem(TOOLS_KEY, JSON.stringify(clean)); else localStorage.removeItem(TOOLS_KEY); } catch (e) {}
    return clean;
  }

  var MEM_KEY = 'tp-code-memory';
  function loadMemory() { try { return String(localStorage.getItem(MEM_KEY) || ''); } catch (e) { return ''; } }
  function saveMemory(t) {
    var c = String(t || '').slice(0, 4000);
    try { if (c.trim()) localStorage.setItem(MEM_KEY, c); else localStorage.removeItem(MEM_KEY); } catch (e) {}
    return c;
  }
  function clearMemory() { try { localStorage.removeItem(MEM_KEY); } catch (e) {} return ''; }

  window.Settings = {
    load: load, save: save, DEFAULTS: DEFAULTS,
    PROFILES: PROFILES, getProfile: getProfile,
    loadCustomTools: loadCustomTools, saveCustomTools: saveCustomTools,
    loadMemory: loadMemory, saveMemory: saveMemory, clearMemory: clearMemory
  };
})();
