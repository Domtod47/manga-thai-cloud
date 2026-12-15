(() => {
  // If already injected, just toggle visibility
  const existing = document.getElementById('mtt-floating-root');
  if (existing) {
    existing.style.display = existing.style.display === 'none' ? 'flex' : 'none';
    return;
  }

  const thaiSegmenter =
    typeof Intl !== 'undefined' && Intl.Segmenter
      ? new Intl.Segmenter('th', { granularity: 'word' })
      : null;

  let isRunning = false;
  let shouldStop = false;
  let showOriginal = false;
  const pageCache = new Map(); // imgElement -> { origSrc, origSrcset, imgObj, regions }

  // Inject styles
  const style = document.createElement('style');
  style.textContent = `
    #mtt-floating-root {
      position: fixed;
      right: 18px;
      bottom: 18px;
      z-index: 2147483647;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 8px;
      font-family: 'Segoe UI', 'Sarabun', 'Noto Sans Thai', Tahoma, sans-serif;
      font-size: 13px;
      color: #f1f3f9;
    }
    #mtt-bar {
      display: flex;
      align-items: center;
      gap: 6px;
      background: rgba(20, 22, 30, 0.94);
      backdrop-filter: blur(8px);
      border: 1px solid rgba(255,255,255,0.14);
      border-radius: 10px;
      padding: 6px 8px;
      box-shadow: 0 8px 28px rgba(0,0,0,0.45);
    }
    .mtt-btn {
      border: none;
      border-radius: 7px;
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      color: #f1f3f9;
      background: #2a2d3d;
      transition: opacity 0.15s, background 0.15s;
      white-space: nowrap;
    }
    .mtt-btn:hover { background: #363a4f; }
    .mtt-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .mtt-btn-red { background: #e11d48; color: #fff; }
    .mtt-btn-red:hover { background: #be123c; }
    .mtt-btn-purple { background: #7c5cff; color: #fff; }
    .mtt-btn-purple:hover { background: #6d4aff; }
    #mtt-status {
      background: rgba(20, 22, 30, 0.92);
      border: 1px solid rgba(255,255,255,0.12);
      border-radius: 8px;
      padding: 5px 10px;
      font-size: 11px;
      color: #cbd5e1;
      display: none;
    }
    #mtt-settings {
      background: rgba(20, 22, 30, 0.96);
      border: 1px solid rgba(255,255,255,0.16);
      border-radius: 10px;
      padding: 12px;
      width: 300px;
      box-shadow: 0 10px 32px rgba(0,0,0,0.55);
      display: none;
      flex-direction: column;
      gap: 8px;
    }
    #mtt-settings label {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 11px;
      color: #9aa2bc;
    }
    #mtt-settings input[type="password"],
    #mtt-settings input[type="number"],
    #mtt-settings select,
    #mtt-settings textarea {
      background: #0f1016;
      border: 1px solid #2e3247;
      color: #f1f3f9;
      border-radius: 6px;
      padding: 5px 8px;
      font-size: 12px;
      width: 100%;
      font-family: inherit;
    }
    .mtt-row { display: flex; gap: 6px; align-items: center; }
    .mtt-btn-green { background: #10b981; color: #fff; }
    .mtt-btn-green:hover { background: #059669; }
    #mtt-sub-overlay {
      position: fixed;
      left: 50%;
      bottom: 84px;
      transform: translateX(-50%);
      z-index: 2147483646;
      max-width: 82vw;
      pointer-events: auto;
      user-select: none;
      cursor: grab;
      display: none;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      text-align: center;
      font-family: 'Sarabun', 'Noto Sans Thai', 'Segoe UI', Tahoma, sans-serif;
    }
    #mtt-sub-overlay.dragging {
      cursor: grabbing;
    }
    #mtt-sub-controls {
      display: flex;
      gap: 4px;
      align-items: center;
      opacity: 0;
      transition: opacity 0.15s;
      background: rgba(15, 18, 26, 0.85);
      border: 1px solid rgba(255,255,255,0.18);
      border-radius: 6px;
      padding: 2px 6px;
      margin-bottom: 2px;
    }
    #mtt-sub-overlay:hover #mtt-sub-controls {
      opacity: 1;
    }
    #mtt-sub-controls button {
      border: none;
      background: #2a2d3d;
      color: #fff;
      font-size: 11px;
      font-weight: 700;
      border-radius: 4px;
      padding: 2px 7px;
      cursor: pointer;
    }
    #mtt-sub-controls button:hover { background: #7c5cff; }
    #mtt-sub-controls span {
      font-size: 11px;
      color: #cbd5e1;
      min-width: 34px;
    }
    #mtt-sub-badge {
      position: fixed;
      top: 12px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 2147483646;
      background: rgba(15, 18, 26, 0.78);
      border: 1px solid rgba(255,255,255,0.16);
      color: #e2e8f0;
      font-family: 'Sarabun', 'Noto Sans Thai', 'Segoe UI', Tahoma, sans-serif;
      font-size: 12px;
      font-weight: 600;
      padding: 4px 12px;
      border-radius: 999px;
      pointer-events: none;
      display: none;
      transition: opacity 0.4s ease;
      box-shadow: 0 4px 14px rgba(0,0,0,0.4);
      white-space: nowrap;
    }
    html.mtt-hide-native-subs video::cue {
      opacity: 0 !important;
      color: transparent !important;
      background: transparent !important;
      text-shadow: none !important;
    }
    html.mtt-hide-native-subs .vjs-text-track-display,
    html.mtt-hide-native-subs .ytp-caption-window-container {
      opacity: 0 !important;
      pointer-events: none !important;
    }
    #mtt-sub-overlay .mtt-sub-th {
      background: rgba(10, 12, 18, 0.84);
      color: #ffffff;
      padding: 6px 14px;
      border-radius: 8px;
      font-weight: 700;
      line-height: 1.38;
      text-shadow: 0 2px 6px rgba(0,0,0,0.95);
      box-shadow: 0 4px 16px rgba(0,0,0,0.45);
      white-space: pre-wrap;
    }
    #mtt-sub-overlay .mtt-sub-en {
      background: rgba(10, 12, 18, 0.72);
      color: #cbd5e1;
      padding: 3px 10px;
      border-radius: 6px;
      font-weight: 500;
      line-height: 1.3;
      white-space: pre-wrap;
    }
  `;
  document.head.appendChild(style);

  // Build floating UI
  const root = document.createElement('div');
  root.id = 'mtt-floating-root';
  root.innerHTML = `
    <div id="mtt-settings">
      <label>
        <span>ตัวแปลภาษา (Provider)</span>
        <select id="mtt-provider">
          <option value="groq">Groq API (ฟรี 24 ชม. / เร็วมาก ⚡)</option>
          <option value="openrouter">OpenRouter (ฟรี 24 ชม. / หลายรุ่น)</option>
          <option value="gemini">Gemini API (Free Tier 24 ชม.)</option>
          <option value="opencode">OpenCode (Local บนคอม)</option>
          <option value="ollama">Ollama (Local GPU บนคอม)</option>
        </select>
      </label>
      <label id="mtt-cloud-url-wrap">
        <span>Cloud OCR Backend URL (24 ชม. — สำรองตอนปิดคอม)</span>
        <div class="mtt-row">
          <input id="mtt-cloud-url" type="text" placeholder="https://ชื่อของคุณ.hf.space (เว้นว่างได้ถ้าใช้บนคอม)" style="flex:1;min-width:0;background:#0f1016;border:1px solid #2e3247;color:#f1f3f9;border-radius:6px;padding:5px 8px;font-size:12px;" />
          <button id="mtt-test-cloud" class="mtt-btn" title="ทดสอบการเชื่อมต่อ Cloud Backend">ทดสอบ</button>
        </div>
      </label>
      <label id="mtt-groq-wrap" style="display:none;">
        <span>Groq API Key (ฟรี 100%)</span>
        <input id="mtt-groq-key" type="password" placeholder="gsk_..." />
        <span style="margin-top:4px;">Groq Model (กด 🔄 เพื่อดึงรายชื่อรุ่น)</span>
        <div class="mtt-row">
          <select id="mtt-groq-model" style="flex:1;min-width:0;">
            <option value="llama-3.3-70b-versatile">llama-3.3-70b-versatile (แนะนำ / แปลไทยดี)</option>
            <option value="meta-llama/llama-4-scout-17b-16e-instruct">llama-4-scout-17b (เร็วมาก)</option>
            <option value="qwen/qwen3-32b">qwen3-32b (เก่งภาษาเอเชีย)</option>
            <option value="llama-3.1-8b-instant">llama-3.1-8b-instant (ประหยัดโควต้า)</option>
          </select>
          <button id="mtt-refresh-groq" class="mtt-btn" title="ดึงรายชื่อรุ่นจาก Groq">🔄</button>
        </div>
      </label>
      <label id="mtt-or-wrap" style="display:none;">
        <span>OpenRouter API Key (ฟรี 100%)</span>
        <input id="mtt-or-key" type="password" placeholder="sk-or-v1-..." />
        <span style="margin-top:4px;">OpenRouter Free Model (กด 🔄 เพื่อดึงรุ่นฟรีทั้งหมด)</span>
        <div class="mtt-row">
          <select id="mtt-or-model" style="flex:1;min-width:0;">
            <option value="openrouter/free">openrouter/free (สุ่มรุ่นฟรีที่ดีที่สุดอัตโนมัติ)</option>
            <option value="deepseek/deepseek-chat-v3-0324:free">deepseek-chat-v3:free</option>
            <option value="google/gemma-3-27b-it:free">gemma-3-27b-it:free</option>
            <option value="meta-llama/llama-3.3-70b-instruct:free">llama-3.3-70b-instruct:free</option>
          </select>
          <button id="mtt-refresh-or" class="mtt-btn" title="ดึงรายชื่อรุ่นฟรีจาก OpenRouter">🔄</button>
        </div>
      </label>
      <label id="mtt-ollama-wrap" style="display:none;">
        <span>Ollama Model (กด 🔄 เพื่อดึงรุ่นที่ลงไว้)</span>
        <div class="mtt-row">
          <select id="mtt-ollama-model" style="flex:1;min-width:0;">
            <option value="qwen3.5:4b">qwen3.5:4b (เร็วสุด / 3.3GB)</option>
            <option value="scb10x/llama3.1-typhoon2-8b-instruct:latest">typhoon2-8b (สำนวนไทย / 4.9GB)</option>
            <option value="hf.co/mlabonne/gemma-3-12b-it-abliterated-GGUF:Q4_K_M">gemma-3-12b-abliterated (7.3GB)</option>
          </select>
          <button id="mtt-refresh-ollama" class="mtt-btn" title="ดึงรายชื่อรุ่นจาก Ollama">🔄</button>
        </div>
      </label>
      <label id="mtt-opencode-wrap" style="display:none;">
        <span>OpenCode Server URL</span>
        <input id="mtt-opencode-url" type="text" value="http://127.0.0.1:4096" placeholder="http://127.0.0.1:4096" style="background:#0f1016;border:1px solid #2e3247;color:#f1f3f9;border-radius:6px;padding:5px 8px;font-size:12px;width:100%;" />
        <span style="margin-top:4px;">OpenCode Password (จากหน้าต่าง opencode serve)</span>
        <input id="mtt-opencode-pass" type="password" placeholder="วางรหัสผ่านจาก opencode serve" />
        <span style="margin-top:4px;">OpenCode Model (กด 🔄 เพื่อดึงรายชื่อรุ่น)</span>
        <div class="mtt-row">
          <select id="mtt-opencode-model" style="flex:1;min-width:0;">
            <option value="">(ใช้รุ่นเริ่มต้นของ OpenCode)</option>
          </select>
          <button id="mtt-refresh-oc-models" class="mtt-btn" title="ดึงรายชื่อรุ่นจาก OpenCode">🔄</button>
        </div>
      </label>
      <label id="mtt-apikey-wrap">
        <span>Gemini API Key (Free Tier)</span>
        <input id="mtt-api-key" type="password" placeholder="AIzaSy..." />
      </label>
      <label id="mtt-model-wrap">
        <span>Model</span>
        <div class="mtt-row">
          <select id="mtt-model" style="flex:1;min-width:0;">
            <option value="gemini-3.5-flash">gemini-3.5-flash</option>
            <option value="gemini-2.5-flash">gemini-2.5-flash</option>
            <option value="gemini-2.5-flash-lite">gemini-2.5-flash-lite</option>
          </select>
          <button id="mtt-refresh-models" class="mtt-btn" title="ดึงรายชื่อรุ่นทั้งหมด">🔄</button>
        </div>
      </label>
      <div class="mtt-row">
        <label style="flex:1;">
          <span>หน่วงเวลา (วิ/ภาพ)</span>
          <input id="mtt-delay" type="number" min="0" max="30" step="0.5" value="0" />
        </label>
        <label style="flex:1;">
          <span>ฟอนต์ (<span id="mtt-font-val">100%</span>)</span>
          <input id="mtt-font" type="range" min="70" max="250" value="100" />
        </label>
      </div>
      <label>
        <span>สไตล์การแปล (Tone)</span>
        <select id="mtt-tone">
          <option value="natural">ทั่วไป / เป็นธรรมชาติ (ฉัน/นาย)</option>
          <option value="rough">เถื่อนๆ / ดิบๆ (กู/มึง/สายบู๊)</option>
          <option value="royal">ราชวงศ์ / ขุนนางแฟนตาซี (ข้า/ท่าน/ฝ่าบาท)</option>
          <option value="wuxia">กำลังภายใน / ยุทธภพ (ข้า/เจ้า/ศิษย์พี่)</option>
          <option value="romcom">โรแมนติก / วัยรุ่นน่ารัก</option>
          <optgroup id="mtt-ollama-tones" label="เฉพาะ Ollama (แนวผู้ใหญ่)" style="display:none;">
            <option value="mature_sweet">หวานซึ้ง / อบอุ่น</option>
            <option value="mature_shy">ขี้อาย / อ่อนหวาน</option>
            <option value="mature_bold">ตรงไปตรงมา / เร่าร้อน</option>
            <option value="mature_raw">ดิบเถื่อน / ถึงอารมณ์</option>
          </optgroup>
          <option value="custom">กำหนดเอง (พิมพ์ด้านล่าง)</option>
        </select>
        <input id="mtt-custom-tone" type="text" placeholder="เช่น แปลกวนตีนๆ หรือ แนวสยองขวัญหลอนๆ" style="display:none;margin-top:4px;background:#0f1016;border:1px solid #2e3247;color:#f1f3f9;border-radius:6px;padding:5px 8px;font-size:12px;width:100%;" />
      </label>
      <label>
        <span>คำศัพท์/ชื่อตัวละคร (Glossary)</span>
        <textarea id="mtt-glossary" rows="2" placeholder="เช่น Leon=ลีออน, Chris=คริส, Claire=แคลร์"></textarea>
      </label>
      <div class="mtt-row" style="justify-content:space-between; margin-top:2px;">
        <a id="mtt-apikey-link" href="https://console.groq.com/keys" target="_blank" style="color:#a78bfa;font-size:11px;text-decoration:none;">ขอ API Key ฟรี ↗</a>
        <button id="mtt-save" class="mtt-btn mtt-btn-purple">บันทึก</button>
      </div>
    </div>

    <div id="mtt-status">พร้อมใช้งาน</div>

    <div id="mtt-bar">
      <button id="mtt-all-btn" class="mtt-btn mtt-btn-red">แปลทั้งตอน</button>
      <button id="mtt-cur-btn" class="mtt-btn">รีคำแปล</button>
      <button id="mtt-sub-btn" class="mtt-btn mtt-btn-purple" title="แปลซับวิดีโอ (Patreon/YouTube)">ซับไทย</button>
      <button id="mtt-sub-mode-btn" class="mtt-btn" style="display:none;" title="สลับโหมดแปลไว (เท่า YouTube) / โหมด AI">⚡ ไว</button>
      <button id="mtt-sub-dual-btn" class="mtt-btn" style="display:none;" title="สลับซับไทยล้วน / ซับ 2 ภาษา">2 ภาษา</button>
      <button id="mtt-stop-btn" class="mtt-btn mtt-btn-red" style="display:none;">หยุด</button>
      <button id="mtt-font-dec" class="mtt-btn" title="ลดขนาดฟอนต์">A-</button>
      <button id="mtt-font-inc" class="mtt-btn" title="ขยายขนาดฟอนต์">A+</button>
      <button id="mtt-toggle-btn" class="mtt-btn">ซ่อน/แสดง</button>
      <button id="mtt-gear-btn" class="mtt-btn" title="ตั้งค่า">⚙️</button>
      <button id="mtt-close-btn" class="mtt-btn" title="ปิดแถบ">×</button>
    </div>
  `;
  document.body.appendChild(root);

  const el = {
    settings: document.getElementById('mtt-settings'),
    status: document.getElementById('mtt-status'),
    provider: document.getElementById('mtt-provider'),
    cloudUrl: document.getElementById('mtt-cloud-url'),
    testCloud: document.getElementById('mtt-test-cloud'),
    groqWrap: document.getElementById('mtt-groq-wrap'),
    groqKey: document.getElementById('mtt-groq-key'),
    groqModel: document.getElementById('mtt-groq-model'),
    refreshGroq: document.getElementById('mtt-refresh-groq'),
    orWrap: document.getElementById('mtt-or-wrap'),
    orKey: document.getElementById('mtt-or-key'),
    orModel: document.getElementById('mtt-or-model'),
    refreshOr: document.getElementById('mtt-refresh-or'),
    apikeyLink: document.getElementById('mtt-apikey-link'),
    opencodeWrap: document.getElementById('mtt-opencode-wrap'),
    opencodeUrl: document.getElementById('mtt-opencode-url'),
    opencodePass: document.getElementById('mtt-opencode-pass'),
    opencodeModel: document.getElementById('mtt-opencode-model'),
    refreshOcModels: document.getElementById('mtt-refresh-oc-models'),
    ollamaWrap: document.getElementById('mtt-ollama-wrap'),
    ollamaModel: document.getElementById('mtt-ollama-model'),
    refreshOllama: document.getElementById('mtt-refresh-ollama'),
    apiKeyWrap: document.getElementById('mtt-apikey-wrap'),
    modelWrap: document.getElementById('mtt-model-wrap'),
    apiKey: document.getElementById('mtt-api-key'),
    model: document.getElementById('mtt-model'),
    refreshModels: document.getElementById('mtt-refresh-models'),
    delay: document.getElementById('mtt-delay'),
    font: document.getElementById('mtt-font'),
    fontVal: document.getElementById('mtt-font-val'),
    tone: document.getElementById('mtt-tone'),
    customTone: document.getElementById('mtt-custom-tone'),
    glossary: document.getElementById('mtt-glossary'),
    save: document.getElementById('mtt-save'),
    allBtn: document.getElementById('mtt-all-btn'),
    curBtn: document.getElementById('mtt-cur-btn'),
    subBtn: document.getElementById('mtt-sub-btn'),
    subModeBtn: document.getElementById('mtt-sub-mode-btn'),
    subDualBtn: document.getElementById('mtt-sub-dual-btn'),
    stopBtn: document.getElementById('mtt-stop-btn'),
    toggleBtn: document.getElementById('mtt-toggle-btn'),
    gearBtn: document.getElementById('mtt-gear-btn'),
    closeBtn: document.getElementById('mtt-close-btn')
  };

  function setStatus(text) {
    el.status.style.display = 'block';
    el.status.textContent = text;
  }

  function syncProviderUI() {
    const p = el.provider.value;
    el.groqWrap.style.display = p === 'groq' ? 'flex' : 'none';
    el.orWrap.style.display = p === 'openrouter' ? 'flex' : 'none';
    el.opencodeWrap.style.display = p === 'opencode' ? 'flex' : 'none';
    el.ollamaWrap.style.display = p === 'ollama' ? 'flex' : 'none';
    el.apiKeyWrap.style.display = p === 'gemini' ? 'flex' : 'none';
    el.modelWrap.style.display = p === 'gemini' ? 'flex' : 'none';
    const olTones = document.getElementById('mtt-ollama-tones');
    if (olTones) olTones.style.display = p === 'ollama' ? '' : 'none';
    if (el.apikeyLink) {
      if (p === 'groq') {
        el.apikeyLink.href = 'https://console.groq.com/keys';
        el.apikeyLink.textContent = 'ขอ Groq Key ฟรี ↗';
      } else if (p === 'openrouter') {
        el.apikeyLink.href = 'https://openrouter.ai/keys';
        el.apikeyLink.textContent = 'ขอ OpenRouter Key ฟรี ↗';
      } else {
        el.apikeyLink.href = 'https://aistudio.google.com/apikey';
        el.apikeyLink.textContent = 'ขอ Gemini Key ฟรี ↗';
      }
    }
  }

  el.provider.addEventListener('change', syncProviderUI);

  function syncToneUI() {
    el.customTone.style.display = el.tone.value === 'custom' ? 'block' : 'none';
  }
  el.tone.addEventListener('change', syncToneUI);

  function getActiveTone() {
    if (el.tone.value === 'custom') {
      return el.customTone.value.trim() || 'natural';
    }
    return el.tone.value || 'natural';
  }

  // Load saved settings
  chrome.storage.local.get(
    [
      'provider',
      'cloudBackendUrl',
      'groqApiKey',
      'groqModel',
      'openrouterApiKey',
      'openrouterModel',
      'opencodeUrl',
      'opencodePass',
      'opencodeModel',
      'ollamaModel',
      'apiKey',
      'model',
      'delaySec',
      'fontScale',
      'tone',
      'customTone',
      'glossary'
    ],
    (res) => {
      if (res.provider) el.provider.value = res.provider;
      else el.provider.value = 'gemini';
      if (res.cloudBackendUrl) el.cloudUrl.value = res.cloudBackendUrl;
      if (res.groqApiKey) el.groqKey.value = res.groqApiKey;
      if (res.groqModel) {
        if (!Array.from(el.groqModel.options).some((o) => o.value === res.groqModel)) {
          const opt = document.createElement('option');
          opt.value = res.groqModel;
          opt.textContent = res.groqModel;
          el.groqModel.appendChild(opt);
        }
        el.groqModel.value = res.groqModel;
      }
      if (res.openrouterApiKey) el.orKey.value = res.openrouterApiKey;
      if (res.openrouterModel) {
        if (!Array.from(el.orModel.options).some((o) => o.value === res.openrouterModel)) {
          const opt = document.createElement('option');
          opt.value = res.openrouterModel;
          opt.textContent = res.openrouterModel;
          el.orModel.appendChild(opt);
        }
        el.orModel.value = res.openrouterModel;
      }
      if (res.opencodeUrl) el.opencodeUrl.value = res.opencodeUrl;
      if (res.opencodePass) el.opencodePass.value = res.opencodePass;
      if (res.tone) el.tone.value = res.tone;
      if (res.customTone) el.customTone.value = res.customTone;
      syncToneUI();
      syncProviderUI();
      if (res.provider === 'opencode' && res.opencodeUrl) {
        fetchOpenCodeModels(res.opencodeUrl, res.opencodePass || '', res.opencodeModel || '');
      }
      if (res.provider === 'ollama') {
        fetchOllamaModels(res.ollamaModel || 'qwen3.5:4b');
      }

      if (res.apiKey) {
        el.apiKey.value = res.apiKey;
        fetchModels(res.apiKey, res.model);
      } else if (el.provider.value === 'gemini') {
        el.settings.style.display = 'flex';
      }
      if (res.delaySec) el.delay.value = res.delaySec;
      if (res.glossary) el.glossary.value = res.glossary;
      if (res.fontScale) {
        el.font.value = res.fontScale;
        el.fontVal.textContent = `${res.fontScale}%`;
      }
    }
  );

  el.gearBtn.addEventListener('click', () => {
    el.settings.style.display = el.settings.style.display === 'flex' ? 'none' : 'flex';
  });

  el.closeBtn.addEventListener('click', () => {
    root.style.display = 'none';
  });

  el.font.addEventListener('input', () => {
    el.fontVal.textContent = `${el.font.value}%`;
    rerenderAll();
  });

  document.getElementById('mtt-font-dec').addEventListener('click', () => {
    const v = Math.max(70, (parseInt(el.font.value, 10) || 100) - 15);
    el.font.value = v;
    el.fontVal.textContent = `${v}%`;
    chrome.storage.local.set({ fontScale: v });
    rerenderAll();
  });

  document.getElementById('mtt-font-inc').addEventListener('click', () => {
    const v = Math.min(250, (parseInt(el.font.value, 10) || 100) + 15);
    el.font.value = v;
    el.fontVal.textContent = `${v}%`;
    chrome.storage.local.set({ fontScale: v });
    rerenderAll();
  });

  el.refreshModels.addEventListener('click', () => {
    const k = el.apiKey.value.trim();
    if (!k) return setStatus('กรุณาใส่ API Key ก่อน');
    fetchModels(k, el.model.value);
  });

  el.refreshOcModels.addEventListener('click', () => {
    fetchOpenCodeModels(el.opencodeUrl.value.trim(), el.opencodePass.value.trim(), el.opencodeModel.value);
  });

  el.testCloud.addEventListener('click', async () => {
    const url = el.cloudUrl.value.trim();
    if (!url) return setStatus('กรุณาใส่ Cloud Backend URL ก่อน (เช่น https://xxx.hf.space)');
    el.testCloud.disabled = true;
    setStatus('กำลังทดสอบ Cloud Backend...');
    try {
      const res = await sendMsg({ type: 'CHECK_BACKEND_HEALTH', url });
      if (res.ok && res.data?.ok) {
        setStatus(`เชื่อมต่อ Cloud สำเร็จ! (${res.data.engine || 'Online'})`);
      } else {
        setStatus(`เชื่อมต่อ Cloud ไม่ได้: ${res.error || 'ตรวจสอบ URL'}`);
      }
    } finally {
      el.testCloud.disabled = false;
    }
  });

  el.refreshGroq.addEventListener('click', async () => {
    const key = el.groqKey.value.trim();
    if (!key) return setStatus('กรุณาใส่ Groq API Key ก่อน');
    el.refreshGroq.disabled = true;
    try {
      const res = await sendMsg({ type: 'LIST_GROQ_MODELS', apiKey: key });
      if (res.ok && res.models?.length) {
        const cur = el.groqModel.value;
        el.groqModel.innerHTML = '';
        for (const m of res.models) {
          const opt = document.createElement('option');
          opt.value = m;
          opt.textContent = m;
          el.groqModel.appendChild(opt);
        }
        if (res.models.includes(cur)) el.groqModel.value = cur;
        setStatus(`โหลดรุ่นจาก Groq สำเร็จ (${res.models.length} รุ่น)`);
      } else {
        setStatus(res.error || 'ดึงรายชื่อรุ่น Groq ไม่สำเร็จ');
      }
    } finally {
      el.refreshGroq.disabled = false;
    }
  });

  el.refreshOr.addEventListener('click', async () => {
    el.refreshOr.disabled = true;
    try {
      const res = await sendMsg({ type: 'LIST_OPENROUTER_MODELS', apiKey: el.orKey.value.trim() });
      if (res.ok && res.models?.length) {
        const cur = el.orModel.value;
        el.orModel.innerHTML = '';
        for (const m of res.models) {
          const opt = document.createElement('option');
          opt.value = m;
          opt.textContent = m;
          el.orModel.appendChild(opt);
        }
        if (res.models.includes(cur)) el.orModel.value = cur;
        setStatus(`โหลดรุ่นฟรีจาก OpenRouter สำเร็จ (${res.models.length} รุ่น)`);
      } else {
        setStatus(res.error || 'ดึงรายชื่อรุ่น OpenRouter ไม่สำเร็จ');
      }
    } finally {
      el.refreshOr.disabled = false;
    }
  });

  async function fetchOpenCodeModels(opencodeUrl, opencodePassword, preferred) {
    el.refreshOcModels.disabled = true;
    try {
      const res = await sendMsg({
        type: 'LIST_OPENCODE_MODELS',
        payload: { opencodeUrl, opencodePassword }
      });
      if (res.ok && res.models?.length) {
        const cur = preferred || el.opencodeModel.value;
        el.opencodeModel.innerHTML = '<option value="">(ใช้รุ่นเริ่มต้นของ OpenCode)</option>';
        for (const m of res.models) {
          const opt = document.createElement('option');
          opt.value = m;
          opt.textContent = m;
          el.opencodeModel.appendChild(opt);
        }
        if (cur && res.models.includes(cur)) el.opencodeModel.value = cur;
        setStatus(`โหลดรุ่นจาก OpenCode สำเร็จ (${res.models.length} รุ่น)`);
      } else {
        setStatus(res.error || 'ไม่พบรายชื่อรุ่นใน OpenCode');
      }
    } finally {
      el.refreshOcModels.disabled = false;
    }
  }

  el.refreshOllama.addEventListener('click', () => {
    fetchOllamaModels(el.ollamaModel.value);
  });

  async function fetchOllamaModels(preferred) {
    el.refreshOllama.disabled = true;
    try {
      const res = await sendMsg({ type: 'LIST_OLLAMA_MODELS', ollamaUrl: 'http://127.0.0.1:11434' });
      if (res.ok && res.models?.length) {
        const cur = preferred || el.ollamaModel.value;
        el.ollamaModel.innerHTML = '';
        for (const m of res.models) {
          const opt = document.createElement('option');
          opt.value = m;
          opt.textContent = m;
          el.ollamaModel.appendChild(opt);
        }
        if (cur && res.models.includes(cur)) el.ollamaModel.value = cur;
        setStatus(`โหลดรุ่นจาก Ollama สำเร็จ (${res.models.length} รุ่น)`);
      } else {
        setStatus(res.error || 'ไม่พบรุ่นใน Ollama');
      }
    } finally {
      el.refreshOllama.disabled = false;
    }
  }

  el.save.addEventListener('click', () => {
    const s = {
      provider: el.provider.value,
      cloudBackendUrl: el.cloudUrl.value.trim().replace(/\/+$/, ''),
      groqApiKey: el.groqKey.value.trim(),
      groqModel: el.groqModel.value,
      openrouterApiKey: el.orKey.value.trim(),
      openrouterModel: el.orModel.value,
      opencodeUrl: el.opencodeUrl.value.trim() || 'http://127.0.0.1:4096',
      opencodePass: el.opencodePass.value.trim(),
      opencodeModel: el.opencodeModel.value,
      ollamaModel: el.ollamaModel.value,
      apiKey: el.apiKey.value.trim(),
      model: el.model.value,
      delaySec: Math.max(0, parseFloat(el.delay.value) || 0),
      fontScale: parseInt(el.font.value, 10) || 100,
      tone: el.tone.value || 'natural',
      customTone: el.customTone.value.trim(),
      glossary: el.glossary.value.trim()
    };
    chrome.storage.local.set(s, () => {
      el.settings.style.display = 'none';
      setStatus('บันทึกการตั้งค่าแล้ว');
      if (s.provider === 'gemini' && s.apiKey) fetchModels(s.apiKey, s.model);
      rerenderAll();
    });
  });

  el.stopBtn.addEventListener('click', () => {
    shouldStop = true;
    setStatus('กำลังหยุด...');
  });

  el.toggleBtn.addEventListener('click', () => {
    showOriginal = !showOriginal;
    el.toggleBtn.textContent = showOriginal ? 'แสดงแปลไทย' : 'ซ่อน/แสดง';
    rerenderAll();
  });

  el.allBtn.addEventListener('click', () => runTranslate(false));
  el.curBtn.addEventListener('click', () => runTranslate(true));

  async function fetchModels(apiKey, preferred) {
    el.refreshModels.disabled = true;
    try {
      const res = await sendMsg({ type: 'LIST_GEMINI_MODELS', apiKey });
      if (res.ok && res.models?.length) {
        const cur = preferred || el.model.value;
        el.model.innerHTML = '';
        for (const m of res.models) {
          const opt = document.createElement('option');
          opt.value = m.id;
          opt.textContent = m.id;
          el.model.appendChild(opt);
        }
        if (res.models.some((m) => m.id === cur)) el.model.value = cur;
      }
    } finally {
      el.refreshModels.disabled = false;
    }
  }

  function findMangaImages(onlyVisible) {
    const imgs = Array.from(document.querySelectorAll('img'));
    const vh = window.innerHeight;
    const candidates = [];

    for (const img of imgs) {
      const liveSrc = img.currentSrc || img.src || '';
      const origSrc = img.getAttribute('data-mtt-orig-src');
      // Only reuse saved origSrc if the <img> is still showing our translated data:image/ URL;
      // if the site navigated to a new page on the same <img> element, use the new liveSrc!
      let src;
      if (liveSrc && !liveSrc.startsWith('data:image/')) {
        src = liveSrc;
        if (origSrc && origSrc !== liveSrc) {
          img.removeAttribute('data-mtt-orig-src');
          img.removeAttribute('data-mtt-orig-srcset');
          pageCache.delete(img);
        }
      } else {
        src = origSrc || liveSrc;
      }
      if (!src || src.startsWith('data:image/svg')) continue;

      const rect = img.getBoundingClientRect();
      const w = Math.max(img.naturalWidth || 0, rect.width || 0);
      const h = Math.max(img.naturalHeight || 0, rect.height || 0);
      const isBlob = src.startsWith('blob:');

      if (!isBlob && (w < 280 || h < 200)) continue;
      const lower = src.toLowerCase();
      if (lower.includes('logo') || lower.includes('avatar') || lower.includes('banner')) continue;

      // Always skip hidden/invisible images (e.g., hidden drawers, modals, unrendered thumbnails)
      if (rect.width === 0 || rect.height === 0) continue;

      const isVisibleNow = rect.bottom >= 0 && rect.top <= vh;
      if (onlyVisible && !isVisibleNow) continue;

      candidates.push({ img, src, top: rect.top + window.scrollY, isVisibleNow });
    }

    // Prioritize images currently visible on screen first, then top-to-bottom
    candidates.sort((a, b) => {
      if (a.isVisibleNow !== b.isVisibleNow) return a.isVisibleNow ? -1 : 1;
      return a.top - b.top;
    });
    return candidates;
  }

  async function fetchImageBase64(src, imgEls) {
    if (src.startsWith('blob:')) {
      const bRes = await fetch(src);
      const blob = await bRes.blob();
      const mimeType = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
      const base64 = await blobToBase64(blob);
      return { ok: true, base64, mimeType };
    }
    if (src.startsWith('data:image/')) {
      const [meta, b64] = src.split(',');
      const mimeType = meta.match(/data:(image\/[^;]+)/)?.[1] || 'image/jpeg';
      return { ok: true, base64: b64, mimeType };
    }

    let fetched = null;
    // 1. Try fetching directly from page context (sends proper Referer & Cookies)
    try {
      const pRes = await fetch(src, { credentials: 'include' });
      if (pRes.ok) {
        const blob = await pRes.blob();
        const mimeType = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
        const base64 = await blobToBase64(blob);
        if (base64) fetched = { ok: true, base64, mimeType };
      }
    } catch (_) {}

    // 2. Try drawing the already-loaded <img> onto a canvas directly
    if (!fetched && imgEls[0]?.complete && imgEls[0]?.naturalWidth > 0) {
      try {
        const c = document.createElement('canvas');
        c.width = imgEls[0].naturalWidth;
        c.height = imgEls[0].naturalHeight;
        c.getContext('2d').drawImage(imgEls[0], 0, 0);
        const b64 = c.toDataURL('image/jpeg', 0.90).split(',')[1];
        if (b64) fetched = { ok: true, base64: b64, mimeType: 'image/jpeg' };
      } catch (_) {}
    }

    // 3. Fallback to background.js (bypasses CORS)
    if (!fetched) {
      fetched = await sendMsg({ type: 'FETCH_IMAGE_AS_BASE64', url: src });
    }

    // 4. Final fallback for sites with one-time/404 image URLs: capture visible tab & crop the <img>
    if (!fetched?.ok && imgEls[0]) {
      const rect = imgEls[0].getBoundingClientRect();
      if (rect.width > 100 && rect.height > 100 && rect.bottom > 0 && rect.top < window.innerHeight) {
        root.style.visibility = 'hidden';
        await sleep(60);
        const cap = await sendMsg({ type: 'CAPTURE_VISIBLE_TAB' });
        root.style.visibility = 'visible';
        if (cap?.ok && cap.dataUrl) {
          const capImg = await loadImage(cap.dataUrl);
          const dpr = capImg.naturalWidth / window.innerWidth;
          const sx = Math.max(0, Math.round(rect.left * dpr));
          const sy = Math.max(0, Math.round(rect.top * dpr));
          const sw = Math.min(capImg.naturalWidth - sx, Math.round(rect.width * dpr));
          const sh = Math.min(capImg.naturalHeight - sy, Math.round(rect.height * dpr));
          if (sw > 50 && sh > 50) {
            const c = document.createElement('canvas');
            c.width = sw;
            c.height = sh;
            c.getContext('2d').drawImage(capImg, sx, sy, sw, sh, 0, 0, sw, sh);
            const b64 = c.toDataURL('image/jpeg', 0.90).split(',')[1];
            fetched = { ok: true, base64: b64, mimeType: 'image/jpeg' };
          }
        }
      }
    }
    return fetched;
  }

  function makeContextThumbnail(imgObj, maxW = 768, maxH = 1280) {
    try {
      const nw = imgObj.naturalWidth || 0;
      const nh = imgObj.naturalHeight || 0;
      if (!nw || !nh) return null;
      const scale = Math.min(1, maxW / nw, maxH / nh);
      const cw = Math.max(1, Math.round(nw * scale));
      const ch = Math.max(1, Math.round(nh * scale));
      const c = document.createElement('canvas');
      c.width = cw;
      c.height = ch;
      c.getContext('2d').drawImage(imgObj, 0, 0, cw, ch);
      return c.toDataURL('image/jpeg', 0.65).split(',')[1] || null;
    } catch (_) {
      return null;
    }
  }

  async function runTranslate(onlyVisible) {
    if (!onlyVisible && isRunning) return;
    const provider = el.provider.value;
    const cloudBackendUrl = el.cloudUrl.value.trim().replace(/\/+$/, '');
    const groqApiKey = el.groqKey.value.trim();
    const groqModel = el.groqModel.value || 'llama-3.3-70b-versatile';
    const openrouterApiKey = el.orKey.value.trim();
    const openrouterModel = el.orModel.value || 'openrouter/free';
    const apiKey = el.apiKey.value.trim();
    const opencodeUrl = el.opencodeUrl.value.trim() || 'http://127.0.0.1:4096';
    const opencodePass = el.opencodePass.value.trim();
    const opencodeModel = el.opencodeModel.value;
    const fallbackOllamaModel = el.ollamaModel.value || 'qwen3.5:4b';
    const activeTone = getActiveTone();
    const glossary = el.glossary.value.trim();

    if (provider === 'gemini' && !apiKey) {
      el.settings.style.display = 'flex';
      return setStatus('กรุณาใส่ Gemini API Key ก่อน');
    }
    if (provider === 'groq' && !groqApiKey) {
      el.settings.style.display = 'flex';
      return setStatus('กรุณาใส่ Groq API Key ก่อน (กดลิงก์ขอฟรีด้านล่างได้)');
    }
    if (provider === 'openrouter' && !openrouterApiKey) {
      el.settings.style.display = 'flex';
      return setStatus('กรุณาใส่ OpenRouter API Key ก่อน (กดลิงก์ขอฟรีด้านล่างได้)');
    }

    const targets = findMangaImages(onlyVisible);
    if (!targets.length) {
      return setStatus('ไม่พบรูปการ์ตูน (ลองเลื่อนหน้าเว็บให้รูปโหลดก่อน)');
    }

    const model = el.model.value;
    const delayMs = Math.max(0, (parseFloat(el.delay.value) || 0) * 1000);

    const isBatchMode = !onlyVisible;
    if (isBatchMode) {
      isRunning = true;
      shouldStop = false;
      el.allBtn.style.display = 'none';
      el.stopBtn.style.display = 'inline-block';
    } else {
      el.curBtn.disabled = true;
      el.curBtn.textContent = 'กำลังรี...';
    }
    showOriginal = false;

    // Deduplicate by src so we only translate once per unique image URL
    // In batch mode ("แปลทั้งตอน"), automatically skip pages that were already translated so scrolling & clicking again only translates newly lazy-loaded pages!
    const uniqueSrcs = [];
    const srcToImgs = new Map();
    for (const item of targets) {
      if (isBatchMode && pageCache.has(item.img)) continue;
      if (!srcToImgs.has(item.src)) {
        srcToImgs.set(item.src, []);
        uniqueSrcs.push(item.src);
      }
      srcToImgs.get(item.src).push(item.img);
    }
    if (!uniqueSrcs.length) {
      if (isBatchMode) {
        isRunning = false;
        el.allBtn.style.display = 'inline-block';
        el.stopBtn.style.display = 'none';
        return setStatus('แปลครบทุกหน้าที่โหลดแล้ว (ถ้าต้องการแปลซ้ำกด "รีคำแปล")');
      }
    }

    let successCount = 0;
    let completedCount = 0;
    let consecutiveErrors = 0;
    let lastError = '';
    const effectiveDelayMs = provider === 'gemini' ? Math.max(1500, delayMs) : delayMs;

    // Stage A (Prefetchable): Fetch image + Local OCR/Inpaint + lightweight visual context thumbnail
    const prefetched = new Map();
    const startPrepare = (idx) => {
      if (idx >= uniqueSrcs.length || prefetched.has(idx)) return prefetched.get(idx);
      const src = uniqueSrcs[idx];
      const imgEls = srcToImgs.get(src);
      const promise = (async () => {
        try {
          const fetched = await fetchImageBase64(src, imgEls);
          if (!fetched?.ok) throw new Error(fetched?.error || 'โหลดภาพไม่สำเร็จ');

          const localRes = await sendMsg({
            type: 'LOCAL_OCR_INPAINT',
            payload: { base64: fetched.base64, mimeType: fetched.mimeType, provider, cloudBackendUrl }
          });

          if (localRes.ok && localRes.data) {
            const cleanedUrl = `data:${localRes.data.mimeType};base64,${localRes.data.cleaned_base64}`;
            const imgObj = await loadImage(cleanedUrl);
            // Only create compact visual context thumbnail for Gemini (saves MBs of upload + vision tokens)
            let contextThumb = null;
            if (provider === 'gemini') {
              const origObj = await loadImage(`data:${fetched.mimeType};base64,${fetched.base64}`);
              contextThumb = makeContextThumbnail(origObj, 768, 1280);
            }
            return {
              ok: true,
              src,
              imgEls,
              fetched,
              imgObj,
              alreadyCleaned: true,
              blocks: localRes.data.blocks || [],
              contextThumb
            };
          }

          const origUrl = `data:${fetched.mimeType};base64,${fetched.base64}`;
          const imgObj = await loadImage(origUrl);
          return {
            ok: true,
            src,
            imgEls,
            fetched,
            imgObj,
            alreadyCleaned: false,
            blocks: [],
            contextThumb: null
          };
        } catch (err) {
          return { ok: false, error: err?.message || 'เตรียมภาพไม่สำเร็จ' };
        }
      })();
      prefetched.set(idx, promise);
      return promise;
    };

    const callOllama = async (targetBlocks) => {
      const olRes = await sendMsg({
        type: 'TRANSLATE_BLOCKS_OLLAMA',
        payload: {
          ollamaUrl: 'http://127.0.0.1:11434',
          ollamaModel: fallbackOllamaModel,
          blocks: targetBlocks,
          extraContext: document.title,
          tone: activeTone,
          glossary
        }
      });
      if (!olRes.ok) throw new Error(olRes.error || 'Ollama แปลไม่สำเร็จ');
      return olRes.data;
    };

    let lastApiStartMs = 0;
    const isCancelled = () => isBatchMode && shouldStop;

    // Stage B: Translate prepared page & render onto DOM
    const processIndex = async (i) => {
      if (isCancelled()) return;
      // Prefetch next 2 pages' fetch + OCR/inpaint in parallel while translating page i!
      if (!onlyVisible && !isCancelled()) {
        if (i + 1 < uniqueSrcs.length) startPrepare(i + 1);
        if (i + 2 < uniqueSrcs.length) startPrepare(i + 2);
      }

      setStatus(`กำลังแปล ${Math.min(completedCount + 1, uniqueSrcs.length)} / ${uniqueSrcs.length} รูป...`);

      try {
        const prep = await startPrepare(i);
        prefetched.delete(i);
        if (!prep?.ok) throw new Error(prep?.error || 'โหลดภาพไม่สำเร็จ');

        const { src, imgEls, fetched, imgObj, alreadyCleaned, blocks, contextThumb } = prep;
        let regions = [];

        if (alreadyCleaned) {
          if (blocks.length > 0) {
            // Smart rate-limit pacing: only wait the remaining gap since the previous request started
            if (effectiveDelayMs > 0 && lastApiStartMs > 0 && !isCancelled()) {
              const remain = effectiveDelayMs - (Date.now() - lastApiStartMs);
              if (remain > 0) await sleep(remain);
            }
            if (isCancelled()) return;
            lastApiStartMs = Date.now();

            let trRes = { translations: [] };
            if (provider === 'ollama') {
              trRes = await callOllama(blocks);
            } else if (provider === 'groq') {
              trRes = await translateCloudBlocksWithRetry('TRANSLATE_BLOCKS_GROQ', {
                groqApiKey,
                groqModel,
                blocks,
                extraContext: document.title,
                tone: activeTone,
                glossary
              });
            } else if (provider === 'openrouter') {
              trRes = await translateCloudBlocksWithRetry('TRANSLATE_BLOCKS_OPENROUTER', {
                openrouterApiKey,
                openrouterModel,
                blocks,
                extraContext: document.title,
                tone: activeTone,
                glossary
              });
            } else if (provider === 'opencode') {
              try {
                const ocRes = await sendMsg({
                  type: 'TRANSLATE_BLOCKS_OPENCODE',
                  payload: {
                    opencodeUrl,
                    opencodePassword: opencodePass,
                    opencodeModel,
                    blocks,
                    extraContext: document.title,
                    tone: activeTone,
                    glossary,
                    contextBase64: null
                  }
                });
                if (!ocRes.ok) throw new Error(ocRes.error || 'OpenCode แปลไม่สำเร็จ');
                trRes = ocRes.data;
              } catch (ocErr) {
                setStatus(`OpenCode ข้าม/ติดเซ็นเซอร์ → สลับให้ Ollama แปลหน้านี้...`);
                trRes = await callOllama(blocks);
              }
            } else {
              try {
                trRes = await translateBlocksWithRetry({
                  apiKey,
                  model,
                  blocks,
                  extraContext: document.title,
                  tone: activeTone,
                  glossary,
                  contextBase64: contextThumb || fetched.base64,
                  contextMimeType: contextThumb ? 'image/jpeg' : fetched.mimeType
                });
              } catch (gemErr) {
                setStatus(`Gemini ข้าม/ติดเซ็นเซอร์ → สลับให้ Ollama แปลหน้านี้...`);
                trRes = await callOllama(blocks);
              }
            }

            const trList = trRes.translations || [];
            const trMap = new Map();
            for (const t of trList) {
              if (t && t.id !== undefined && t.id !== null) {
                trMap.set(String(t.id), String(t.thai ?? '').trim());
              }
            }

            // Catch ANY missing OR empty-string block so no whitened speech bubble is ever left blank!
            if (provider !== 'ollama') {
              const missingBlocks = blocks.filter((b) => !trMap.get(String(b.id)));
              if (missingBlocks.length > 0) {
                try {
                  setStatus(`เก็บตก ${missingBlocks.length} ช่องที่หายด้วย Ollama...`);
                  const fbRes = await callOllama(missingBlocks);
                  for (const t of fbRes.translations || []) {
                    if (t.thai && t.thai.trim()) trMap.set(String(t.id), t.thai.trim());
                  }
                } catch (_) {}
              }
            }

            regions = blocks
              .map((b, idx) => ({
                box_2d: b.box_2d,
                px_box: b.px_box || null,
                original: b.original,
                thai: trMap.get(String(b.id)) || (trList[idx] && trList[idx].thai) || b.original || '',
                is_dark_bg: b.is_dark_bg
              }))
              .filter((r) => r.thai);
          }
        } else {
          if (provider === 'opencode' || provider === 'ollama') {
            throw new Error(
              `โหมด ${provider === 'ollama' ? 'Ollama' : 'OpenCode'} ต้องเปิด Local Backend (เปิดระบบแปล.bat) ด้วยครับ`
            );
          }
          if (provider === 'groq' || provider === 'openrouter') {
            throw new Error(
              `โหมด ${provider === 'groq' ? 'Groq' : 'OpenRouter'} ต้องเชื่อม Local Backend หรือใส่ Cloud OCR Backend URL (Hugging Face Spaces) ก่อนครับ`
            );
          }
          if (effectiveDelayMs > 0 && lastApiStartMs > 0 && !isCancelled()) {
            const remain = effectiveDelayMs - (Date.now() - lastApiStartMs);
            if (remain > 0) await sleep(remain);
          }
          if (isCancelled()) return;
          lastApiStartMs = Date.now();
          regions = await translateImageSmart(imgObj, fetched.base64, fetched.mimeType, {
            apiKey,
            model,
            extraContext: document.title,
            glossary,
            delayMs
          });
        }

        for (const imgEl of imgEls) {
          if (!imgEl.getAttribute('data-mtt-orig-src')) {
            imgEl.setAttribute('data-mtt-orig-src', imgEl.currentSrc || imgEl.src || src);
            if (imgEl.srcset) imgEl.setAttribute('data-mtt-orig-srcset', imgEl.srcset);
          }
          pageCache.set(imgEl, {
            origSrc: imgEl.getAttribute('data-mtt-orig-src'),
            origSrcset: imgEl.getAttribute('data-mtt-orig-srcset'),
            imgObj,
            regions,
            alreadyCleaned
          });
          renderToImgElement(imgEl);
        }
        successCount++;
        completedCount++;
        consecutiveErrors = 0;
        setStatus(`แปลแล้ว ${completedCount} / ${uniqueSrcs.length} รูป...`);
      } catch (err) {
        lastError = err.message || 'แปลไม่สำเร็จ';
        consecutiveErrors++;
        completedCount++;
        setStatus(`ข้ามรูปที่ ${i + 1}: ${lastError.slice(0, 80)}`);
        if (isBatchMode && consecutiveErrors >= 3) {
          setStatus(`หยุดอัตโนมัติ (ผิดพลาดติดกัน 3 รูป): ${lastError.slice(0, 80)}`);
          shouldStop = true;
        }
      }
    };

    // Use 4 concurrent workers for OpenCode and 2 for Groq when delay is 0
    const concurrency =
      isBatchMode && effectiveDelayMs === 0
        ? provider === 'opencode'
          ? 4
          : provider === 'groq'
            ? 2
            : 1
        : 1;
    if (concurrency > 1 && uniqueSrcs.length > 1) {
      let nextIdx = 0;
      const worker = async () => {
        while (!isCancelled()) {
          const idx = nextIdx++;
          if (idx >= uniqueSrcs.length) break;
          await processIndex(idx);
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, uniqueSrcs.length) }, () => worker()));
    } else {
      for (let i = 0; i < uniqueSrcs.length; i++) {
        if (isCancelled()) break;
        await processIndex(i);
      }
    }

    if (isBatchMode) {
      if (shouldStop && consecutiveErrors < 3) {
        setStatus('หยุดการแปลแล้ว');
      } else if (successCount === 0 && lastError) {
        setStatus(`แปลไม่สำเร็จ: ${lastError.slice(0, 80)}`);
      } else if (consecutiveErrors < 3) {
        setStatus(`แปลเสร็จสิ้น ${successCount} / ${uniqueSrcs.length} รูป!`);
      }
      isRunning = false;
      el.allBtn.style.display = 'inline-block';
      el.stopBtn.style.display = 'none';
    } else {
      el.curBtn.disabled = false;
      el.curBtn.textContent = 'รีคำแปล';
      if (successCount > 0) {
        setStatus(`รีคำแปลหน้านี้เสร็จแล้ว!`);
      } else if (lastError) {
        setStatus(`รีคำแปลไม่สำเร็จ: ${lastError.slice(0, 80)}`);
      }
    }
  }

  async function translateImageSmart(imgObj, origBase64, origMime, opts) {
    const W = imgObj.naturalWidth;
    const H = imgObj.naturalHeight;

    // Normal aspect ratio image -> send directly in 1 request
    if (H <= W * 1.5) {
      const translated = await translateWithRetry({
        apiKey: opts.apiKey,
        model: opts.model,
        base64: origBase64,
        mimeType: origMime,
        extraContext: opts.extraContext,
        glossary: opts.glossary
      });
      return Array.isArray(translated?.regions) ? translated.regions : [];
    }

    // Tall webtoon/manhwa strip -> slice into near-square overlapping chunks for sharp colored fonts & exact box_2d
    const sliceH = Math.max(960, Math.round(W * 1.35));
    const overlap = Math.min(260, Math.round(sliceH * 0.22));
    const step = Math.max(360, sliceH - overlap);
    const allRegions = [];

    for (let sy = 0; sy < H; sy += step) {
      if (shouldStop) break;
      const ey = Math.min(H, sy + sliceH);
      const sh = ey - sy;
      if (sh < 120) break;

      const c = document.createElement('canvas');
      c.width = W;
      c.height = sh;
      const cctx = c.getContext('2d');
      cctx.drawImage(imgObj, 0, sy, W, sh, 0, 0, W, sh);
      const sliceBase64 = c.toDataURL('image/jpeg', 0.92).split(',')[1];

      const translated = await translateWithRetry({
        apiKey: opts.apiKey,
        model: opts.model,
        base64: sliceBase64,
        mimeType: 'image/jpeg',
        extraContext: opts.extraContext,
        glossary: opts.glossary
      });

      const sliceRegions = Array.isArray(translated?.regions) ? translated.regions : [];
      for (const r of sliceRegions) {
        if (!r.box_2d || r.box_2d.length !== 4) continue;
        const [ymin, xmin, ymax, xmax] = r.box_2d;
        const x1 = (xmin / 1000) * W;
        const y1 = sy + (ymin / 1000) * sh;
        const x2 = (xmax / 1000) * W;
        const y2 = sy + (ymax / 1000) * sh;
        const cx = (x1 + x2) * 0.5;
        const cy = (y1 + y2) * 0.5;
        const topMargin = sy === 0 ? 999 : (ymin / 1000) * sh;
        const botMargin = ey >= H ? 999 : ((1000 - ymax) / 1000) * sh;
        const edgeScore = Math.min(topMargin, botMargin);

        const dupIdx = allRegions.findIndex((o) => {
          const [ox1, oy1, ox2, oy2] = o.px_box;
          const ocx = (ox1 + ox2) * 0.5;
          const ocy = (oy1 + oy2) * 0.5;
          const interW = Math.max(0, Math.min(x2, ox2) - Math.max(x1, ox1));
          const interH = Math.max(0, Math.min(y2, oy2) - Math.max(y1, oy1));
          const interA = interW * interH;
          const minA = Math.max(1, Math.min((x2 - x1) * (y2 - y1), (ox2 - ox1) * (oy2 - oy1)));
          return (Math.abs(cx - ocx) < 55 && Math.abs(cy - ocy) < 55) || (interA / minA > 0.35);
        });

        const mapped = {
          ...r,
          _edgeScore: edgeScore,
          px_box: [x1, y1, x2, y2],
          box_2d: [
            Math.round((y1 / H) * 1000),
            Math.round((x1 / W) * 1000),
            Math.round((y2 / H) * 1000),
            Math.round((x2 / W) * 1000)
          ]
        };
        if (dupIdx >= 0) {
          const prev = allRegions[dupIdx];
          if (mapped._edgeScore > prev._edgeScore + 15 || (Math.abs(mapped._edgeScore - prev._edgeScore) <= 15 && (mapped.thai || '').length > (prev.thai || '').length)) {
            allRegions[dupIdx] = mapped;
          }
        } else {
          allRegions.push(mapped);
        }
      }

      if (ey >= H) break;
      if (!shouldStop) {
        await sleep(Math.min(opts.delayMs, 450));
      }
    }

    return allRegions;
  }

  async function translateCloudBlocksWithRetry(msgType, payload) {
    let attempt = 0;
    while (attempt < 3) {
      if (shouldStop) throw new Error('หยุดโดยผู้ใช้');
      attempt++;
      const res = await sendMsg({ type: msgType, payload });
      if (res.ok) return res.data;
      if (res.status === 429 && attempt < 3) {
        const waitSec = 8 * attempt;
        setStatus(`ติดลิมิตฟรี รอ ${waitSec} วิ...`);
        await sleep(waitSec * 1000);
        continue;
      }
      throw new Error(res.error || 'แปลไม่สำเร็จ');
    }
    throw new Error('ติดลิมิต API');
  }

  async function translateBlocksWithRetry(payload) {
    let attempt = 0;
    while (attempt < 3) {
      if (shouldStop) throw new Error('หยุดโดยผู้ใช้');
      attempt++;
      const res = await sendMsg({ type: 'TRANSLATE_BLOCKS_GEMINI', payload });
      if (res.ok) return res.data;
      if (res.status === 429 && attempt < 3) {
        const waitSec = 15 * attempt;
        setStatus(`ติดลิมิตฟรี รอ ${waitSec} วิ...`);
        await sleep(waitSec * 1000);
        continue;
      }
      throw new Error(res.error || 'แปลไม่สำเร็จ');
    }
    throw new Error('ติดลิมิต API');
  }

  async function translateWithRetry(payload) {
    let attempt = 0;
    while (attempt < 3) {
      if (shouldStop) throw new Error('หยุดโดยผู้ใช้');
      attempt++;
      const res = await sendMsg({ type: 'TRANSLATE_IMAGE_GEMINI', payload });
      if (res.ok) return res.data;
      if (res.status === 429 && attempt < 3) {
        const waitSec = 15 * attempt;
        setStatus(`ติดลิมิตฟรี รอ ${waitSec} วิ...`);
        await sleep(waitSec * 1000);
        continue;
      }
      throw new Error(res.error || 'แปลไม่สำเร็จ');
    }
    throw new Error('ติดลิมิต API');
  }

  function rerenderAll() {
    for (const imgEl of pageCache.keys()) {
      renderToImgElement(imgEl);
    }
  }

  function renderToImgElement(imgEl) {
    const entry = pageCache.get(imgEl);
    if (!entry) return;

    if (showOriginal || !entry.regions.length) {
      imgEl.src = entry.origSrc;
      if (entry.origSrcset) imgEl.srcset = entry.origSrcset;
      return;
    }

    const { imgObj, regions, alreadyCleaned } = entry;
    const canvas = document.createElement('canvas');
    canvas.width = imgObj.naturalWidth;
    canvas.height = imgObj.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(imgObj, 0, 0);

    const fontScale = (parseInt(el.font.value, 10) || 100) / 100;

    const rawItems = [];
    for (const region of regions) {
      if (!region.thai || !/[\u0E00-\u0E7F]/.test(region.thai)) continue;
      let x, y, w, h;
      if (region.px_box && region.px_box.length === 4) {
        const [x1, y1, x2, y2] = region.px_box;
        x = Math.max(0, x1);
        y = Math.max(0, y1);
        w = Math.max(10, x2 - x1);
        h = Math.max(10, y2 - y1);
      } else if (region.box_2d && region.box_2d.length === 4) {
        const [ymin, xmin, ymax, xmax] = region.box_2d;
        x = Math.max(0, (xmin / 1000) * canvas.width);
        y = Math.max(0, (ymin / 1000) * canvas.height);
        w = Math.max(10, ((xmax - xmin) / 1000) * canvas.width);
        h = Math.max(10, ((ymax - ymin) / 1000) * canvas.height);
      } else {
        continue;
      }
      rawItems.push({ region, x, y, w, h, dark: Boolean(region.is_dark_bg) });
    }

    // Pass 1: Inpaint ALL regions first (skip if Local Backend already cleanly inpainted the image)
    const resolved = [];
    for (let i = 0; i < rawItems.length; i++) {
      const it = rawItems[i];
      let { x, y, w, h, dark } = it;
      let bgRgb = null;
      if (!alreadyCleaned) {
        const others = rawItems.filter((_, j) => j !== i);
        const info = inpaintRegion(ctx, imgObj, x, y, w, h, canvas.width, canvas.height, dark, others);
        if (info) {
          dark = info.isDarkBg;
          bgRgb = info.bgRgb || null;
          if (info.box) [x, y, w, h] = info.box;
        }
      }
      resolved.push({ thai: it.region.thai.trim(), x, y, w, h, dark, bgRgb });
    }

    // Pass 2: Draw ALL Thai text cleanly on top
    for (const item of resolved) {
      drawFittedThaiText(ctx, item.thai, item.x, item.y, item.w, item.h, canvas.width, canvas.height, item.dark, fontScale, item.bgRgb);
    }

    imgEl.removeAttribute('srcset');
    imgEl.src = canvas.toDataURL('image/jpeg', 0.92);
  }

  function inpaintRegion(ctx, img, x, y, w, h, maxW, maxH, isDarkBg, otherBoxes = []) {
    const rx = Math.max(0, Math.floor(x));
    const ry = Math.max(0, Math.floor(y));
    const rw = Math.min(maxW - rx, Math.max(8, Math.ceil(w)));
    const rh = Math.min(maxH - ry, Math.max(8, Math.ceil(h)));

    let actualDark = Boolean(isDarkBg);
    let bgR = 255, bgG = 255, bgB = 255, bgLum = 255;
    try {
      const sd = ctx.getImageData(rx, ry, rw, rh).data;
      const totalPx = rw * rh;
      const lumArr = new Uint8Array(totalPx);
      for (let i = 0; i < totalPx; i++) {
        const p = i * 4;
        lumArr[i] = (sd[p] * 77 + sd[p + 1] * 150 + sd[p + 2] * 29) >> 8;
      }
      let lSumR = 0, lSumG = 0, lSumB = 0, lCnt = 0;
      let dSumR = 0, dSumG = 0, dSumB = 0, dCnt = 0;
      for (let py = 1; py < rh - 1; py++) {
        const rowOff = py * rw;
        for (let px = 1; px < rw - 1; px++) {
          const i = rowOff + px;
          const grad = Math.abs(lumArr[i + 1] - lumArr[i - 1]) + Math.abs(lumArr[i + rw] - lumArr[i - rw]);
          if (grad > 26) continue;
          const p = i * 4;
          const r = sd[p], g = sd[p + 1], b = sd[p + 2];
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          const lum = lumArr[i];
          if (lum >= 135 && chroma < 68) {
            lSumR += r; lSumG += g; lSumB += b; lCnt++;
          } else if (lum < 135) {
            dSumR += r; dSumG += g; dSumB += b; dCnt++;
          }
        }
      }
      const lightFrac = lCnt / Math.max(1, totalPx);
      if (lCnt >= 16 && (lightFrac >= 0.16 || lCnt >= dCnt)) {
        actualDark = false;
        bgR = Math.round(lSumR / lCnt);
        bgG = Math.round(lSumG / lCnt);
        bgB = Math.round(lSumB / lCnt);
        bgLum = (bgR * 77 + bgG * 150 + bgB * 29) >> 8;
      } else if (dCnt >= 16 && lightFrac < 0.08) {
        actualDark = true;
        bgR = Math.round(dSumR / dCnt);
        bgG = Math.round(dSumG / dCnt);
        bgB = Math.round(dSumB / dCnt);
        bgLum = (bgR * 77 + bgG * 150 + bgB * 29) >> 8;
      }
    } catch (_) {}

    if (!actualDark) {
      try {
        const pad = Math.min(160, Math.max(48, Math.round(Math.max(rw, rh) * 0.72)));
        const roiX = Math.max(0, rx - pad);
        const roiY = Math.max(0, ry - pad);
        const roiW = Math.min(maxW - roiX, rw + pad * 2);
        const roiH = Math.min(maxH - roiY, rh + pad * 2);
        const imgData = ctx.getImageData(roiX, roiY, roiW, roiH);
        const data = imgData.data;
        const n = roiW * roiH;

        const minBgLum = bgLum >= 190 ? 140 : 108;
        const maxChroma = bgLum >= 190 ? 52 : 70;
        const rawBg = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
          const p = i * 4;
          const r = data[p], g = data[p + 1], b = data[p + 2];
          const lum = (r * 77 + g * 150 + b * 29) >> 8;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          if (lum >= minBgLum && chroma <= maxChroma) rawBg[i] = 1;
        }

        const erodeOnce = (src) => {
          const dst = new Uint8Array(n);
          for (let yy = 1; yy < roiH - 1; yy++) {
            const rowOff = yy * roiW;
            for (let xx = 1; xx < roiW - 1; xx++) {
              const idx = rowOff + xx;
              if (src[idx] && src[idx - 1] && src[idx + 1] && src[idx - roiW] && src[idx + roiW]) {
                dst[idx] = 1;
              }
            }
          }
          return dst;
        };
        const eroded1 = erodeOnce(rawBg);
        const eroded2 = erodeOnce(eroded1);

        const boxX1 = Math.max(0, rx - roiX);
        const boxY1 = Math.max(0, ry - roiY);
        const boxX2 = Math.min(roiW - 1, rx + rw - roiX);
        const boxY2 = Math.min(roiH - 1, ry + rh - roiY);

        const runBfs = (maskArr) => {
          const vis = new Uint8Array(n);
          const q = new Int32Array(n);
          let head = 0, tail = 0;
          for (let yy = boxY1; yy <= boxY2; yy++) {
            const rowOff = yy * roiW;
            for (let xx = boxX1; xx <= boxX2; xx++) {
              const idx = rowOff + xx;
              if (maskArr[idx] && !vis[idx]) {
                vis[idx] = 1;
                q[tail++] = idx;
              }
            }
          }
          while (head < tail) {
            const cur = q[head++];
            const cx = cur % roiW;
            const cy = (cur - cx) / roiW;
            if (cx > 0) { const ni = cur - 1; if (maskArr[ni] && !vis[ni]) { vis[ni] = 1; q[tail++] = ni; } }
            if (cx + 1 < roiW) { const ni = cur + 1; if (maskArr[ni] && !vis[ni]) { vis[ni] = 1; q[tail++] = ni; } }
            if (cy > 0) { const ni = cur - roiW; if (maskArr[ni] && !vis[ni]) { vis[ni] = 1; q[tail++] = ni; } }
            if (cy + 1 < roiH) { const ni = cur + roiW; if (maskArr[ni] && !vis[ni]) { vis[ni] = 1; q[tail++] = ni; } }
          }
          return { queue: q, qTail: tail };
        };

        let { queue, qTail } = runBfs(eroded2);
        let usedErode2 = true;
        if (qTail <= rw * rh * 0.12) {
          ({ queue, qTail } = runBfs(eroded1));
          usedErode2 = false;
        }

        if (qTail > rw * rh * 0.12) {
          const rowMin = new Int32Array(roiH).fill(roiW);
          const rowMax = new Int32Array(roiH).fill(-1);
          const colMin = new Int32Array(roiW).fill(roiH);
          const colMax = new Int32Array(roiW).fill(-1);
          let bMinX = roiW, bMaxX = -1, bMinY = roiH, bMaxY = -1;

          for (let k = 0; k < qTail; k++) {
            const idx = queue[k];
            const xx = idx % roiW;
            const yy = (idx - xx) / roiW;
            if (xx < rowMin[yy]) rowMin[yy] = xx;
            if (xx > rowMax[yy]) rowMax[yy] = xx;
            if (yy < colMin[xx]) colMin[xx] = yy;
            if (yy > colMax[xx]) colMax[xx] = yy;
            if (xx < bMinX) bMinX = xx;
            if (xx > bMaxX) bMaxX = xx;
            if (yy < bMinY) bMinY = yy;
            if (yy > bMaxY) bMaxY = yy;
          }

          const bubbleW = bMaxX - bMinX + 1;
          const bubbleH = bMaxY - bMinY + 1;
          const touchesRoiEdge = (
            (bMinX <= 3 && roiX > 0) ||
            (bMaxX >= roiW - 4 && roiX + roiW < maxW) ||
            (bMinY <= 3 && roiY > 0) ||
            (bMaxY >= roiH - 4 && roiY + roiH < maxH)
          );
          const isClosedBubble = (
            !touchesRoiEdge &&
            bubbleW < maxW * 0.78 &&
            bubbleH < maxH * 0.48 &&
            qTail < n * 0.85
          );

          const absMinX = roiX + bMinX, absMaxX = roiX + bMaxX;
          const absMinY = roiY + bMinY, absMaxY = roiY + bMaxY;
          const hasOtherInside = otherBoxes.some((ob) => {
            const ocx = ob.x + ob.w * 0.5;
            const ocy = ob.y + ob.h * 0.5;
            return ocx >= absMinX && ocx <= absMaxX && ocy >= absMinY && ocy <= absMaxY;
          });

          const sampleRowColor = (yy, xA, xB) => {
            let sr = 0, sg = 0, sb = 0, cnt = 0;
            const rowOff = yy * roiW;
            const lo = Math.max(0, Math.min(xA, xB));
            const hi = Math.min(roiW - 1, Math.max(xA, xB));
            for (let xx = lo; xx <= hi; xx++) {
              if (rawBg[rowOff + xx]) {
                const p = (rowOff + xx) * 4;
                sr += data[p]; sg += data[p + 1]; sb += data[p + 2]; cnt++;
              }
            }
            return cnt > 0 ? [sr / cnt, sg / cnt, sb / cnt] : null;
          };

          if (isClosedBubble && !hasOtherInside) {
            const margin = usedErode2 ? 0 : 1;
            for (let yy = bMinY; yy <= bMaxY; yy++) {
              const rMin = rowMin[yy] + margin;
              const rMax = rowMax[yy] - margin;
              if (rMin > rMax) continue;
              const leftC = sampleRowColor(yy, Math.max(0, rMin - 2), Math.min(rMax, rMin + 10));
              const rightC = sampleRowColor(yy, Math.max(rMin, rMax - 10), Math.min(roiW - 1, rMax + 2));
              const cL = leftC || rightC || [bgR, bgG, bgB];
              const cR = rightC || leftC || [bgR, bgG, bgB];
              const span = Math.max(1, rMax - rMin);
              const rowOff = yy * roiW;

              for (let xx = rMin; xx <= rMax; xx++) {
                const dTop = yy - (colMin[xx] + margin);
                const dBot = (colMax[xx] - margin) - yy;
                if (dTop < 0 || dBot < 0) continue;
                const dEdge = Math.min(xx - rMin, rMax - xx, dTop, dBot);
                const alpha = dEdge >= 2 ? 1.0 : (dEdge + 1) / 3.0;
                const t = (xx - rMin) / span;
                const fr = cL[0] + (cR[0] - cL[0]) * t;
                const fg = cL[1] + (cR[1] - cL[1]) * t;
                const fb = cL[2] + (cR[2] - cL[2]) * t;
                const p = (rowOff + xx) * 4;
                data[p] = Math.round(data[p] * (1 - alpha) + fr * alpha);
                data[p + 1] = Math.round(data[p + 1] * (1 - alpha) + fg * alpha);
                data[p + 2] = Math.round(data[p + 2] * (1 - alpha) + fb * alpha);
                data[p + 3] = 255;
              }
            }
            ctx.putImageData(imgData, roiX, roiY);

            let snappedBox = null;
            if (bubbleW >= 44 && bubbleH >= 34) {
              const coreY1 = Math.round(bMinY + bubbleH * 0.16);
              const coreY2 = Math.round(bMaxY - bubbleH * 0.16);
              const lefts = [], rights = [];
              for (let yy = coreY1; yy <= coreY2; yy++) {
                if (rowMax[yy] > rowMin[yy]) {
                  lefts.push(rowMin[yy]);
                  rights.push(rowMax[yy]);
                }
              }
              if (lefts.length >= 3) {
                lefts.sort((a, b) => a - b);
                rights.sort((a, b) => a - b);
                const medL = lefts[Math.floor(lefts.length * 0.35)];
                const medR = rights[Math.floor(rights.length * 0.65)];
                const coreW = Math.max(28, medR - medL);
                const padX = Math.max(6, Math.round(coreW * 0.10));
                const padY = Math.max(6, Math.round(bubbleH * 0.13));
                const sx = roiX + medL + padX;
                const sy = roiY + bMinY + padY;
                const sw = coreW - padX * 2;
                const sh = bubbleH - padY * 2;
                if (sw >= 28 && sh >= 22) snappedBox = [sx, sy, sw, sh];
              }
            }
            return { isDarkBg: false, box: snappedBox, bgRgb: [bgR, bgG, bgB] };
          }

          const padE = 10;
          const ex1 = Math.max(0, boxX1 - padE);
          const ey1 = Math.max(0, boxY1 - padE);
          const ex2 = Math.min(roiW - 1, boxX2 + padE);
          const ey2 = Math.min(roiH - 1, boxY2 + padE);
          const ecx = (ex1 + ex2) * 0.5;
          const ecy = (ey1 + ey2) * 0.5;
          const erx = Math.max(10, (ex2 - ex1) * 0.5);
          const ery = Math.max(10, (ey2 - ey1) * 0.5);
          const margin = isClosedBubble ? 2 : 0;

          for (let yy = ey1; yy <= ey2; yy++) {
            const rMin = isClosedBubble ? rowMin[yy] + margin : 0;
            const rMax = isClosedBubble ? rowMax[yy] - margin : roiW - 1;
            if (rMin > rMax) continue;
            const leftC = sampleRowColor(yy, Math.max(rMin, ex1 - 8), Math.min(rMax, ex1 + 6));
            const rightC = sampleRowColor(yy, Math.max(rMin, ex2 - 6), Math.min(rMax, ex2 + 8));
            const cL = leftC || rightC || [bgR, bgG, bgB];
            const cR = rightC || leftC || [bgR, bgG, bgB];
            const xStart = Math.max(ex1, rMin);
            const xEnd = Math.min(ex2, rMax);
            const span = Math.max(1, xEnd - xStart);
            const dy = (yy - ecy) / ery;
            const rowOff = yy * roiW;

            for (let xx = xStart; xx <= xEnd; xx++) {
              if (isClosedBubble && (yy < colMin[xx] + margin || yy > colMax[xx] - margin)) continue;
              const dx = (xx - ecx) / erx;
              const dist = Math.pow(Math.pow(Math.abs(dx), 3) + Math.pow(Math.abs(dy), 3), 1 / 3);
              if (dist >= 1.0) continue;
              let alpha = dist <= 0.72 ? 1.0 : Math.max(0, (1.0 - dist) / 0.28);
              alpha = alpha * alpha * (3 - 2 * alpha);
              const t = (xx - xStart) / span;
              const fr = cL[0] + (cR[0] - cL[0]) * t;
              const fg = cL[1] + (cR[1] - cL[1]) * t;
              const fb = cL[2] + (cR[2] - cL[2]) * t;
              const p = (rowOff + xx) * 4;
              data[p] = Math.round(data[p] * (1 - alpha) + fr * alpha);
              data[p + 1] = Math.round(data[p + 1] * (1 - alpha) + fg * alpha);
              data[p + 2] = Math.round(data[p + 2] * (1 - alpha) + fb * alpha);
              data[p + 3] = 255;
            }
          }
          ctx.putImageData(imgData, roiX, roiY);
          return { isDarkBg: false, box: null, bgRgb: [bgR, bgG, bgB] };
        }
      } catch (_) {}
    }

    ctx.save();
    drawRoundedRect(ctx, rx, ry, rw, rh, Math.min(18, rw * 0.22, rh * 0.22));
    ctx.clip();
    const stripH = Math.max(2, Math.min(6, Math.round(rh * 0.08)));
    const srcTopY = Math.max(0, ry - stripH);
    const srcBotY = Math.min(maxH - stripH, ry + rh);
    const halfH = Math.ceil(rh / 2);

    ctx.filter = 'blur(8px)';
    ctx.drawImage(img, rx, srcTopY, rw, stripH, rx - 6, ry - 6, rw + 12, halfH + 10);
    ctx.drawImage(img, rx, srcBotY, rw, stripH, rx - 6, ry + halfH - 4, rw + 12, rh - halfH + 10);
    ctx.filter = 'none';
    ctx.restore();
    return { isDarkBg: actualDark, box: null, bgRgb: [bgR, bgG, bgB] };
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function wrapThaiText(ctx, text, maxWidth) {
    const rawTokens = thaiSegmenter
      ? Array.from(thaiSegmenter.segment(text), (s) => s.segment)
      : text.split(/(\s+)/);

    // Glue punctuation (..., !, ?, .) onto the preceding word so it never splits across lines
    const words = [];
    for (const tok of rawTokens) {
      if (words.length > 0 && /^[.,!?…ๆฯ)+]+$/.test(tok)) {
        words[words.length - 1] += tok;
      } else {
        words.push(tok);
      }
    }

    const lines = [];
    let current = '';
    for (const word of words) {
      if (word === '\n') {
        lines.push(current.trim());
        current = '';
        continue;
      }
      const test = current + word;
      if (ctx.measureText(test).width <= maxWidth || current === '') {
        current = test;
      } else {
        lines.push(current.trim());
        current = word.trimStart();
      }
    }
    if (current.trim()) lines.push(current.trim());
    return lines;
  }

  function drawFittedThaiText(ctx, text, x, y, w, h, pageWidth, pageHeight, isDarkBg, fontScale, bgRgb) {
    const padEdge = 4;
    const cx1 = Math.max(padEdge, x);
    const cy1 = Math.max(padEdge, y);
    const cx2 = Math.min(pageWidth - padEdge, x + w);
    const cy2 = Math.min(pageHeight - padEdge, y + h);
    x = cx1;
    y = cy1;
    w = Math.max(24, cx2 - cx1);
    h = Math.max(20, cy2 - cy1);

    const fontFamily = "'Sarabun', 'Noto Sans Thai', 'Segoe UI', Tahoma, sans-serif";
    const baseSize = Math.max(16, Math.round(pageWidth * 0.025 * fontScale));
    const maxFontSize = Math.min(68, Math.max(baseSize, Math.round(Math.min(w, h) * 0.42 * fontScale)));
    const minFontSize = Math.max(9, Math.round(9 * fontScale));

    let chosenSize = minFontSize;
    let chosenLines = [text];
    const innerW = Math.max(24, w * 0.88);
    const innerH = Math.max(18, h * 0.84);

    for (let size = maxFontSize; size >= minFontSize; size -= 1) {
      ctx.font = `700 ${size}px ${fontFamily}`;
      const lines = wrapThaiText(ctx, text, innerW);
      const lineHeight = size * 1.28;
      const totalH = lines.length * lineHeight;
      const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width));
      if (totalH <= innerH && maxLineW <= innerW * 1.04) {
        chosenSize = size;
        chosenLines = lines;
        break;
      }
      chosenSize = size;
      chosenLines = lines;
    }

    // Balanced scanlation typesetting: prevent ugly 1-word orphan last lines while keeping the exact same line count
    if (chosenLines.length >= 2) {
      ctx.font = `700 ${chosenSize}px ${fontFamily}`;
      const targetLineCount = chosenLines.length;
      const measureSpread = (ls) => {
        const ws = ls.map((l) => ctx.measureText(l).width);
        return Math.max(...ws) - Math.min(...ws);
      };
      let bestLines = chosenLines;
      let bestSpread = measureSpread(chosenLines);
      for (const ratio of [0.90, 0.82, 0.74, 0.66]) {
        const cand = wrapThaiText(ctx, text, innerW * ratio);
        if (cand.length === targetLineCount) {
          const sp = measureSpread(cand);
          if (sp < bestSpread) {
            bestSpread = sp;
            bestLines = cand;
          }
        }
      }
      chosenLines = bestLines;
    }

    ctx.save();
    ctx.font = `700 ${chosenSize}px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const lineHeight = chosenSize * 1.28;
    const totalH = chosenLines.length * lineHeight;
    let startY = y + h / 2 - totalH / 2 + lineHeight / 2;
    const minStartY = padEdge + chosenSize * 0.6;
    const maxStartY = pageHeight - padEdge - chosenSize * 0.6 - (chosenLines.length - 1) * lineHeight;
    if (startY > maxStartY) startY = Math.max(minStartY, maxStartY);
    if (startY < minStartY) startY = minStartY;
    const centerX = Math.max(padEdge + w * 0.25, Math.min(pageWidth - padEdge - w * 0.25, x + w / 2));

    ctx.fillStyle = isDarkBg ? '#ffffff' : '#111111';
    if (isDarkBg) {
      ctx.strokeStyle = 'rgba(0,0,0,0.92)';
    } else if (bgRgb && bgRgb.length === 3) {
      ctx.strokeStyle = `rgba(${bgRgb[0]},${bgRgb[1]},${bgRgb[2]},0.92)`;
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    }
    ctx.lineWidth = Math.max(2.5, chosenSize * 0.14);
    ctx.lineJoin = 'round';
    if (isDarkBg) {
      ctx.shadowColor = 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = Math.max(3, chosenSize * 0.15);
    }

    for (let i = 0; i < chosenLines.length; i++) {
      const ly = startY + i * lineHeight;
      ctx.strokeText(chosenLines[i], centerX, ly);
      ctx.fillText(chosenLines[i], centerX, ly);
    }
    ctx.restore();
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('แสดงผลภาพไม่สำเร็จ'));
      img.src = src;
    });
  }

  function sendMsg(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(res || { ok: false, error: 'ไม่มีการตอบกลับ' });
        }
      });
    });
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ==================== LIVE VIDEO THAI SUBTITLE SYSTEM ====================
  let subActive = false;
  let subDualMode = false;
  let subEngine = 'fast'; // 'fast' (Google instant, ~0.25s like YouTube) | 'ai' (Gemini/OpenCode/Ollama)
  let subPollTimer = null;
  let subLastText = '';
  let subLastShownTh = '';
  let subLastShownEn = '';
  let subDomDebounceAt = 0;
  let subPriorityBusy = false;
  let subBulkBusy = false;
  let subBulkRunning = false;
  let subAttachedVideo = null;
  let subCurrentCacheKey = '';
  let ytCuesVideoId = '';
  let ytCuesList = []; // [{ startTime, endTime, text }]
  let ytCuesLoading = false;
  let ytCuesLastAttempt = 0;
  const subCache = new Map(); // normalized EN -> TH
  const subInFlight = new Set();

  const subOverlay = document.createElement('div');
  subOverlay.id = 'mtt-sub-overlay';
  subOverlay.innerHTML = `
    <div id="mtt-sub-controls">
      <button id="mtt-sub-dec" title="ลดขนาดซับ (-)">A-</button>
      <span id="mtt-sub-size-lbl">28px</span>
      <button id="mtt-sub-inc" title="เพิ่มขนาดซับ (+)">A+</button>
      <button id="mtt-sub-reset-pos" title="รีเซ็ตตำแหน่งกลับกึ่งกลาง">↺</button>
      <span id="mtt-sub-prog" style="color:#34d399;margin-left:2px;"></span>
    </div>
    <div class="mtt-sub-th"></div>
    <div class="mtt-sub-en" style="display:none;"></div>
  `;
  document.body.appendChild(subOverlay);

  const subThEl = subOverlay.querySelector('.mtt-sub-th');
  const subEnEl = subOverlay.querySelector('.mtt-sub-en');
  const subSizeLbl = subOverlay.querySelector('#mtt-sub-size-lbl');
  const subProgEl = subOverlay.querySelector('#mtt-sub-prog');

  const subBadge = document.createElement('div');
  subBadge.id = 'mtt-sub-badge';
  document.body.appendChild(subBadge);
  let subBadgeHideTimer = null;
  let subBadgeDoneShownForKey = '';

  function updateSubBadge(text, isDone = false) {
    if (!subActive || !text) {
      subBadge.style.display = 'none';
      return;
    }
    const fsEl = document.fullscreenElement;
    const target = fsEl || document.body;
    if (subBadge.parentElement !== target) {
      target.appendChild(subBadge);
    }
    subBadge.style.top = fsEl ? '14px' : '64px';
    if (isDone) {
      const key = getSubCacheKey();
      if (subBadgeDoneShownForKey === key) return;
      subBadgeDoneShownForKey = key;
      subBadge.textContent = text;
      subBadge.style.color = '#34d399';
      subBadge.style.display = 'block';
      subBadge.style.opacity = '0.92';
      if (subBadgeHideTimer) clearTimeout(subBadgeHideTimer);
      subBadgeHideTimer = setTimeout(() => {
        subBadge.style.opacity = '0';
        setTimeout(() => {
          if (subBadge.style.opacity === '0') subBadge.style.display = 'none';
        }, 450);
      }, 4000);
    } else {
      subBadgeDoneShownForKey = '';
      if (subBadgeHideTimer) {
        clearTimeout(subBadgeHideTimer);
        subBadgeHideTimer = null;
      }
      subBadge.textContent = text;
      subBadge.style.color = '#e2e8f0';
      subBadge.style.display = 'block';
      subBadge.style.opacity = '0.88';
    }
  }
  let subFontSize = 28;
  let subCustomPos = null; // { leftPct, topPct }

  function getSubCacheKey() {
    const vid = getYouTubeVideoId();
    return vid ? `mtt_sub_${subEngine}_yt_${vid}` : `mtt_sub_${subEngine}_url_${location.origin}${location.pathname}`;
  }

  function loadSubSessionCache() {
    const key = getSubCacheKey();
    if (key === subCurrentCacheKey) return;
    subCurrentCacheKey = key;
    subCache.clear();
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const entries = JSON.parse(raw);
        if (Array.isArray(entries)) {
          for (const [k, v] of entries) {
            if (k && v) subCache.set(k, v);
          }
        }
      }
    } catch (_) {}
  }

  let subCacheSaveTimer = null;
  function scheduleSaveSubCache() {
    if (subCacheSaveTimer) return;
    subCacheSaveTimer = setTimeout(() => {
      subCacheSaveTimer = null;
      try {
        const key = getSubCacheKey();
        const entries = Array.from(subCache.entries()).slice(-1500);
        sessionStorage.setItem(key, JSON.stringify(entries));
      } catch (_) {}
    }, 1500);
  }

  function applySubFontSize(px, save = false) {
    subFontSize = Math.max(14, Math.min(64, Math.round(px)));
    subThEl.style.fontSize = `${subFontSize}px`;
    subEnEl.style.fontSize = `${Math.max(12, Math.round(subFontSize * 0.65))}px`;
    if (subSizeLbl) subSizeLbl.textContent = `${subFontSize}px`;
    if (save) {
      chrome.storage.local.set({ mttSubFontSize: subFontSize });
    }
  }

  chrome.storage.local.get(['mttSubFontSize', 'mttSubCustomPos', 'mttSubEngine'], (res) => {
    applySubFontSize(res?.mttSubFontSize || 28, false);
    if (res?.mttSubCustomPos && typeof res.mttSubCustomPos.leftPct === 'number') {
      subCustomPos = res.mttSubCustomPos;
    }
    if (res?.mttSubEngine === 'ai' || res?.mttSubEngine === 'fast') {
      subEngine = res.mttSubEngine;
    }
    if (el.subModeBtn) el.subModeBtn.textContent = subEngine === 'fast' ? '⚡ ไว' : '🤖 AI';
  });

  subOverlay.querySelector('#mtt-sub-dec')?.addEventListener('click', (e) => {
    e.stopPropagation();
    applySubFontSize(subFontSize - 4, true);
  });
  subOverlay.querySelector('#mtt-sub-inc')?.addEventListener('click', (e) => {
    e.stopPropagation();
    applySubFontSize(subFontSize + 4, true);
  });
  subOverlay.querySelector('#mtt-sub-reset-pos')?.addEventListener('click', (e) => {
    e.stopPropagation();
    subCustomPos = null;
    chrome.storage.local.remove('mttSubCustomPos');
    mountSubOverlay();
  });

  // Drag-to-move subtitle box
  let subDragState = null;
  subOverlay.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('button')) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = subOverlay.getBoundingClientRect();
    subDragState = {
      startX: e.clientX,
      startY: e.clientY,
      origCenterX: rect.left + rect.width / 2,
      origTop: rect.top
    };
    subOverlay.classList.add('dragging');
  });
  subOverlay.addEventListener('click', (e) => e.stopPropagation());

  window.addEventListener('mousemove', (e) => {
    if (!subDragState) return;
    const dx = e.clientX - subDragState.startX;
    const dy = e.clientY - subDragState.startY;
    const newCenterX = Math.max(40, Math.min(window.innerWidth - 40, subDragState.origCenterX + dx));
    const newTop = Math.max(10, Math.min(window.innerHeight - 40, subDragState.origTop + dy));
    subOverlay.style.left = `${Math.round(newCenterX)}px`;
    subOverlay.style.top = `${Math.round(newTop)}px`;
    subOverlay.style.bottom = '';
    subCustomPos = {
      leftPct: (newCenterX / window.innerWidth) * 100,
      topPct: (newTop / window.innerHeight) * 100
    };
  });

  window.addEventListener('mouseup', () => {
    if (!subDragState) return;
    subDragState = null;
    subOverlay.classList.remove('dragging');
    if (subCustomPos) {
      chrome.storage.local.set({ mttSubCustomPos: subCustomPos });
    }
  });

  document.getElementById('mtt-font-dec')?.addEventListener('click', () => {
    if (subActive) applySubFontSize(subFontSize - 4, true);
  });
  document.getElementById('mtt-font-inc')?.addEventListener('click', () => {
    if (subActive) applySubFontSize(subFontSize + 4, true);
  });

  document.addEventListener('keydown', (e) => {
    if (!subActive) return;
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.key === '+' || e.key === '=') {
      applySubFontSize(subFontSize + 4, true);
    } else if (e.key === '-' || e.key === '_') {
      applySubFontSize(subFontSize - 4, true);
    }
  });

  function mountSubOverlay(video) {
    const fsEl = document.fullscreenElement;
    const target = fsEl || document.body;
    if (subOverlay.parentElement !== target) {
      target.appendChild(subOverlay);
    }
    if (subBadge.parentElement !== target) {
      target.appendChild(subBadge);
    }
    if (subCustomPos) {
      subOverlay.style.left = `${subCustomPos.leftPct}%`;
      subOverlay.style.top = `${subCustomPos.topPct}%`;
      subOverlay.style.bottom = '';
      subOverlay.style.maxWidth = '82vw';
      return;
    }
    if (fsEl) {
      subOverlay.style.left = '50%';
      subOverlay.style.bottom = '72px';
      subOverlay.style.top = '';
      subOverlay.style.maxWidth = '82vw';
      return;
    }
    const v = video || getActiveVideo();
    if (v) {
      const rect = v.getBoundingClientRect();
      if (rect.width > 100 && rect.height > 100) {
        const centerX = rect.left + rect.width / 2;
        const bottomOffset = Math.max(16, window.innerHeight - rect.bottom + 54);
        subOverlay.style.left = `${Math.round(centerX)}px`;
        subOverlay.style.bottom = `${Math.round(bottomOffset)}px`;
        subOverlay.style.top = '';
        subOverlay.style.maxWidth = `${Math.round(rect.width * 0.88)}px`;
        return;
      }
    }
    subOverlay.style.left = '50%';
    subOverlay.style.bottom = '84px';
    subOverlay.style.maxWidth = '82vw';
  }
  function syncFloatingBarFullscreen() {
    if (document.fullscreenElement) {
      root.dataset.prevDisplay = root.style.display || 'flex';
      root.style.display = 'none';
    } else if (root.dataset.prevDisplay !== undefined) {
      root.style.display = root.dataset.prevDisplay;
      delete root.dataset.prevDisplay;
    }
  }
  document.addEventListener('fullscreenchange', () => {
    syncFloatingBarFullscreen();
    mountSubOverlay();
  });
  window.addEventListener('scroll', () => { if (subActive) mountSubOverlay(); }, { passive: true });
  window.addEventListener('resize', () => { if (subActive) mountSubOverlay(); }, { passive: true });

  function normCueText(raw) {
    return String(raw || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\[(?:Music|Applause|Laughter)\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function decodeHtmlEntities(str) {
    const tmp = document.createElement('textarea');
    tmp.innerHTML = String(str || '');
    return tmp.value;
  }

  function findAllVideos(rootNode = document) {
    const out = [];
    const walk = (node) => {
      if (!node) return;
      if (node.querySelectorAll) {
        for (const v of node.querySelectorAll('video')) out.push(v);
        for (const elNode of node.querySelectorAll('*')) {
          if (elNode.shadowRoot) walk(elNode.shadowRoot);
        }
      }
    };
    walk(rootNode);
    return out;
  }

  function getActiveVideo() {
    const videos = findAllVideos(document);
    if (!videos.length) return null;
    return (
      videos.find((v) => !v.paused && v.readyState >= 2) ||
      videos.find((v) => v.textTracks && v.textTracks.length > 0) ||
      videos[0]
    );
  }

  function attachVideoSeekListener(video) {
    if (!video || subAttachedVideo === video) return;
    subAttachedVideo = video;
    video.addEventListener('seeked', () => {
      if (subActive) tickSubtitles();
    });
  }

  function getYouTubeVideoId() {
    if (!/youtube\.com$/i.test(location.hostname)) return '';
    return new URLSearchParams(location.search).get('v') || '';
  }

  function parseYouTubeTimedText(rawText) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) return [];
    const rawCues = [];

    if (trimmed.startsWith('{')) {
      // json3 format
      try {
        const json = JSON.parse(trimmed);
        for (const ev of json.events || []) {
          if (ev.aAppend === 1 || !Array.isArray(ev.segs)) continue;
          const text = normCueText(ev.segs.map((s) => s.utf8 || '').join(''));
          if (!text) continue;
          const startTime = (ev.tStartMs || 0) / 1000;
          const dur = Math.max(900, ev.dDurationMs || 2500) / 1000;
          rawCues.push({ startTime, endTime: startTime + dur, text });
        }
      } catch (_) {}
    } else if (trimmed.startsWith('<')) {
      // srv1 (<text start dur>) or srv3 (<p t d>) XML format
      const doc = new DOMParser().parseFromString(trimmed, 'text/xml');
      const textNodes = Array.from(doc.querySelectorAll('text'));
      if (textNodes.length > 0) {
        for (const n of textNodes) {
          const startTime = parseFloat(n.getAttribute('start') || '0');
          const dur = parseFloat(n.getAttribute('dur') || '2.5');
          const text = normCueText(decodeHtmlEntities(n.textContent || ''));
          if (!text) continue;
          rawCues.push({ startTime, endTime: startTime + dur, text });
        }
      } else {
        const pNodes = Array.from(doc.querySelectorAll('p'));
        for (const n of pNodes) {
          const startTime = parseFloat(n.getAttribute('t') || '0') / 1000;
          const dur = parseFloat(n.getAttribute('d') || '2500') / 1000;
          const text = normCueText(decodeHtmlEntities(n.textContent || ''));
          if (!text) continue;
          rawCues.push({ startTime, endTime: startTime + dur, text });
        }
      }
    }

    if (!rawCues.length) return [];

    // Sort by startTime & merge tiny choppy auto-caption fragments into smooth natural cues
    rawCues.sort((a, b) => a.startTime - b.startTime);
    const merged = [];
    for (const c of rawCues) {
      const prev = merged[merged.length - 1];
      if (
        prev &&
        c.startTime - prev.endTime < 0.45 &&
        c.endTime - prev.startTime <= 4.2 &&
        prev.text.length < 48 &&
        prev.text.length + c.text.length <= 92 &&
        !/[.!?]["']?$/.test(prev.text)
      ) {
        prev.text = `${prev.text} ${c.text}`;
        prev.endTime = Math.max(prev.endTime, c.endTime);
      } else {
        merged.push({ ...c });
      }
    }

    // Strictly clamp endTime <= next cue's startTime so cues NEVER overlap
    for (let i = 0; i < merged.length - 1; i++) {
      if (merged[i].endTime > merged[i + 1].startTime) {
        merged[i].endTime = merged[i + 1].startTime;
      }
    }
    return merged;
  }

  function findLiveYouTubeTimedTextUrl(vid) {
    try {
      const entries = performance.getEntriesByType('resource') || [];
      for (let i = entries.length - 1; i >= 0; i--) {
        const name = entries[i].name || '';
        if (name.includes('/api/timedtext') && name.includes(`v=${vid}`)) {
          return name;
        }
      }
    } catch (_) {}
    return '';
  }

  function extractJsonArrayAfter(str, keyToken) {
    const keyIdx = str.indexOf(keyToken);
    if (keyIdx < 0) return null;
    const start = str.indexOf('[', keyIdx + keyToken.length);
    if (start < 0) return null;
    let depth = 0;
    let inStr = false;
    let escaped = false;
    for (let i = start; i < str.length; i++) {
      const ch = str[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === '"') inStr = true;
        else if (ch === '[') depth++;
        else if (ch === ']') {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(str.slice(start, i + 1));
            } catch (_) {
              return null;
            }
          }
        }
      }
    }
    return null;
  }

  async function ensureYouTubeCues() {
    const vid = getYouTubeVideoId();
    if (!vid) return [];
    if (ytCuesVideoId === vid && ytCuesList.length > 0) return ytCuesList;
    if (ytCuesLoading) return ytCuesList;
    if (Date.now() - ytCuesLastAttempt < 2500) return ytCuesList;

    ytCuesLoading = true;
    ytCuesLastAttempt = Date.now();
    try {
      let cues = [];

      // Method 1 (Best): Reuse YouTube player's OWN live /api/timedtext URL (already has valid pot token!)
      const liveUrl = findLiveYouTubeTimedTextUrl(vid);
      if (liveUrl) {
        try {
          const uEn = new URL(liveUrl);
          uEn.searchParams.delete('tlang');
          const uTh = new URL(uEn.toString());
          uTh.searchParams.set('tlang', 'th');
          const [enRes, thRes] = await Promise.all([
            fetch(uEn.toString(), { credentials: 'include' }),
            subEngine === 'fast' ? fetch(uTh.toString(), { credentials: 'include' }).catch(() => null) : Promise.resolve(null)
          ]);
          if (enRes.ok) {
            cues = parseYouTubeTimedText(await enRes.text());
          }
          // Instant YouTube Native Thai: 100% of the entire video translated in ~0.2s!
          if (subEngine === 'fast' && thRes && thRes.ok) {
            const thCues = parseYouTubeTimedText(await thRes.text());
            if (thCues.length > 0 && cues.length > 0) {
              let j = 0;
              for (const c of cues) {
                while (j + 1 < thCues.length && Math.abs(thCues[j + 1].startTime - c.startTime) <= Math.abs(thCues[j].startTime - c.startTime)) {
                  j++;
                }
                if (Math.abs(thCues[j].startTime - c.startTime) <= 1.8 && thCues[j].text) {
                  subCache.set(c.text, thCues[j].text);
                }
              }
              scheduleSaveSubCache();
            } else if (thCues.length > 0 && !cues.length) {
              cues = thCues;
              for (const c of cues) subCache.set(c.text, c.text);
              scheduleSaveSubCache();
            }
          }
        } catch (_) {}
      }

      // Method 2 (Fallback): Fetch watch page & extract full balanced captionTracks JSON array
      if (!cues.length) {
        const res = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`, { credentials: 'include' });
        const html = await res.text();
        const tracks = extractJsonArrayAfter(html, '"captionTracks":');
        if (Array.isArray(tracks) && tracks.length) {
          const chosen =
            tracks.find((t) => /^en/i.test(t.languageCode || '') && t.kind !== 'asr') ||
            tracks.find((t) => /^en/i.test(t.languageCode || '')) ||
            tracks[0];
          if (chosen?.baseUrl) {
            const cleanBase = chosen.baseUrl.replace(/&fmt=[^&]+/g, '');
            const sep = cleanBase.includes('?') ? '&' : '?';
            for (const fmt of ['srv1', 'json3']) {
              try {
                const ttRes = await fetch(`${cleanBase}${sep}fmt=${fmt}`, { credentials: 'include' });
                if (ttRes.ok) {
                  cues = parseYouTubeTimedText(await ttRes.text());
                  if (cues.length) {
                    if (subEngine === 'fast') {
                      // Also try instant YouTube native tlang=th
                      try {
                        const thRes = await fetch(`${cleanBase}${sep}fmt=${fmt}&tlang=th`, { credentials: 'include' });
                        if (thRes.ok) {
                          const thCues = parseYouTubeTimedText(await thRes.text());
                          if (thCues.length > 0) {
                            let j = 0;
                            for (const c of cues) {
                              while (j + 1 < thCues.length && Math.abs(thCues[j + 1].startTime - c.startTime) <= Math.abs(thCues[j].startTime - c.startTime)) j++;
                              if (Math.abs(thCues[j].startTime - c.startTime) <= 1.8 && thCues[j].text) {
                                subCache.set(c.text, thCues[j].text);
                              }
                            }
                            scheduleSaveSubCache();
                          }
                        }
                      } catch (_) {}
                    }
                    break;
                  }
                }
              } catch (_) {}
            }
          }
        }
      }

      if (cues.length > 0) {
        ytCuesVideoId = vid;
        ytCuesList = cues;
        setStatus(`โหลดซับ YouTube สำเร็จ (${cues.length} ประโยค) — กำลังแปลล่วงหน้า...`);
      }
      return cues;
    } catch (_) {
      return [];
    } finally {
      ytCuesLoading = false;
    }
  }

  function getTrackAndCues(video) {
    if (!video || !video.textTracks || !video.textTracks.length) return null;
    const tracks = Array.from(video.textTracks);
    let track = tracks.find((t) => t.mode === 'showing') || tracks.find((t) => t.mode === 'hidden');
    if (!track) {
      track =
        tracks.find((t) => (t.kind === 'captions' || t.kind === 'subtitles') && /^en/i.test(t.language || '')) ||
        tracks.find((t) => t.kind === 'captions' || t.kind === 'subtitles') ||
        tracks[0];
      if (track && track.mode === 'disabled') {
        try {
          track.mode = 'hidden';
        } catch (_) {}
      }
    }
    return track || null;
  }

  function getUnifiedTimedCues(video) {
    if (video) {
      const track = getTrackAndCues(video);
      if (track && track.cues && track.cues.length > 0) {
        return Array.from(track.cues)
          .map((c) => ({ startTime: c.startTime, endTime: c.endTime, text: normCueText(c.text) }))
          .filter((c) => c.text);
      }
    }
    const vid = getYouTubeVideoId();
    if (vid && ytCuesVideoId === vid && ytCuesList.length > 0) {
      return ytCuesList;
    }
    return [];
  }

  function findCueIndexAtTime(cues, now) {
    // Binary search for exact active cue at `now`
    let lo = 0;
    let hi = cues.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const c = cues[mid];
      if (now < c.startTime) {
        hi = mid - 1;
      } else if (now > c.endTime) {
        lo = mid + 1;
      } else {
        return mid;
      }
    }
    return -1;
  }

  function scrapeDomCaption() {
    const ytSegs = Array.from(document.querySelectorAll('.ytp-caption-segment'));
    if (ytSegs.length) {
      const ytText = normCueText(ytSegs.map((n) => n.textContent || '').join(' '));
      if (ytText) return ytText;
    }

    const selectors = [
      '.vjs-text-track-cue',
      '.vjs-text-track-display',
      '[data-testid*="caption"]',
      '[class*="caption-text"]',
      '[class*="Caption"]',
      '[class*="subtitle"]',
      '[class*="Subtitle"]'
    ];
    for (const sel of selectors) {
      const nodes = Array.from(document.querySelectorAll(sel)).filter((n) => {
        if (n.closest('#mtt-floating-root') || n.closest('#mtt-sub-overlay')) return false;
        const rect = n.getBoundingClientRect();
        const txt = (n.textContent || '').trim();
        return rect.width > 10 && rect.height > 8 && txt.length > 0;
      });
      if (nodes.length) {
        const text = normCueText(nodes.map((n) => n.textContent || '').join(' '));
        if (text && !/^closed captions|off|english/i.test(text)) return text;
      }
    }
    return '';
  }

  function getSubPayloadBase() {
    const provider = el.provider?.value || 'gemini';
    const rawTone = el.tone?.value || 'natural';
    const tone = rawTone === 'custom' ? (el.customTone?.value?.trim() || 'natural') : rawTone;
    return {
      provider,
      apiKey: el.apiKey?.value?.trim() || '',
      model: el.model?.value || 'gemini-2.5-flash',
      groqApiKey: el.groqKey?.value?.trim() || '',
      groqModel: el.groqModel?.value || 'llama-3.3-70b-versatile',
      openrouterApiKey: el.orKey?.value?.trim() || '',
      openrouterModel: el.orModel?.value || 'openrouter/free',
      ollamaUrl: 'http://127.0.0.1:11434',
      ollamaModel: el.ollamaModel?.value || 'qwen3.5:4b',
      opencodeUrl: el.opencodeUrl?.value?.trim() || '',
      opencodePassword: el.opencodePass?.value?.trim() || '',
      opencodeModel: el.opencodeModel?.value || '',
      extraContext: document.title,
      tone,
      glossary: el.glossary?.value?.trim() || ''
    };
  }

  async function requestSubTranslations(texts, isPriority = false) {
    const unique = texts.filter((t) => t && !subCache.has(t) && !subInFlight.has(t));
    if (!unique.length) return;
    if (isPriority && subPriorityBusy) return;
    if (!isPriority && subBulkBusy) return;

    if (isPriority) subPriorityBusy = true;
    else subBulkBusy = true;

    unique.forEach((t) => subInFlight.add(t));
    try {
      const lines = unique.map((text, idx) => ({ id: idx + 1, text }));
      const res =
        subEngine === 'fast'
          ? await sendMsg({ type: 'TRANSLATE_SUBTITLE_FAST', payload: { lines } })
          : await sendMsg({ type: 'TRANSLATE_SUBTITLE_LINES', payload: { ...getSubPayloadBase(), lines } });
      if (res.ok && Array.isArray(res.data?.translations)) {
        let latestTh = '';
        let latestSrc = '';
        for (const item of res.data.translations) {
          const src = lines[item.id - 1]?.text;
          if (src && item.thai) {
            const cleanTh = item.thai.trim();
            subCache.set(src, cleanTh);
            latestTh = cleanTh;
            latestSrc = src;
          }
        }
        scheduleSaveSubCache();
        if (subActive && subLastText) {
          if (subCache.has(subLastText)) {
            renderSubOverlay(subLastText, false);
          } else if (isPriority && latestTh && subLastText.startsWith(latestSrc.slice(0, 12))) {
            // Only reuse for rolling DOM captions that extend the same line
            subLastShownTh = latestTh;
            subLastShownEn = subLastText;
            renderSubOverlay(subLastText, true, latestTh);
          }
        }
      } else if (!res.ok) {
        setStatus(`ซับไทยผิดพลาด: ${res.error || 'ไม่ทราบสาเหตุ'}`);
      }
    } finally {
      unique.forEach((t) => subInFlight.delete(t));
      if (isPriority) subPriorityBusy = false;
      else subBulkBusy = false;
    }
  }

  function renderSubOverlay(enText, isRollingDom = false, overrideTh = '') {
    if (!subActive || !enText) {
      subOverlay.style.display = 'none';
      return;
    }
    mountSubOverlay();
    const thText = overrideTh || subCache.get(enText);
    if (thText) {
      subLastShownTh = thText;
      subLastShownEn = enText;
      subThEl.textContent = thText;
      subOverlay.style.display = 'flex';
    } else if (isRollingDom && subLastShownTh && subLastShownEn && enText.startsWith(subLastShownEn.slice(0, 10))) {
      // Smooth continuation while rolling DOM caption adds a few more words
      subThEl.textContent = subLastShownTh;
      subOverlay.style.display = 'flex';
    } else {
      // Brand new untranslated cue: show clean loading indicator (never show stale old sentence!)
      subThEl.textContent = '...';
      subOverlay.style.display = 'flex';
    }

    if (subDualMode) {
      subEnEl.textContent = enText;
      subEnEl.style.display = 'block';
    } else {
      subEnEl.style.display = 'none';
    }
  }

  function tickSubtitles() {
    if (!subActive) return;
    loadSubSessionCache();

    const video = getActiveVideo();
    if (video) attachVideoSeekListener(video);

    // On YouTube, reset cues if user navigated to another video (SPA)
    const vid = getYouTubeVideoId();
    if (vid && ytCuesVideoId !== vid) {
      ytCuesList = [];
      ensureYouTubeCues();
    }

    const timedCues = getUnifiedTimedCues(video);
    const hasTimedCues = timedCues.length > 0;
    let currentEn = '';
    let nextEn = '';

    if (hasTimedCues && video) {
      const now = video.currentTime || 0;
      const idx = findCueIndexAtTime(timedCues, now);
      if (idx >= 0) {
        currentEn = timedCues[idx].text;
        if (idx + 1 < timedCues.length) {
          nextEn = timedCues[idx + 1].text;
        }
      }
    }

    // ONLY fall back to DOM scraping if we do NOT have a full timed cue list
    const isDomFallback = !hasTimedCues;
    if (isDomFallback) {
      currentEn = scrapeDomCaption();
    }

    if (currentEn) {
      if (currentEn !== subLastText) {
        subLastText = currentEn;
        if (isDomFallback) {
          subDomDebounceAt = Date.now() + 280;
        }
      }
      renderSubOverlay(currentEn, isDomFallback);

      // Priority Fast-Lane: immediately translate [current, next] if current is missing (e.g. after Skip)
      const readyToFire = !isDomFallback || Date.now() >= subDomDebounceAt || currentEn.length >= 45;
      if (readyToFire && !subCache.has(currentEn) && !subInFlight.has(currentEn) && !subPriorityBusy) {
        const urgent = [currentEn];
        if (nextEn && !subCache.has(nextEn) && !subInFlight.has(nextEn)) {
          urgent.push(nextEn);
        }
        requestSubTranslations(urgent, true);
      }
    } else {
      subLastText = '';
      subOverlay.style.display = 'none';
    }
  }

  async function runFullVideoPretranslate() {
    if (subBulkRunning) return;
    subBulkRunning = true;
    try {
      while (subActive) {
        loadSubSessionCache();
        const video = getActiveVideo();
        let allCues = getUnifiedTimedCues(video);
        if (!allCues.length && getYouTubeVideoId()) {
          allCues = await ensureYouTubeCues();
        }
        if (!allCues.length) {
          if (subProgEl) subProgEl.textContent = '';
          await sleep(1000);
          continue;
        }

        const now = video ? (video.currentTime || 0) : 0;
        // Order: from current timestamp forward first (so upcoming speech is ALWAYS ready ahead of time), then wrap around from 0:00
        let startIdx = allCues.findIndex((c) => c.endTime >= now);
        if (startIdx < 0) startIdx = 0;
        const ordered = [...allCues.slice(startIdx), ...allCues.slice(0, startIdx)];

        const uniqueAll = [];
        const seen = new Set();
        for (const c of ordered) {
          const t = c.text;
          if (t && !seen.has(t)) {
            seen.add(t);
            uniqueAll.push(t);
          }
        }

        const total = uniqueAll.length;
        const untranslated = uniqueAll.filter((t) => !subCache.has(t) && !subInFlight.has(t));
        const doneCount = total - untranslated.length;
        const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

        if (subProgEl) subProgEl.textContent = `${pct}%`;

        if (total > 0 && untranslated.length === 0) {
          setStatus(`ซับไทย: แปลครบทั้งคลิปแล้ว! (${total}/${total}) — กด Skip ได้ทันที`);
          updateSubBadge(`✅ แปลซับไทยครบทั้งคลิปแล้ว ${total}/${total} (100%)`, true);
          await sleep(3000);
          continue;
        }

        if (total > 0) {
          const modeTag = subEngine === 'fast' ? '⚡' : '🤖';
          setStatus(`ซับไทย: แปลล่วงหน้า ${doneCount}/${total} (${pct}%)...`);
          updateSubBadge(`${modeTag} กำลังแปลล่วงหน้า ${doneCount}/${total} (${pct}%)`, false);
        }

        // Yield cleanly to Priority Fast-Lane whenever user skips to an untranslated spot
        if (subPriorityBusy) {
          await sleep(200);
          continue;
        }

        // Fast mode: 25 lines per batch (~0.8s per batch = 1hr video done in ~15s!)
        // AI mode: 8 lines per batch for high-quality contextual Thai
        const batchSize = subEngine === 'fast' ? 25 : 8;
        const batch = untranslated.slice(0, batchSize);
        if (batch.length > 0 && !subBulkBusy) {
          await requestSubTranslations(batch, false);
        }
        await sleep(subEngine === 'fast' ? 80 : 150);
      }
    } finally {
      subBulkRunning = false;
    }
  }

  function startSubtitles() {
    subActive = true;
    subLastText = '';
    subLastShownTh = '';
    subLastShownEn = '';
    loadSubSessionCache();
    document.documentElement.classList.add('mtt-hide-native-subs');
    // Auto-enable YouTube CC (or quick off->on toggle if already on without a live timedtext entry) so YouTube fetches /api/timedtext with valid pot token!
    const ytVid = getYouTubeVideoId();
    const ytCcBtnOff = document.querySelector('.ytp-subtitles-button[aria-pressed="false"]');
    const ytCcBtnOn = document.querySelector('.ytp-subtitles-button[aria-pressed="true"]');
    if (ytCcBtnOff) {
      try { ytCcBtnOff.click(); } catch (_) {}
    } else if (ytVid && ytCcBtnOn && !findLiveYouTubeTimedTextUrl(ytVid)) {
      try {
        ytCcBtnOn.click();
        setTimeout(() => { try { ytCcBtnOn.click(); } catch (_) {} }, 120);
      } catch (_) {}
    }
    el.subBtn.textContent = 'ปิดซับไทย';
    el.subBtn.classList.remove('mtt-btn-purple');
    el.subBtn.classList.add('mtt-btn-green');
    if (el.subModeBtn) {
      el.subModeBtn.textContent = subEngine === 'fast' ? '⚡ ไว' : '🤖 AI';
      el.subModeBtn.style.display = '';
    }
    el.subDualBtn.style.display = '';
    setStatus(subEngine === 'fast' ? 'เปิดซับไทยโหมดไว ⚡ (เร็วเท่า YouTube)' : 'เปิดซับไทยโหมด AI 🤖');
    if (subPollTimer) clearInterval(subPollTimer);
    subPollTimer = setInterval(tickSubtitles, 150);
    tickSubtitles();
    runFullVideoPretranslate();
  }

  function stopSubtitles() {
    subActive = false;
    document.documentElement.classList.remove('mtt-hide-native-subs');
    if (subPollTimer) {
      clearInterval(subPollTimer);
      subPollTimer = null;
    }
    subOverlay.style.display = 'none';
    subBadge.style.display = 'none';
    subBadgeDoneShownForKey = '';
    el.subBtn.textContent = 'ซับไทย';
    el.subBtn.classList.remove('mtt-btn-green');
    el.subBtn.classList.add('mtt-btn-purple');
    if (el.subModeBtn) el.subModeBtn.style.display = 'none';
    el.subDualBtn.style.display = 'none';
    setStatus('ปิดระบบซับไทยแล้ว');
  }

  el.subBtn?.addEventListener('click', () => {
    if (subActive) stopSubtitles();
    else startSubtitles();
  });

  el.subModeBtn?.addEventListener('click', () => {
    subEngine = subEngine === 'fast' ? 'ai' : 'fast';
    chrome.storage.local.set({ mttSubEngine: subEngine });
    el.subModeBtn.textContent = subEngine === 'fast' ? '⚡ ไว' : '🤖 AI';
    subCurrentCacheKey = '';
    ytCuesVideoId = '';
    ytCuesList = [];
    ytCuesLastAttempt = 0;
    loadSubSessionCache();
    setStatus(subEngine === 'fast' ? 'สลับเป็นโหมดไว ⚡ (เร็วเท่า YouTube)' : 'สลับเป็นโหมด AI 🤖 (แปลสละสลวย)');
    if (subActive) tickSubtitles();
  });

  el.subDualBtn?.addEventListener('click', () => {
    subDualMode = !subDualMode;
    el.subDualBtn.textContent = subDualMode ? 'ไทยล้วน' : '2 ภาษา';
    if (subActive && subLastText) renderSubOverlay(subLastText, false);
  });
})();
