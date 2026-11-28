(() => {
 if (globalThis.SuperChromeAIProviders) return;
 // Direct calls from the extension to the provider the user chose. The key never goes anywhere else.
 const BASE = { anthropic: 'https://api.anthropic.com', openai: 'https://api.openai.com', gemini: 'https://generativelanguage.googleapis.com' };

 class AIError extends Error { constructor(code, message) { super(message); this.code = code; } }

 function headers(provider, key) {
  if (provider === 'anthropic') return { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json' };
  if (provider === 'openai') return { authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  return { 'x-goog-api-key': key, 'content-type': 'application/json' };
 }

 async function call(provider, key, path, body) {
  if (!BASE[provider]) throw new AIError('config', 'Unknown provider');
  let response;
  try {
   response = await fetch(BASE[provider] + path, { method: body ? 'POST' : 'GET', headers: headers(provider, key), body: body ? JSON.stringify(body) : undefined });
  } catch (error) {
   throw new AIError('network', 'Could not reach the provider. Check your connection and that SuperChrome has access to it.');
  }
  if (response.ok) return response.json();
  let detail = '';
  try { const data = await response.json(); detail = data?.error?.message || data?.message || ''; } catch { /* no body */ }
  if (response.status === 401 || response.status === 403) throw new AIError('auth', detail || 'The provider rejected this key.');
  if (response.status === 429) throw new AIError('rate', detail || 'Rate limit or quota reached.');
  throw new AIError('provider', detail || `The provider answered ${response.status}.`);
 }

 const isChatModel = id => !/(embedding|embed|audio|tts|whisper|transcribe|realtime|image|dall-e|moderation|search|computer-use|vision|instruct|davinci|babbage|codex|sora|live|aqa|imagen|veo|learnlm|gemma|robotics)/i.test(id);

 async function list(provider, key) {
  if (provider === 'anthropic') {
   const data = await call(provider, key, '/v1/models?limit=100');
   return (data.data || []).map(m => ({ id: m.id, label: m.display_name || m.id }));
  }
  if (provider === 'openai') {
   const data = await call(provider, key, '/v1/models');
   return (data.data || []).map(m => m.id).filter(id => /^(gpt-|o\d|chatgpt)/.test(id) && isChatModel(id)).sort().reverse().map(id => ({ id, label: id }));
  }
  const data = await call(provider, key, '/v1beta/models?pageSize=200');
  return (data.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, '')).filter(id => /^gemini/.test(id) && isChatModel(id)).sort().reverse().map(id => ({ id, label: id }));
 }

 async function complete(provider, key, model, system, user) {
  if (provider === 'anthropic') {
   const data = await call(provider, key, '/v1/messages', { model, max_tokens: 3000, system, messages: [{ role: 'user', content: user }] });
   return (data.content || []).filter(part => part.type === 'text').map(part => part.text).join('');
  }
  if (provider === 'openai') {
   const data = await call(provider, key, '/v1/chat/completions', { model, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] });
   return data.choices?.[0]?.message?.content || '';
  }
  const data = await call(provider, key, `/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
   systemInstruction: { parts: [{ text: system }] },
   contents: [{ role: 'user', parts: [{ text: user }] }],
   generationConfig: { responseMimeType: 'application/json', temperature: 0 }
  });
  return (data.candidates?.[0]?.content?.parts || []).map(part => part.text || '').join('');
 }

 globalThis.SuperChromeAIProviders = { list, complete, AIError };
})();
