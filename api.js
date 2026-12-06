// api.js — клиент OpenAI-совместимого API со стримингом, tool calls и reasoning
(function () {
  function endpoint(baseUrl, path) {
    const b = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!b) throw new Error('Не задан Base URL');
    return b + path;
  }

  function headers(apiKey) {
    const h = { 'Content-Type': 'application/json' };
    if (apiKey) h['Authorization'] = 'Bearer ' + apiKey;
    if (typeof location !== 'undefined' && location.origin) {
      h['HTTP-Referer'] = location.origin;
      h['X-Title'] = 'TokenPlan Code';
    }
    return h;
  }

  async function check(baseUrl, apiKey) {
    const res = await fetch(endpoint(baseUrl, '/models'), { method: 'GET', headers: headers(apiKey) });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error('HTTP ' + res.status + (body ? ': ' + body.slice(0, 200) : ''));
    }
    const json = await res.json();
    const ids = Array.isArray(json.data) ? json.data.map((m) => m.id) : [];
    return { ok: true, models: ids };
  }

  /**
   * Стриминговый вызов chat/completions.
   * opts: { baseUrl, apiKey, model, temperature, reasoningEffort, messages, tools, onDelta, onReasoning, signal }
   * Возвращает { content, reasoning, toolCalls }.
   */
  async function chatCompletion(opts) {
    const {
      baseUrl, apiKey, model, temperature = 0.3,
      reasoningEffort, messages, tools, onDelta, onReasoning, signal
    } = opts;

    const body = { model, messages, temperature, stream: true };
    if (tools && tools.length) {
      body.tools = tools;
      body.tool_choice = 'auto';
    }
    if (reasoningEffort && reasoningEffort !== 'off') {
      body.reasoning_effort = reasoningEffort;
      body.reasoning = { effort: reasoningEffort };
    }

    const res = await fetch(endpoint(baseUrl, '/chat/completions'), {
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify(body),
      signal
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error('HTTP ' + res.status + (text ? ': ' + text.slice(0, 400) : ''));
    }

    if (!res.body || !res.body.getReader) {
      const json = await res.json();
      return parseNonStream(json);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let reasoning = '';
    const toolCallsByIndex = {};

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        let chunk;
        try { chunk = JSON.parse(data); } catch (e) { continue; }
        const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
        if (!delta) continue;
        const rp = delta.reasoning_content || delta.reasoning || delta.thinking;
        if (typeof rp === 'string' && rp) {
          reasoning += rp;
          if (onReasoning) onReasoning(rp);
        }
        if (delta.content) {
          content += delta.content;
          if (onDelta) onDelta(delta.content);
        }
        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index != null ? tc.index : 0;
            if (!toolCallsByIndex[idx]) {
              toolCallsByIndex[idx] = { id: '', type: 'function', function: { name: '', arguments: '' } };
            }
            const acc = toolCallsByIndex[idx];
            if (tc.id) acc.id = tc.id;
            if (tc.function) {
              if (tc.function.name) acc.function.name += tc.function.name;
              if (tc.function.arguments) acc.function.arguments += tc.function.arguments;
            }
          }
        }
      }
    }

    const toolCalls = Object.keys(toolCallsByIndex).sort((a, b) => a - b).map((k) => toolCallsByIndex[k]);
    toolCalls.forEach((t, i) => { if (!t.id) t.id = 'call_' + Date.now() + '_' + i; });
    return { content, reasoning, toolCalls };
  }

  function parseNonStream(json) {
    const msg = json.choices && json.choices[0] && json.choices[0].message;
    if (!msg) return { content: '', reasoning: '', toolCalls: [] };
    return {
      content: msg.content || '',
      reasoning: msg.reasoning_content || msg.reasoning || '',
      toolCalls: Array.isArray(msg.tool_calls) ? msg.tool_calls : []
    };
  }

  window.API = { check, chatCompletion, parseNonStream };
})();
