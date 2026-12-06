// Хранение и загрузка настроек модели (localStorage)
(function () {
  const KEY = 'tp-code-settings';

  const DEFAULTS = {
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    temperature: 0.3
  };

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return { ...DEFAULTS };
      return { ...DEFAULTS, ...JSON.parse(raw) };
    } catch (e) {
      return { ...DEFAULTS };
    }
  }

  function save(settings) {
    const clean = {
      baseUrl: String(settings.baseUrl || '').trim().replace(/\/+$/, ''),
      apiKey: String(settings.apiKey || '').trim(),
      model: String(settings.model || '').trim(),
      temperature: clamp(Number(settings.temperature), 0, 2, 0.3)
    };
    localStorage.setItem(KEY, JSON.stringify(clean));
    return clean;
  }

  function clamp(v, min, max, fallback) {
    if (!Number.isFinite(v)) return fallback;
    return Math.min(max, Math.max(min, v));
  }

  window.Settings = { load, save, DEFAULTS };
})();
