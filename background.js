// Toggle floating translator bar on the active tab when clicking the extension icon
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['floating_translator.js']
    });
  } catch (err) {
    console.error('Cannot inject floating translator:', err);
  }
});

// Handle messages from Side Panel
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'FETCH_IMAGE_AS_BASE64') {
    fetchImageAsBase64(message.url, message.referer)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true; // keep channel open for async response
  }

  if (message.type === 'TRANSLATE_IMAGE_GEMINI') {
    translateWithGemini(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message, status: err.status || 0 }));
    return true;
  }

  if (message.type === 'LIST_GEMINI_MODELS') {
    listGeminiModels(message.apiKey)
      .then((models) => sendResponse({ ok: true, models }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'LOCAL_OCR_INPAINT') {
    callLocalBackend(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'TRANSLATE_BLOCKS_GEMINI') {
    translateBlocksWithGemini(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message, status: err.status || 0 }));
    return true;
  }

  if (message.type === 'TRANSLATE_BLOCKS_OPENCODE') {
    translateBlocksWithOpenCode(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'LIST_OPENCODE_MODELS') {
    listOpenCodeModels(message.payload)
      .then((models) => sendResponse({ ok: true, models }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'LIST_OLLAMA_MODELS') {
    listOllamaModels(message.ollamaUrl)
      .then((models) => sendResponse({ ok: true, models }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'TRANSLATE_BLOCKS_OLLAMA') {
    translateBlocksWithOllama(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'TRANSLATE_BLOCKS_GROQ') {
    translateBlocksWithGroq(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message, status: err.status || 0 }));
    return true;
  }

  if (message.type === 'LIST_GROQ_MODELS') {
    listGroqModels(message.apiKey)
      .then((models) => sendResponse({ ok: true, models }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'TRANSLATE_BLOCKS_OPENROUTER') {
    translateBlocksWithOpenRouter(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message, status: err.status || 0 }));
    return true;
  }

  if (message.type === 'LIST_OPENROUTER_MODELS') {
    listOpenRouterModels(message.apiKey)
      .then((models) => sendResponse({ ok: true, models }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'CHECK_BACKEND_HEALTH') {
    checkBackendHealth(message.url)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'TRANSLATE_SUBTITLE_LINES') {
    translateSubtitleLines(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message, status: err.status || 0 }));
    return true;
  }

  if (message.type === 'TRANSLATE_SUBTITLE_FAST') {
    translateSubtitleFast(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'CAPTURE_VISIBLE_TAB') {
    chrome.tabs.captureVisibleTab(sender.tab?.windowId, { format: 'jpeg', quality: 92 }, (dataUrl) => {
      if (chrome.runtime.lastError || !dataUrl) {
        sendResponse({ ok: false, error: chrome.runtime.lastError?.message || 'แคปภาพไม่สำเร็จ' });
      } else {
        sendResponse({ ok: true, dataUrl });
      }
    });
    return true;
  }
});

let cachedOpenCodeSession = null;

async function listOpenCodeModels() {
  let res;
  try {
    res = await fetch('http://127.0.0.1:8765/opencode/models');
  } catch (_) {
    throw new Error('ยังไม่ได้เปิดระบบแปลบนคอม (เปิดระบบแปล.bat) — หรือสลับใช้ Groq / OpenRouter / Gemini ฟรี 24 ชม.');
  }
  if (!res.ok) {
    throw new Error(`ดึงรายชื่อ Model ไม่สำเร็จ (${res.status}) — เช็กว่าเปิด Local Backend แล้ว`);
  }
  const json = await res.json();
  return json.models || [];
}

async function checkBackendHealth(url) {
  const base = String(url || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('ยังไม่ได้ใส่ URL');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${base}/health`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

const TONE_INSTRUCTIONS = {
  natural: 'Use natural, modern Thai dialogue that reads smoothly. Pick ONE natural pronoun per speaker (never write slashes like ฉัน/นาย/เธอ/ผม).',
  rough: 'Use raw, rough, edgy, street-slang Thai dialogue (กู/มึง/แก/ไอ้เวร/แม่ง) with strong attitude and punchy phrasing.',
  royal: 'Use noble, royal, fantasy-aristocratic Thai (ข้า/ท่าน/ฝ่าบาท/หม่อมฉัน/กระหม่อม) with elegant, dignified wording.',
  wuxia: 'Use classic Chinese martial arts / murim Thai style (ข้า/เจ้า/ศิษย์พี่/ผู้น้อย/ประมุข/ยุทธภพ) with dramatic wuxia flair.',
  romcom: 'Use cute, lively, casual youth Thai dialogue with warm romantic-comedy charm.',
  mature_sweet: 'Use warm, intimate, affectionate Thai dialogue for mature romance manga.',
  mature_shy: 'Use shy, gentle, hesitant, soft-spoken Thai dialogue with tender emotional nuance.',
  mature_bold: 'Use direct, passionate, emotionally expressive Thai dialogue for mature manga.',
  mature_raw: 'Use raw, unfiltered, intense spoken Thai dialogue matching dramatic mature manga.'
};

async function listOllamaModels(ollamaUrl) {
  const baseUrl = (ollamaUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/api/tags`);
  if (!res.ok) throw new Error(`เชื่อมต่อ Ollama ไม่ได้ (${res.status})`);
  const json = await res.json();
  return (json.models || []).map((m) => m.name).sort();
}

function cleanThaiOutput(raw) {
  return String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
    .replace(/\/(ค่ะ|คะ|ครับ|ผม|ฉัน|เธอ|นาย)/g, '')
    .trim()
    .replace(/^["']|["']$/g, '');
}

function isBadThaiOutput(thai) {
  if (!thai) return true;
  if (/[\u4e00-\u9fff]/.test(thai)) return true;
  if (/โอเคเลย|กรุณา|ส่งข้อความ|พร้อมแล้วที่จะ|ข้อความการ์ตูน/.test(thai)) return true;
  return false;
}

async function translateBlocksWithOllama({ ollamaUrl, ollamaModel, blocks, extraContext, tone, glossary }) {
  if (!blocks || !blocks.length) return { translations: [] };
  const baseUrl = (ollamaUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const toneGuide = TONE_INSTRUCTIONS[tone] || (tone && tone !== 'natural' ? tone : TONE_INSTRUCTIONS.natural);
  const modelName = ollamaModel || 'qwen3.5:4b';
  const isQwen3 = /qwen3/i.test(modelName);

  const resultMap = new Map();

  // Fast Batch Path: translate all bubbles on the page in ONE single /api/chat call (3-5x faster)
  if (blocks.length > 1) {
    const batchSystemPrompt = [
      'You are a manga translator. Translate EVERY numbered comic dialogue line into natural Thai.',
      `Style: ${toneGuide}`,
      glossary ? `Glossary: ${glossary}` : '',
      'STRICT RULES:',
      '- Output ONLY the translated lines in exact format: [id] Thai translation',
      '- Keep EVERY [id] from input on its own line. Do NOT merge, skip, or renumber IDs.',
      '- NEVER greet, NEVER chat, NEVER explain, NEVER use emojis, NEVER output Chinese characters (中文).',
      '- Transliterate character names into Thai (e.g. Seira-chan -> เซระจัง).',
      '- Keep each line concise to fit inside a manga speech bubble.'
    ]
      .filter(Boolean)
      .join('\n');

    const batchUserMsg = blocks.map((b) => `[${b.id}] ${b.original}`).join('\n');
    const batchCtx = Math.min(2048, Math.max(768, blocks.length * 140 + 384));
    const batchPred = Math.min(1024, blocks.length * 80 + 64);

    try {
      const batchReq = {
        model: modelName,
        messages: [
          { role: 'system', content: batchSystemPrompt },
          { role: 'user', content: batchUserMsg }
        ],
        stream: false,
        keep_alive: '10m',
        options: {
          temperature: 0.3,
          top_p: 0.9,
          repeat_penalty: 1.1,
          num_predict: batchPred,
          num_ctx: batchCtx
        }
      };
      if (isQwen3) batchReq.think = false;

      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batchReq)
      });

      if (res.ok) {
        const json = await res.json();
        const rawText = String(json.message?.content || json.response || '').replace(
          /<think>[\s\S]*?<\/think>/gi,
          ''
        );
        const validIds = new Set(blocks.map((b) => String(b.id)));
        for (const line of rawText.split(/\r?\n/)) {
          const m = line.match(/^\s*(?:\[(\d+)\]|(\d+)[\)\.\:])\s*(.+)$/);
          if (!m) continue;
          const idStr = m[1] ?? m[2];
          if (!validIds.has(idStr)) continue;
          const cleaned = cleanThaiOutput(m[3]);
          if (!isBadThaiOutput(cleaned)) {
            resultMap.set(idStr, cleaned);
          }
        }
      }
    } catch (_) {
      // Fall through to per-block fallback for any untranslated blocks
    }
  }

  // Fallback / Single-block Path: translate ONLY missing or rejected blocks 1-by-1 with compact KV cache
  const remaining = blocks.filter((b) => !resultMap.has(String(b.id)));
  if (remaining.length > 0) {
    const singleSystemPrompt = [
      'You are a manga translator. Translate the given English/foreign comic dialogue into natural Thai.',
      `Style: ${toneGuide}`,
      glossary ? `Glossary: ${glossary}` : '',
      'STRICT RULES:',
      '- Reply ONLY with the Thai translation text. Nothing else.',
      '- NEVER greet, NEVER chat, NEVER ask for more text, NEVER explain, NEVER use emojis.',
      '- NEVER output Chinese characters (中文).',
      '- Transliterate character names into Thai (e.g. Seira-chan -> เซระจัง).',
      '- Keep it concise to fit inside a manga speech bubble.'
    ]
      .filter(Boolean)
      .join('\n');

    for (const b of remaining) {
      let thai = '';
      for (let retry = 0; retry < 3; retry++) {
        const userMsg =
          retry === 0
            ? `Translate this comic line to Thai:\n"${b.original}"`
            : `Translate ONLY this text to Thai (no chat, no Chinese, no emojis):\n"${b.original}"`;

        const reqBody = {
          model: modelName,
          messages: [
            { role: 'system', content: singleSystemPrompt },
            { role: 'user', content: userMsg }
          ],
          stream: false,
          keep_alive: '10m',
          options: {
            temperature: retry === 0 ? 0.3 : 0.5,
            top_p: 0.9,
            repeat_penalty: retry === 0 ? 1.1 : 1.25,
            num_predict: 160,
            num_ctx: 512
          }
        };
        if (isQwen3) reqBody.think = false;

        const res = await fetch(`${baseUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(reqBody)
        });

        if (!res.ok) {
          let errDetail = '';
          try {
            const errText = await res.text();
            try {
              const parsed = JSON.parse(errText);
              errDetail = parsed.error || errText;
            } catch (_) {
              errDetail = errText;
            }
          } catch (_) {}
          if (res.status === 500 && /repeat/i.test(errDetail)) {
            if (retry < 2) continue;
            thai = b.original;
            break;
          }
          throw new Error(`Ollama ${res.status}: ${errDetail.slice(0, 140)}`);
        }
        const json = await res.json();
        thai = cleanThaiOutput(json.message?.content || json.response || '');
        const isChatFiller = /โอเคเลย|กรุณา|ส่งข้อความ|พร้อมแล้วที่จะ|ข้อความการ์ตูน/.test(thai);
        if (!isBadThaiOutput(thai)) break;
        if (retry === 2 && isChatFiller) thai = b.original;
      }
      resultMap.set(String(b.id), thai || b.original);
    }
  }

  return {
    translations: blocks.map((b) => ({
      id: b.id,
      thai: resultMap.get(String(b.id)) || ''
    }))
  };
}

async function translateBlocksWithOpenCode({
  opencodeUrl,
  opencodePassword,
  opencodeModel,
  blocks,
  extraContext,
  tone,
  glossary,
  contextBase64,
  mode
}) {
  if (!blocks || !blocks.length) return { translations: [] };
  const res = await fetch('http://127.0.0.1:8765/opencode/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      opencodeUrl: opencodeUrl || null,
      opencodePassword: opencodePassword || null,
      model: opencodeModel || null,
      blocks,
      extraContext: extraContext || '',
      tone: tone || 'natural',
      glossary: glossary || '',
      contextBase64: contextBase64 || null,
      mode: mode || 'manga'
    })
  });
  if (!res.ok) {
    let detail = `OpenCode error (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.detail) detail = errJson.detail;
    } catch (_) {}
    throw new Error(detail);
  }
  return await res.json();
}

let _localDeadUntil = 0;

async function callLocalBackend({ base64, mimeType, provider, visionOcr, cloudBackendUrl }) {
  const payloadStr = JSON.stringify({
    base64,
    mimeType,
    provider: provider || null,
    visionOcr: typeof visionOcr === 'boolean' ? visionOcr : null
  });
  const cloudBase = String(cloudBackendUrl || '').trim().replace(/\/+$/, '');
  const preferLocal = !cloudBase || Date.now() >= _localDeadUntil;

  // 1. Try local backend (http://127.0.0.1:8765) when available
  if (preferLocal) {
    const ctrl = new AbortController();
    // If cloud fallback is configured, don't hang long on dead localhost
    const timeoutMs = cloudBase ? 3500 : 30000;
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch('http://127.0.0.1:8765/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payloadStr,
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        data._backendSource = 'local';
        return data;
      }
      if (!cloudBase) throw new Error(`Local backend error (${res.status})`);
    } catch (localErr) {
      clearTimeout(timer);
      if (!cloudBase) {
        throw new Error(
          localErr?.name === 'AbortError'
            ? 'Local Backend ตอบช้าเกินไป'
            : 'ยังไม่ได้เปิด Local Backend (เปิดระบบแปล.bat) หรือยังไม่ได้ใส่ Cloud Backend URL'
        );
      }
      // Remember local is down for 20s so batch pages go straight to Cloud without delay
      _localDeadUntil = Date.now() + 20000;
    }
  }

  // 2. Fallback to 24/7 Cloud Backend (Hugging Face Spaces / Docker)
  if (cloudBase) {
    const res = await fetch(`${cloudBase}/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payloadStr
    });
    if (!res.ok) {
      throw new Error(`Cloud Backend Error (${res.status}) — เช็กว่า Space ตื่นอยู่`);
    }
    const data = await res.json();
    data._backendSource = 'cloud';
    return data;
  }

  throw new Error('ไม่มี Backend ที่พร้อมใช้งาน');
}

function parseJsonTranslationsFromText(rawText) {
  const cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  if (!cleaned) return null;
  const candidates = [];
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidates.push(fence[1].trim());
  candidates.push(cleaned);
  const brace = cleaned.match(/\{[\s\S]*\}/);
  if (brace) candidates.push(brace[0]);

  for (const c of candidates) {
    try {
      const obj = JSON.parse(c);
      if (obj && Array.isArray(obj.translations)) {
        for (const t of obj.translations) {
          if (t && typeof t.thai === 'string' && hasForeignLeak(t.thai)) {
            t.thai = t.thai.replace(FOREIGN_SCRIPT_GLOBAL_RE, '').replace(/\s+/g, ' ').trim();
          }
        }
        return obj;
      }
    } catch (_) {}
  }
  return null;
}

async function translateBlocksOpenAICompat({
  endpoint,
  apiKey,
  model,
  blocks,
  extraContext,
  tone,
  glossary,
  mode,
  providerLabel,
  extraHeaders
}) {
  if (!blocks || !blocks.length) return { translations: [] };
  if (!apiKey) throw new Error(`ยังไม่ได้ใส่ ${providerLabel} API Key`);

  const toneGuide = TONE_INSTRUCTIONS[tone] || (tone && tone !== 'natural' ? tone : TONE_INSTRUCTIONS.natural);
  const isSub = mode === 'subtitle';

  const systemPrompt = isSub
    ? [
        'You are an expert Thai subtitle translator for YouTube/Patreon reaction and commentary videos.',
        `TRANSLATION STYLE: ${toneGuide}`,
        'STRICT RULES:',
        '- Translate EVERY line into natural, concise, fluent spoken Thai.',
        '- Output 100% THAI SCRIPT ONLY (plus basic punctuation/numbers). NEVER output Chinese, Japanese, Korean, Arabic, or Russian characters.',
        '- Fix minor speech-to-text typos using context.',
        '- Reply ONLY with valid JSON: {"translations": [{"id": 1, "thai": "..."}]}'
      ].join('\n')
    : [
        'You are an expert manga/manhwa/manhua translator specializing in natural, idiomatic Thai.',
        'The OCR blocks below are ordered top-to-bottom on the same comic page. Read ALL blocks together first for consistent pronouns and dialogue continuity.',
        `TRANSLATION TONE/STYLE: ${toneGuide}`,
        'STRICT RULES:',
        '- Output 100% THAI SCRIPT ONLY (NEVER output Chinese, Japanese, Korean, Arabic, or Russian characters).',
        '- NEVER flip subject and object.',
        '- Rejoin any hyphenated English words split across lines.',
        '- TRANSLATE EVERY SINGLE BLOCK — NEVER return "" (even short shouts, gasps, or SFX like ARGH, GASP, CRASH, HMPH must be translated into Thai).',
        '- Keep each Thai line concise to fit cleanly inside its speech bubble.',
        '- Reply ONLY with valid JSON (no markdown, no explanation): {"translations": [{"id": 0, "thai": "..."}]}'
      ].join('\n');

  let userPrompt = `${isSub ? 'Video Title' : 'Context/Title'}: ${extraContext || (isSub ? 'Video' : 'Manga')}\n`;
  if (glossary) userPrompt += `STRICT GLOSSARY: ${glossary}\n`;
  userPrompt += `\nBlocks:\n${JSON.stringify(blocks.map((b) => ({ id: b.id, original: b.original ?? b.text ?? '' })))}`;

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
    ...(extraHeaders || {})
  };

  const body = {
    model,
    temperature: 0.2,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ]
  };
  if (providerLabel === 'Groq') {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    let errMsg = `${providerLabel} API Error (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) errMsg = errJson.error.message;
    } catch (_) {}
    const error = new Error(errMsg);
    error.status = res.status;
    throw error;
  }

  const json = await res.json();
  const content = json?.choices?.[0]?.message?.content || '';
  const parsed = parseJsonTranslationsFromText(content);
  if (!parsed) {
    throw new Error(`${providerLabel} ไม่ได้ส่ง JSON กลับมา`);
  }
  return parsed;
}

async function translateBlocksWithGroq(payload) {
  return await translateBlocksOpenAICompat({
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    apiKey: payload.groqApiKey || payload.apiKey,
    model: payload.groqModel || payload.model || 'llama-3.3-70b-versatile',
    blocks: payload.blocks,
    extraContext: payload.extraContext,
    tone: payload.tone,
    glossary: payload.glossary,
    mode: payload.mode,
    providerLabel: 'Groq'
  });
}

async function listGroqModels(apiKey) {
  if (!apiKey) throw new Error('กรุณาใส่ Groq API Key ก่อน');
  const res = await fetch('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${apiKey}` }
  });
  if (!res.ok) throw new Error(`ดึงรายชื่อรุ่น Groq ไม่สำเร็จ (HTTP ${res.status})`);
  const json = await res.json();
  return (json.data || [])
    .map((m) => m.id)
    .filter((id) => id && !/whisper|tts|guard|safeguard|prompt-guard|playai/i.test(id))
    .sort();
}

async function translateBlocksWithOpenRouter(payload) {
  return await translateBlocksOpenAICompat({
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    apiKey: payload.openrouterApiKey || payload.apiKey,
    model: payload.openrouterModel || payload.model || 'openrouter/free',
    blocks: payload.blocks,
    extraContext: payload.extraContext,
    tone: payload.tone,
    glossary: payload.glossary,
    mode: payload.mode,
    providerLabel: 'OpenRouter',
    extraHeaders: {
      'HTTP-Referer': 'https://github.com/manga-translator-ext',
      'X-Title': 'Manga Thai Translator'
    }
  });
}

async function listOpenRouterModels(apiKey) {
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const res = await fetch('https://openrouter.ai/api/v1/models', { headers });
  if (!res.ok) throw new Error(`ดึงรายชื่อรุ่น OpenRouter ไม่สำเร็จ (HTTP ${res.status})`);
  const json = await res.json();
  const freeModels = (json.data || [])
    .filter((m) => m.id && (m.id.endsWith(':free') || m.id === 'openrouter/free'))
    .map((m) => m.id)
    .sort();
  if (!freeModels.includes('openrouter/free')) freeModels.unshift('openrouter/free');
  return freeModels;
}

async function translateBlocksWithGemini({ apiKey, model, blocks, extraContext, tone, glossary, contextBase64, contextMimeType }) {
  if (!blocks || !blocks.length) return { translations: [] };

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const toneGuide = TONE_INSTRUCTIONS[tone] || (tone && tone !== 'natural' ? tone : TONE_INSTRUCTIONS.natural);

  const systemPrompt = [
    'You are an expert manga/manhwa/manhua translator specializing in natural, idiomatic Thai.',
    'You will receive a comic page image (for visual context: character gender, facial expressions, who is speaking to whom) AND a JSON array of dialogue/narration text blocks detected by OCR.',
    `TRANSLATION TONE/STYLE: ${toneGuide}`,
    'Translate each block accurately into natural Thai matching the tone of the comic.',
    'CRITICAL RULES:',
    '- Output 100% THAI SCRIPT ONLY (NEVER output Chinese, Arabic, Japanese, Korean, or Russian characters).',
    '- Blocks are ordered top-to-bottom on the same page. Read ALL blocks together first so speaker/listener pronouns and dialogue flow stay consistent across bubbles.',
    '- Use the attached image to choose accurate Thai pronouns based on speaker/listener gender and relationship (e.g., ผม/ฉัน, นาย/เธอ/คุณ).',
    '- NEVER flip subject and object (e.g. "I almost killed you" = ฉันเกือบฆ่านาย/เธอ).',
    '- TRANSLATE EVERY SINGLE BLOCK — NEVER return "" (even short shouts, gasps, or sound words like ARGH, GASP, CRASH, HMPH must be translated into Thai so no speech bubble is ever left blank).',
    '- Fix minor OCR typos automatically using context.',
    '- Keep each Thai translation concise so it fits cleanly inside the speech bubble.',
    '- Return JSON {"translations": [{"id": <int>, "thai": "<string>"}]} for every input id.'
  ].join('\n');

  let userPrompt = `Context/Title: ${extraContext || 'Manga'}\n`;
  if (glossary) {
    userPrompt += `STRICT GLOSSARY (always use these exact Thai names/terms): ${glossary}\n`;
  }
  userPrompt += `\nBlocks to translate:\n${JSON.stringify(blocks.map((b) => ({ id: b.id, original: b.original })))}`;

  const parts = [{ text: systemPrompt + '\n\n' + userPrompt }];
  if (contextBase64) {
    parts.push({
      inline_data: {
        mime_type: contextMimeType || 'image/jpeg',
        data: contextBase64
      }
    });
  }

  const generationConfig = {
    temperature: 0.2,
    responseMimeType: 'application/json',
    responseSchema: {
      type: 'OBJECT',
      properties: {
        translations: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              id: { type: 'INTEGER' },
              thai: { type: 'STRING' }
            },
            required: ['id', 'thai']
          }
        }
      },
      required: ['translations']
    }
  };
  if (/^gemini-2\.5-flash/i.test(model)) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig
  };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    let errMsg = `Gemini API Error (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) errMsg = errJson.error.message;
    } catch (_) {}
    const error = new Error(errMsg);
    error.status = res.status;
    throw error;
  }

  const json = await res.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) return { translations: [] };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_) {
    parsed = JSON.parse(text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());
  }
  if (Array.isArray(parsed?.translations)) {
    for (const t of parsed.translations) {
      if (t && typeof t.thai === 'string' && hasForeignLeak(t.thai)) {
        t.thai = t.thai.replace(FOREIGN_SCRIPT_GLOBAL_RE, '').replace(/\s+/g, ' ').trim();
      }
    }
  }
  return parsed;
}

async function listGeminiModels(apiKey) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`;
  const res = await fetch(endpoint);
  if (!res.ok) {
    throw new Error(`ดึงรายชื่อรุ่นไม่สำเร็จ (HTTP ${res.status})`);
  }
  const json = await res.json();
  const models = (json.models || [])
    .filter((m) => {
      const id = (m.name || '').replace(/^models\//, '');
      const methods = m.supportedGenerationMethods || [];
      return (
        methods.includes('generateContent') &&
        id.startsWith('gemini-') &&
        !id.includes('embedding') &&
        !id.includes('tts') &&
        !id.includes('audio') &&
        !id.includes('robotics')
      );
    })
    .map((m) => ({
      id: m.name.replace(/^models\//, ''),
      displayName: m.displayName || m.name.replace(/^models\//, '')
    }))
    .sort((a, b) => b.id.localeCompare(a.id));

  return models;
}

async function fetchImageAsBase64(url) {
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'include'
  });

  if (!response.ok) {
    throw new Error(`โหลดภาพไม่สำเร็จ (HTTP ${response.status})`);
  }

  const blob = await response.blob();
  const mimeType = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';

  const arrayBuffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  const base64 = btoa(binary);

  return { base64, mimeType };
}

async function translateWithGemini({ apiKey, model, base64, mimeType, extraContext, glossary }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const systemPrompt = [
    'You are an expert manga/manhwa/manhua translator specializing in natural, idiomatic Thai.',
    'Analyze the given comic page image and detect EVERY readable English (or foreign) dialogue bubble, thought bubble, narration box, or caption.',
    'MUST DETECT ALL OF THESE (do NOT skip):',
    '- Text in ANY font color (black, blue, red, purple, gold, mixed black+blue emphasis words, or dark text with white outline).',
    '- Bubbles of ANY background (pure white, off-white, gray, lavender, semi-transparent, gradient bubbles, spiky/radiating/glowing thought bubbles, and dark/black bubbles).',
    '- Italic, bold, or stylized comic fonts inside speech or thought bubbles.',
    'STRICTLY SKIP:',
    '- Bubbles containing ONLY punctuation or symbols (such as "...", "?", "?!", "...?", "…").',
    '- Tiny decorative watermarks, title logos, or unreadable background noise.',
    'CRITICAL FOR box_2d:',
    '- box_2d is [ymin, xmin, ymax, xmax] normalized to 0..1000 integer coordinates (0 = top/left edge, 1000 = bottom/right edge of THIS image).',
    '- The box MUST tightly and accurately enclose EVERY SINGLE LETTER and EVERY LINE of that speech bubble/text block — NEVER shift the box above or left of the actual letters!',
    '- Group all lines belonging to the same speech bubble into ONE single box_2d. Keep two separate bubbles (even if connected/touching) as two separate entries.',
    'For each text region, return:',
    '- original: the full detected source text.',
    '- box_2d: [ymin, xmin, ymax, xmax]',
    '- thai: ACCURATE, natural 100% Thai translation matching the tone of manga/manhwa. NEVER flip subject and object (e.g. "I almost killed you" MUST mean ฉันเกือบฆ่านาย/เธอ, NOT เกือบฆ่าฉัน). Do NOT omit key words. Keep it concise so it fits cleanly inside the speech bubble.',
    '- is_dark_bg: boolean, true ONLY if the bubble interior directly behind the letters is dark/black (white text needed), false if on a white/light/gray/gradient speech bubble.',
    'If there is no text to translate in the image, return {"regions": []}.'
  ].join('\n');

  let userPrompt = extraContext
    ? `Translate all dialogue and narration in this comic panel into Thai. Context/Title: ${extraContext}`
    : 'Translate all dialogue and narration in this comic panel into Thai.';

  if (glossary) {
    userPrompt += `\n\nSTRICT GLOSSARY (always use these exact Thai names/terms): ${glossary}`;
  }

  const body = {
    contents: [
      {
        role: 'user',
        parts: [
          { text: systemPrompt + '\n\n' + userPrompt },
          {
            inline_data: {
              mime_type: mimeType,
              data: base64
            }
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          regions: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                box_2d: {
                  type: 'ARRAY',
                  items: { type: 'INTEGER' }
                },
                original: { type: 'STRING' },
                thai: { type: 'STRING' },
                is_dark_bg: { type: 'BOOLEAN' }
              },
              required: ['box_2d', 'thai', 'is_dark_bg']
            }
          }
        },
        required: ['regions']
      }
    }
  };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    let errMsg = `Gemini API Error (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) {
        errMsg = errJson.error.message;
      }
    } catch (_) {}
    const error = new Error(errMsg);
    error.status = res.status;
    throw error;
  }

  const json = await res.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    return { regions: [] };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    // Fallback if model wrapped JSON in markdown fences
    const cleaned = text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    parsed = JSON.parse(cleaned);
  }
  const filteredRegions = (parsed?.regions || []).map((r) => {
    const orig = String(r.original || '').trim();
    const thai = String(r.thai || '').replace(FOREIGN_SCRIPT_GLOBAL_RE, '').replace(/\s+/g, ' ').trim();
    let b = Array.isArray(r.box_2d) && r.box_2d.length === 4 ? r.box_2d.map(Number) : null;
    if (b) {
      const ymin = Math.max(0, Math.min(999, Math.min(b[0], b[2])));
      const xmin = Math.max(0, Math.min(999, Math.min(b[1], b[3])));
      const ymax = Math.max(ymin + 5, Math.min(1000, Math.max(b[0], b[2])));
      const xmax = Math.max(xmin + 5, Math.min(1000, Math.max(b[1], b[3])));
      b = [ymin, xmin, ymax, xmax];
    }
    return { ...r, original: orig, box_2d: b, thai };
  }).filter((r) => {
    if (!r.box_2d || !r.thai || !/[\u0E00-\u0E7F]/.test(r.thai)) return false;
    if (r.original && !/[A-Za-z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(r.original)) return false;
    return true;
  });
  return { regions: filteredRegions };
}

const FOREIGN_SCRIPT_RE = /[^\u0E00-\u0E7F\u0000-\u007F\u2000-\u206F]/;
const FOREIGN_SCRIPT_GLOBAL_RE = /[^\u0E00-\u0E7F\u0000-\u007F\u2000-\u206F]+/g;

async function translateSubtitleFast({ lines }) {
  if (!lines || !lines.length) return { translations: [] };

  // Primary ultra-fast path: clients5 batch POST (translates up to 25 lines in ~0.3-1.0s)
  try {
    const body = lines.map((l) => `q=${encodeURIComponent(l.text || '')}`).join('&');
    const res = await fetch(
      'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=th',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body
      }
    );
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json)) {
        // When single q= is sent, clients5 may return ["translated", "en"] instead of [["translated", "en"]]
        let items = json;
        if (lines.length === 1 && typeof json[0] === 'string') {
          items = [json[0]];
        }
        const translations = lines.map((l, idx) => {
          const entry = items[idx];
          const thai = Array.isArray(entry) ? String(entry[0] || '') : String(entry || '');
          return { id: l.id, thai: thai.trim() };
        });
        if (translations.some((t) => t.thai)) {
          return { translations };
        }
      }
    }
  } catch (_) {}

  // Fallback: translate.googleapis.com gtx joined by unique delimiter
  const SEP = '\n|||MTT|||\n';
  const joined = lines.map((l) => l.text || '').join(SEP);
  const gtxRes = await fetch(
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=th&dt=t&q=${encodeURIComponent(joined)}`
  );
  if (!gtxRes.ok) {
    throw new Error(`Fast Translate Error (${gtxRes.status})`);
  }
  const gtxJson = await gtxRes.json();
  const fullTh = Array.isArray(gtxJson?.[0])
    ? gtxJson[0].map((seg) => seg?.[0] || '').join('')
    : '';
  const parts = fullTh.split(/\s*\|\|\|MTT\|\|\|\s*/);
  return {
    translations: lines.map((l, idx) => ({
      id: l.id,
      thai: (parts[idx] || '').trim()
    }))
  };
}

function hasForeignLeak(str) {
  return FOREIGN_SCRIPT_RE.test(String(str || ''));
}

async function translateSubtitleLines(payload) {
  const {
    provider,
    apiKey,
    model,
    groqApiKey,
    groqModel,
    openrouterApiKey,
    openrouterModel,
    ollamaUrl,
    ollamaModel,
    opencodeUrl,
    opencodePassword,
    opencodeModel,
    lines,
    extraContext,
    tone,
    glossary
  } = payload || {};

  if (!lines || !lines.length) return { translations: [] };

  const runOnce = async (targetLines, strictRetry = false) => {
    const strictHint = strictRetry
      ? 'STRICT: Output 100% THAI SCRIPT ONLY. NEVER output Chinese (中文), Japanese, or Korean characters.'
      : 'Output 100% Thai script only (no Chinese/Japanese/Korean characters).';
    const ctx = `Video Subtitle / Reaction (${extraContext || 'Video'}) — ${strictHint}`;

    if (provider === 'opencode') {
      return await translateBlocksWithOpenCode({
        opencodeUrl,
        opencodePassword,
        opencodeModel,
        blocks: targetLines.map((l) => ({ id: l.id, original: l.text })),
        extraContext: extraContext || 'Video',
        tone,
        glossary,
        mode: 'subtitle'
      });
    }

    if (provider === 'groq') {
      return await translateBlocksWithGroq({
        groqApiKey,
        groqModel,
        blocks: targetLines.map((l) => ({ id: l.id, original: l.text })),
        extraContext: extraContext || 'Video',
        tone,
        glossary,
        mode: 'subtitle'
      });
    }

    if (provider === 'openrouter') {
      return await translateBlocksWithOpenRouter({
        openrouterApiKey,
        openrouterModel,
        blocks: targetLines.map((l) => ({ id: l.id, original: l.text })),
        extraContext: extraContext || 'Video',
        tone,
        glossary,
        mode: 'subtitle'
      });
    }

    if (provider === 'ollama') {
      return await translateBlocksWithOllama({
        ollamaUrl: ollamaUrl || 'http://127.0.0.1:11434',
        ollamaModel: ollamaModel || 'qwen3.5:4b',
        blocks: targetLines.map((l) => ({ id: l.id, original: l.text })),
        extraContext: ctx,
        tone,
        glossary
      });
    }

    // Default: Gemini API
    if (!apiKey) throw new Error('ยังไม่ได้ใส่ Gemini API Key');
    const targetModel = model || 'gemini-2.5-flash';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const toneGuide = TONE_INSTRUCTIONS[tone] || (tone && tone !== 'natural' ? tone : TONE_INSTRUCTIONS.natural);

    const systemPrompt = [
      'You are an expert Thai subtitle translator for YouTube/Patreon reaction and commentary videos.',
      `TRANSLATION STYLE: ${toneGuide}`,
      'RULES:',
      '- Translate each spoken English subtitle line into natural, concise, easy-to-read spoken Thai.',
      '- Output 100% THAI SCRIPT ONLY. NEVER output Chinese (中文), Japanese, or Korean characters.',
      '- Keep consecutive lines flowing naturally as continuous speech.',
      '- Fix minor auto-caption speech-to-text errors using context.',
      '- Return JSON {"translations": [{"id": <int>, "thai": "<string>"}]} for every input id.'
    ].join('\n');

    let userPrompt = `Video Title: ${extraContext || 'Video'}\n`;
    if (glossary) {
      userPrompt += `GLOSSARY: ${glossary}\n`;
    }
    userPrompt += `\nSubtitle lines:\n${JSON.stringify(targetLines.map((l) => ({ id: l.id, text: l.text })))}`;

    const generationConfig = {
      temperature: strictRetry ? 0.1 : 0.2,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          translations: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                id: { type: 'INTEGER' },
                thai: { type: 'STRING' }
              },
              required: ['id', 'thai']
            }
          }
        },
        required: ['translations']
      }
    };
    if (/^gemini-2\.5-flash/i.test(targetModel)) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: systemPrompt + '\n\n' + userPrompt }] }],
        generationConfig
      })
    });

    if (!res.ok) {
      let errMsg = `Gemini API Error (${res.status})`;
      try {
        const errJson = await res.json();
        if (errJson?.error?.message) errMsg = errJson.error.message;
      } catch (_) {}
      const error = new Error(errMsg);
      error.status = res.status;
      throw error;
    }

    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return { translations: [] };
    try {
      return JSON.parse(text);
    } catch (_) {
      return JSON.parse(text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());
    }
  };

  const result = await runOnce(lines, false);
  const translations = Array.isArray(result?.translations) ? result.translations : [];

  // Auto-retry any line that leaked Chinese/Japanese/Korean/Cyrillic characters
  const leakedIds = new Set(
    translations.filter((t) => hasForeignLeak(t.thai)).map((t) => t.id)
  );
  if (leakedIds.size > 0) {
    const retryLines = lines.filter((l) => leakedIds.has(l.id));
    try {
      const retryRes = await runOnce(retryLines, true);
      const retryMap = new Map(
        (retryRes?.translations || []).map((t) => [t.id, t.thai])
      );
      for (const item of translations) {
        if (leakedIds.has(item.id)) {
          const fixed = retryMap.get(item.id);
          if (fixed && !hasForeignLeak(fixed)) {
            item.thai = fixed;
          } else if (fixed) {
            item.thai = fixed.replace(FOREIGN_SCRIPT_GLOBAL_RE, '').replace(/\s+/g, ' ').trim();
          }
        }
      }
    } catch (_) {
      for (const item of translations) {
        if (leakedIds.has(item.id)) {
          item.thai = String(item.thai || '').replace(FOREIGN_SCRIPT_GLOBAL_RE, '').replace(/\s+/g, ' ').trim();
        }
      }
    }
  }

  return { translations };
}
