// ==UserScript==
// @name         Manga & Video Thai Translator (iOS Safari)
// @namespace    mtt-ios-safari
// @version      1.1.0
// @description  แปลภาพการ์ตูน มังงะ มังฮวา และซับไทยวิดีโอ (YouTube / Patreon) บน iOS Safari (รองรับโหมด 24 ชม. ฟรีไม่ใช้คอม: Cloud OCR + Groq/OpenRouter/Gemini และโหมดเชื่อมคอม)
// @match        *://*/*
// @grant        GM.xmlHttpRequest
// @grant        GM_xmlhttpRequest
// @grant        GM.getValue
// @grant        GM_getValue
// @grant        GM.setValue
// @grant        GM_setValue
// @connect      *
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';
  if (window.top !== window.self) return;
  if (document.getElementById('mtt-ios-root')) return;

  const DEFAULT_PC_URL = 'http://192.168.1.13:8765';
  const DEFAULT_CLOUD_URL = '';
  const FOREIGN_SCRIPT_RE = /[^\u0E00-\u0E7F\u0000-\u007F\u2000-\u206F]/;
  const FOREIGN_SCRIPT_GLOBAL_RE = /[^\u0E00-\u0E7F\u0000-\u007F\u2000-\u206F]+/g;

  const thaiSegmenter =
    typeof Intl !== 'undefined' && Intl.Segmenter
      ? new Intl.Segmenter('th', { granularity: 'word' })
      : null;

  // ---------- Storage Helpers (GM_getValue/setValue + localStorage fallback) ----------
  async function getStore(key, fallback) {
    try {
      if (typeof GM !== 'undefined' && GM.getValue) {
        const v = await GM.getValue(key, undefined);
        if (v !== undefined) return v;
      } else if (typeof GM_getValue === 'function') {
        const v = GM_getValue(key, undefined);
        if (v !== undefined) return v;
      }
    } catch (_) {}
    try {
      const raw = localStorage.getItem('mtt_ios_' + key);
      if (raw !== null) return JSON.parse(raw);
    } catch (_) {}
    return fallback;
  }

  async function setStore(key, val) {
    try {
      if (typeof GM !== 'undefined' && GM.setValue) {
        await GM.setValue(key, val);
      } else if (typeof GM_setValue === 'function') {
        GM_setValue(key, val);
      }
    } catch (_) {}
    try {
      localStorage.setItem('mtt_ios_' + key, JSON.stringify(val));
    } catch (_) {}
  }

  // ---------- Cross-Origin HTTP Helper (GM_xmlhttpRequest + fetch fallback) ----------
  function gmRequest({ url, method = 'GET', headers = {}, data = null, responseType = 'text', timeout = 45000 }) {
    const gmFn =
      (typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function' && GM.xmlHttpRequest) ||
      (typeof GM_xmlhttpRequest === 'function' && GM_xmlhttpRequest) ||
      null;

    if (gmFn) {
      return new Promise((resolve, reject) => {
        let settled = false;
        const guard = setTimeout(() => {
          if (!settled) {
            settled = true;
            reject(new Error('หมดเวลาเชื่อมต่อ (Timeout)'));
          }
        }, timeout + 1500);
        try {
          gmFn({
            method,
            url,
            headers,
            data,
            responseType,
            timeout,
            onload: (res) => {
              if (settled) return;
              settled = true;
              clearTimeout(guard);
              resolve({
                ok: res.status >= 200 && res.status < 300,
                status: res.status,
                responseText: res.responseText,
                response: res.response
              });
            },
            onerror: () => {
              if (settled) return;
              settled = true;
              clearTimeout(guard);
              reject(new Error('เชื่อมต่อไม่สำเร็จ (เช็ก Wi-Fi / ปิด WARP บนคอม)'));
            },
            ontimeout: () => {
              if (settled) return;
              settled = true;
              clearTimeout(guard);
              reject(new Error('หมดเวลาเชื่อมต่อ (Timeout)'));
            }
          });
        } catch (e) {
          if (!settled) {
            settled = true;
            clearTimeout(guard);
            reject(e);
          }
        }
      });
    }

    return fetch(url, {
      method,
      headers,
      body: data || undefined
    }).then(async (res) => {
      if (responseType === 'blob') {
        const blob = await res.blob();
        return { ok: res.ok, status: res.status, response: blob, responseText: '' };
      }
      const text = await res.text();
      return { ok: res.ok, status: res.status, responseText: text, response: text };
    });
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onloadend = () => resolve(String(r.result || '').split(',')[1] || '');
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('โหลดรูปไม่สำเร็จ'));
      img.src = src;
    });
  }

  // ---------- State ----------
  const cfg = {
    provider: DEFAULT_CLOUD_URL ? 'groq' : 'gemini', // 'groq' | 'openrouter' | 'gemini' | 'pc'
    apiKey: '',
    geminiModel: 'gemini-flash-latest',
    cloudUrl: DEFAULT_CLOUD_URL,
    groqApiKey: '',
    groqModel: 'llama-3.3-70b-versatile',
    openrouterApiKey: '',
    openrouterModel: 'openrouter/free',
    pcUrl: DEFAULT_PC_URL,
    pcProvider: 'opencode', // 'opencode' | 'ollama'
    pcModel: 'opencode-go/deepseek-v4.1-flash',
    tone: 'natural',
    glossary: '',
    fontScale: 100,
    subEngine: 'fast', // 'fast' | 'ai'
    subFontSize: 22,
    subDual: false,
    subCustomPos: null
  };

  let isMangaRunning = false;
  let shouldStopManga = false;
  let showOriginal = false;
  const pageCache = new Map();

  // ---------- Styles ----------
  const style = document.createElement('style');
  style.textContent = `
    #mtt-ios-root {
      position: fixed;
      right: 10px;
      bottom: max(76px, calc(env(safe-area-inset-bottom, 20px) + 56px));
      z-index: 2147483647;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 6px;
      font-family: -apple-system, 'Sarabun', 'Noto Sans Thai', sans-serif;
      font-size: 13px;
      color: #f1f5f9;
      -webkit-tap-highlight-color: transparent;
    }
    #mtt-ios-fab {
      width: 42px;
      height: 42px;
      border-radius: 999px;
      border: 1.5px solid rgba(255,255,255,0.28);
      background: linear-gradient(135deg, #7c5cff, #e11d48);
      color: #fff;
      font-weight: 800;
      font-size: 12px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.45);
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      user-select: none;
      opacity: 0.9;
    }
    #mtt-ios-mini {
      display: none;
      align-items: center;
      gap: 6px;
      background: rgba(16, 18, 26, 0.92);
      border: 1px solid rgba(255,255,255,0.18);
      border-radius: 999px;
      padding: 5px 10px;
      font-size: 11px;
      color: #e2e8f0;
      box-shadow: 0 4px 14px rgba(0,0,0,0.45);
    }
    #mtt-ios-panel {
      display: none;
      flex-direction: column;
      gap: 7px;
      width: min(296px, calc(100vw - 20px));
      max-height: 70vh;
      overflow-y: auto;
      background: rgba(16, 18, 26, 0.96);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1px solid rgba(255,255,255,0.16);
      border-radius: 14px;
      padding: 9px;
      box-shadow: 0 12px 34px rgba(0,0,0,0.6);
    }
    .mtt-ios-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    #mtt-ios-close {
      border: none;
      background: #334155;
      color: #fff;
      width: 26px;
      height: 26px;
      border-radius: 999px;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
      flex: 0 0 26px;
    }
    .mtt-ios-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }
    .mtt-ios-btn {
      flex: 1 1 auto;
      border: none;
      border-radius: 9px;
      padding: 8px 10px;
      font-size: 12px;
      font-weight: 700;
      color: #f8fafc;
      background: #272b3b;
      cursor: pointer;
      text-align: center;
      white-space: nowrap;
    }
    .mtt-ios-btn:active { transform: scale(0.97); }
    .mtt-ios-btn-red { background: #e11d48; }
    .mtt-ios-btn-purple { background: #7c5cff; }
    .mtt-ios-btn-green { background: #10b981; }
    #mtt-ios-status {
      font-size: 11px;
      color: #cbd5e1;
      background: rgba(255,255,255,0.06);
      border-radius: 8px;
      padding: 6px 8px;
      display: none;
      line-height: 1.35;
    }
    #mtt-ios-settings {
      display: none;
      flex-direction: column;
      gap: 7px;
      border-top: 1px solid rgba(255,255,255,0.12);
      padding-top: 8px;
      max-height: 50vh;
      overflow-y: auto;
    }
    #mtt-ios-settings label {
      display: flex;
      flex-direction: column;
      gap: 3px;
      font-size: 11px;
      color: #94a3b8;
    }
    #mtt-ios-settings input,
    #mtt-ios-settings select,
    #mtt-ios-settings textarea {
      background: #0b0d14;
      border: 1px solid #334155;
      color: #f8fafc;
      border-radius: 7px;
      padding: 7px 8px;
      font-size: 13px;
      width: 100%;
      box-sizing: border-box;
      font-family: inherit;
    }
    #mtt-ios-sub-overlay {
      position: fixed;
      left: 50%;
      bottom: 84px;
      transform: translateX(-50%);
      z-index: 2147483645;
      max-width: 92vw;
      display: none;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      text-align: center;
      font-family: -apple-system, 'Sarabun', 'Noto Sans Thai', sans-serif;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
    }
    #mtt-ios-sub-overlay .mtt-sub-th {
      background: rgba(10, 12, 18, 0.85);
      color: #fff;
      padding: 6px 12px;
      border-radius: 8px;
      font-weight: 700;
      line-height: 1.38;
      text-shadow: 0 2px 5px rgba(0,0,0,0.95);
      white-space: pre-wrap;
    }
    #mtt-ios-sub-overlay .mtt-sub-en {
      background: rgba(10, 12, 18, 0.72);
      color: #cbd5e1;
      padding: 3px 9px;
      border-radius: 6px;
      font-weight: 500;
      line-height: 1.3;
      white-space: pre-wrap;
    }
    #mtt-ios-sub-badge {
      position: fixed;
      top: 56px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 2147483645;
      background: rgba(15, 18, 26, 0.82);
      border: 1px solid rgba(255,255,255,0.16);
      color: #e2e8f0;
      font-family: -apple-system, 'Sarabun', 'Noto Sans Thai', sans-serif;
      font-size: 11px;
      font-weight: 600;
      padding: 3px 10px;
      border-radius: 999px;
      pointer-events: none;
      display: none;
      white-space: nowrap;
    }
    html.mtt-ios-hide-native-subs video::cue {
      opacity: 0 !important;
      color: transparent !important;
      background: transparent !important;
      text-shadow: none !important;
    }
    html.mtt-ios-hide-native-subs .vjs-text-track-display,
    html.mtt-ios-hide-native-subs .ytp-caption-window-container {
      opacity: 0 !important;
      pointer-events: none !important;
    }
  `;
  document.head.appendChild(style);

  // ---------- UI ----------
  const root = document.createElement('div');
  root.id = 'mtt-ios-root';
  root.innerHTML = `
    <div id="mtt-ios-panel">
      <div class="mtt-ios-head">
        <div id="mtt-ios-status" style="flex:1;display:block;">พร้อมใช้งาน (v1.0.5)</div>
        <button id="mtt-ios-close" title="พับเมนู">✕</button>
      </div>
      <div class="mtt-ios-row">
        <button id="mtt-i-all" class="mtt-ios-btn mtt-ios-btn-red">แปลภาพทั้งตอน</button>
        <button id="mtt-i-cur" class="mtt-ios-btn">รีหน้านี้</button>
        <button id="mtt-i-stop" class="mtt-ios-btn mtt-ios-btn-red" style="display:none;">หยุด</button>
      </div>
      <div class="mtt-ios-row">
        <button id="mtt-i-sub" class="mtt-ios-btn mtt-ios-btn-purple">ซับไทยวิดีโอ</button>
        <button id="mtt-i-submode" class="mtt-ios-btn" style="display:none;flex:0 0 auto;">⚡ ไว</button>
        <button id="mtt-i-dual" class="mtt-ios-btn" style="display:none;flex:0 0 auto;">2 ภาษา</button>
      </div>
      <div class="mtt-ios-row">
        <button id="mtt-i-dec" class="mtt-ios-btn" style="flex:0 0 42px;">A-</button>
        <button id="mtt-i-inc" class="mtt-ios-btn" style="flex:0 0 42px;">A+</button>
        <button id="mtt-i-resetpos" class="mtt-ios-btn" style="flex:0 0 38px;display:none;" title="รีเซ็ตตำแหน่งซับ">↺</button>
        <button id="mtt-i-toggle" class="mtt-ios-btn">ต้นฉบับ</button>
        <button id="mtt-i-gear" class="mtt-ios-btn" style="flex:0 0 42px;">⚙️</button>
      </div>
      <div id="mtt-ios-settings">
        <label>
          <span>โหมดแปลภาพการ์ตูน</span>
          <select id="mtt-i-provider">
            <option value="groq">Groq + Cloud OCR (ฟรี 24 ชม. / เร็วมาก ⚡)</option>
            <option value="openrouter">OpenRouter + Cloud OCR (ฟรี 24 ชม.)</option>
            <option value="gemini">Gemini API (ฟรี 24 ชม. ไม่ต้องใช้ Backend)</option>
            <option value="pc">PC Backend ผ่าน Wi-Fi (RapidOCR + OpenCode/Ollama)</option>
          </select>
        </label>
        <label id="mtt-i-cloudurl-wrap" style="display:none;">
          <span>Cloud OCR URL (24 ชม. จาก Hugging Face Spaces)</span>
          <div class="mtt-ios-row" style="flex-wrap:nowrap;">
            <input id="mtt-i-cloudurl" type="text" placeholder="https://ชื่อของคุณ.hf.space" style="flex:1;" />
            <button id="mtt-i-cloudtest" type="button" class="mtt-ios-btn" style="flex:0 0 auto;padding:7px 8px;">ทดสอบ</button>
          </div>
        </label>
        <label id="mtt-i-groq-wrap" style="display:none;">
          <span>Groq API Key (ฟรีที่ console.groq.com/keys)</span>
          <input id="mtt-i-groqkey" type="password" placeholder="gsk_..." />
          <span style="margin-top:4px;">รุ่น Groq</span>
          <select id="mtt-i-groqmodel">
            <option value="llama-3.3-70b-versatile">llama-3.3-70b-versatile (แนะนำ)</option>
            <option value="meta-llama/llama-4-scout-17b-16e-instruct">llama-4-scout-17b (เร็วมาก)</option>
            <option value="qwen/qwen3-32b">qwen3-32b (เก่งภาษาเอเชีย)</option>
            <option value="llama-3.1-8b-instant">llama-3.1-8b-instant (ประหยัดโควต้า)</option>
          </select>
        </label>
        <label id="mtt-i-or-wrap" style="display:none;">
          <span>OpenRouter API Key (ฟรีที่ openrouter.ai/keys)</span>
          <input id="mtt-i-orkey" type="password" placeholder="sk-or-v1-..." />
          <span style="margin-top:4px;">รุ่น OpenRouter ฟรี</span>
          <select id="mtt-i-ormodel">
            <option value="openrouter/free">openrouter/free (อัตโนมัติ)</option>
            <option value="deepseek/deepseek-chat-v3-0324:free">deepseek-chat-v3:free</option>
            <option value="google/gemma-3-27b-it:free">gemma-3-27b-it:free</option>
            <option value="meta-llama/llama-3.3-70b-instruct:free">llama-3.3-70b-instruct:free</option>
          </select>
        </label>
        <label id="mtt-i-key-wrap">
          <span>Gemini API Key (ฟรีที่ aistudio.google.com/apikey)</span>
          <input id="mtt-i-apikey" type="password" placeholder="AIza..." />
        </label>
        <label id="mtt-i-gmodel-wrap">
          <span>รุ่น Gemini (กด 🔄 เพื่อดึงรุ่นที่ใช้ได้จริง)</span>
          <div class="mtt-ios-row" style="flex-wrap:nowrap;">
            <select id="mtt-i-gmodel" style="flex:1;">
              <option value="gemini-flash-latest">gemini-flash-latest (แนะนำ)</option>
              <option value="gemini-2.5-flash">gemini-2.5-flash</option>
              <option value="gemini-2.5-flash-lite">gemini-2.5-flash-lite</option>
              <option value="gemini-2.5-pro">gemini-2.5-pro</option>
              <option value="gemini-2.0-flash">gemini-2.0-flash</option>
            </select>
            <button id="mtt-i-gmodels-refresh" type="button" class="mtt-ios-btn" style="flex:0 0 38px;padding:7px 0;" title="โหลดรายชื่อรุ่น Gemini ทั้งหมด">🔄</button>
          </div>
        </label>
        <label id="mtt-i-pcurl-wrap" style="display:none;">
          <span>ที่อยู่คอมบน Wi-Fi เดียวกัน</span>
          <div class="mtt-ios-row" style="flex-wrap:nowrap;">
            <input id="mtt-i-pcurl" type="text" placeholder="http://192.168.1.13:8765" style="flex:1;" />
            <button id="mtt-i-pctest" type="button" class="mtt-ios-btn" style="flex:0 0 auto;padding:7px 8px;">ทดสอบ</button>
          </div>
        </label>
        <label id="mtt-i-pcmodel-wrap" style="display:none;">
          <span>รุ่น OpenCode บนคอม</span>
          <div class="mtt-ios-row" style="flex-wrap:nowrap;">
            <select id="mtt-i-pcmodel" style="flex:1;">
              <option value="opencode-go/deepseek-v4.1-flash">opencode-go/deepseek-v4.1-flash (แนะนำ/ไว)</option>
              <option value="opencode-go/qwen3.8-flash">opencode-go/qwen3.8-flash (ไวสุด ~1.9 วิ)</option>
              <option value="opencode-go/glm-5.3-flash">opencode-go/glm-5.3-flash</option>
              <option value="opencode-go/deepseek-v4-pro">opencode-go/deepseek-v4-pro</option>
              <option value="opencode/deepseek-v4.1-flash-free">opencode/deepseek-v4.1-flash-free</option>
            </select>
            <button id="mtt-i-pcmodels-refresh" type="button" class="mtt-ios-btn" style="flex:0 0 38px;padding:7px 0;" title="โหลดรายชื่อรุ่นทั้งหมดจากคอม">🔄</button>
          </div>
        </label>
        <label>
          <span>โทนภาษา</span>
          <select id="mtt-i-tone">
            <option value="natural">ธรรมชาติ (ทั่วไป)</option>
            <option value="rough">ดิบเถื่อน / นักเลง (กู/มึง)</option>
            <option value="royal">ราชาศัพท์ / แฟนตาซี</option>
            <option value="wuxia">กำลังภายใน / จีนโบราณ</option>
            <option value="romcom">น่ารัก / รอมคอม</option>
          </select>
        </label>
        <label>
          <span>ชื่อตัวละคร/คำศัพท์ (Glossary)</span>
          <textarea id="mtt-i-glossary" rows="2" placeholder="เช่น Peter=ปีเตอร์, Raphael=ราฟาเอล"></textarea>
        </label>
        <button id="mtt-i-save" class="mtt-ios-btn mtt-ios-btn-purple">บันทึกการตั้งค่า</button>
      </div>
    </div>
    <div id="mtt-ios-mini">
      <span id="mtt-i-mini-txt">กำลังแปล...</span>
      <button id="mtt-i-mini-stop" class="mtt-ios-btn mtt-ios-btn-red" style="padding:3px 8px;font-size:11px;">หยุด</button>
    </div>
    <button id="mtt-ios-fab" title="เปิด/ปิดแถบแปลภาษา">แปล</button>
  `;
  document.body.appendChild(root);

  const el = {
    fab: document.getElementById('mtt-ios-fab'),
    panel: document.getElementById('mtt-ios-panel'),
    closeBtn: document.getElementById('mtt-ios-close'),
    mini: document.getElementById('mtt-ios-mini'),
    miniTxt: document.getElementById('mtt-i-mini-txt'),
    miniStop: document.getElementById('mtt-i-mini-stop'),
    status: document.getElementById('mtt-ios-status'),
    settings: document.getElementById('mtt-ios-settings'),
    allBtn: document.getElementById('mtt-i-all'),
    curBtn: document.getElementById('mtt-i-cur'),
    stopBtn: document.getElementById('mtt-i-stop'),
    subBtn: document.getElementById('mtt-i-sub'),
    subModeBtn: document.getElementById('mtt-i-submode'),
    dualBtn: document.getElementById('mtt-i-dual'),
    decBtn: document.getElementById('mtt-i-dec'),
    incBtn: document.getElementById('mtt-i-inc'),
    resetPosBtn: document.getElementById('mtt-i-resetpos'),
    toggleBtn: document.getElementById('mtt-i-toggle'),
    gearBtn: document.getElementById('mtt-i-gear'),
    provider: document.getElementById('mtt-i-provider'),
    cloudUrlWrap: document.getElementById('mtt-i-cloudurl-wrap'),
    cloudUrl: document.getElementById('mtt-i-cloudurl'),
    cloudTest: document.getElementById('mtt-i-cloudtest'),
    groqWrap: document.getElementById('mtt-i-groq-wrap'),
    groqKey: document.getElementById('mtt-i-groqkey'),
    groqModel: document.getElementById('mtt-i-groqmodel'),
    orWrap: document.getElementById('mtt-i-or-wrap'),
    orKey: document.getElementById('mtt-i-orkey'),
    orModel: document.getElementById('mtt-i-ormodel'),
    keyWrap: document.getElementById('mtt-i-key-wrap'),
    gmodelWrap: document.getElementById('mtt-i-gmodel-wrap'),
    pcurlWrap: document.getElementById('mtt-i-pcurl-wrap'),
    pcmodelWrap: document.getElementById('mtt-i-pcmodel-wrap'),
    apiKey: document.getElementById('mtt-i-apikey'),
    gmodel: document.getElementById('mtt-i-gmodel'),
    gRefresh: document.getElementById('mtt-i-gmodels-refresh'),
    pcUrl: document.getElementById('mtt-i-pcurl'),
    pcTest: document.getElementById('mtt-i-pctest'),
    pcModel: document.getElementById('mtt-i-pcmodel'),
    pcRefresh: document.getElementById('mtt-i-pcmodels-refresh'),
    tone: document.getElementById('mtt-i-tone'),
    glossary: document.getElementById('mtt-i-glossary'),
    saveBtn: document.getElementById('mtt-i-save')
  };

  function setStatus(txt) {
    el.status.style.display = 'block';
    el.status.textContent = txt;
    if (el.miniTxt) el.miniTxt.textContent = txt;
  }

  function syncSettingsUI() {
    const p = el.provider.value;
    el.cloudUrlWrap.style.display = p === 'groq' || p === 'openrouter' ? 'flex' : 'none';
    el.groqWrap.style.display = p === 'groq' ? 'flex' : 'none';
    el.orWrap.style.display = p === 'openrouter' ? 'flex' : 'none';
    el.keyWrap.style.display = p === 'gemini' ? 'flex' : 'none';
    el.gmodelWrap.style.display = p === 'gemini' ? 'flex' : 'none';
    el.pcurlWrap.style.display = p === 'pc' ? 'flex' : 'none';
    el.pcmodelWrap.style.display = p === 'pc' ? 'flex' : 'none';
  }
  async function loadPcModels(silent = false) {
    const base = (el.pcUrl.value.trim() || cfg.pcUrl || DEFAULT_PC_URL).replace(/\/+$/, '');
    if (el.pcRefresh) el.pcRefresh.disabled = true;
    try {
      const res = await gmRequest({ url: `${base}/opencode/models`, timeout: 10000 });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = JSON.parse(res.responseText);
      const models = Array.isArray(json.models) ? json.models : [];
      if (models.length) {
        const cur = el.pcModel.value || cfg.pcModel;
        el.pcModel.innerHTML = '';
        for (const m of models) {
          const opt = document.createElement('option');
          opt.value = m;
          opt.textContent = m;
          el.pcModel.appendChild(opt);
        }
        if (models.includes(cur)) el.pcModel.value = cur;
        if (!silent) setStatus(`โหลดรุ่นจากคอมสำเร็จ (${models.length} รุ่น) ✓`);
      }
    } catch (err) {
      if (!silent) setStatus(`ดึงรายชื่อรุ่นจากคอมไม่ได้: ${err.message}`);
    } finally {
      if (el.pcRefresh) el.pcRefresh.disabled = false;
    }
  }

  async function loadGeminiModels(silent = false) {
    const key = (el.apiKey.value.trim() || cfg.apiKey || '').trim();
    if (!key) {
      if (!silent) setStatus('กรุณาใส่ Gemini API Key ก่อนกด 🔄');
      return;
    }
    if (el.gRefresh) el.gRefresh.disabled = true;
    try {
      const res = await gmRequest({
        url: `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}&pageSize=100`,
        timeout: 12000
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = JSON.parse(res.responseText);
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
        .map((m) => m.name.replace(/^models\//, ''))
        .sort((a, b) => b.localeCompare(a));

      if (models.length) {
        const cur = el.gmodel.value || cfg.geminiModel;
        el.gmodel.innerHTML = '';
        for (const id of models) {
          const opt = document.createElement('option');
          opt.value = id;
          opt.textContent = id;
          el.gmodel.appendChild(opt);
        }
        if (models.includes(cur)) {
          el.gmodel.value = cur;
        } else {
          const preferred = models.find((id) => /flash/i.test(id) && !/lite/i.test(id)) || models[0];
          el.gmodel.value = preferred;
          cfg.geminiModel = preferred;
          setStore('cfg', cfg);
        }
        if (!silent) setStatus(`โหลดรุ่น Gemini สำเร็จ (${models.length} รุ่น) ✓`);
      }
    } catch (err) {
      if (!silent) setStatus(`ดึงรุ่น Gemini ไม่ได้: ${err.message}`);
    } finally {
      if (el.gRefresh) el.gRefresh.disabled = false;
    }
  }

  el.gRefresh?.addEventListener('click', () => loadGeminiModels(false));
  el.pcRefresh?.addEventListener('click', () => loadPcModels(false));

  el.provider.addEventListener('change', () => {
    syncSettingsUI();
    if (el.provider.value === 'pc') loadPcModels(true);
    else if (el.apiKey.value.trim()) loadGeminiModels(true);
  });

  el.fab.addEventListener('click', () => {
    const open = el.panel.style.display === 'flex';
    el.panel.style.display = open ? 'none' : 'flex';
  });

  el.closeBtn?.addEventListener('click', () => {
    el.panel.style.display = 'none';
  });

  el.miniStop?.addEventListener('click', () => {
    shouldStopManga = true;
  });

  el.cloudTest?.addEventListener('click', async () => {
    const base = (el.cloudUrl.value.trim() || cfg.cloudUrl || DEFAULT_CLOUD_URL).replace(/\/+$/, '');
    if (!base) return setStatus('กรุณาใส่ลิงก์ Cloud OCR (https://xxx.hf.space) ก่อน');
    setStatus(`กำลังทดสอบ Cloud ${base}...`);
    try {
      const r = await gmRequest({ url: `${base}/health`, timeout: 15000 });
      if (r.ok) {
        setStatus('เชื่อมต่อ Cloud OCR 24 ชม. สำเร็จ! ✓');
      } else {
        setStatus(`Cloud ตอบกลับผิดพลาด (HTTP ${r.status})`);
      }
    } catch (e) {
      setStatus(`เชื่อม Cloud ไม่ได้: ${e.message}`);
    }
  });

  el.pcTest?.addEventListener('click', async () => {
    const base = (el.pcUrl.value.trim() || cfg.pcUrl || DEFAULT_PC_URL).replace(/\/+$/, '');
    setStatus(`กำลังทดสอบเชื่อม ${base}...`);
    try {
      const r = await gmRequest({ url: `${base}/health`, timeout: 6000 });
      if (r.ok) {
        setStatus('เชื่อมต่อคอมสำเร็จ! ✓ พร้อมแปลภาพ');
        loadPcModels(true);
      } else {
        setStatus(`คอมตอบกลับผิดพลาด (HTTP ${r.status})`);
      }
    } catch (e) {
      setStatus(`เชื่อมคอมไม่ได้: ${e.message}`);
    }
  });

  el.gearBtn.addEventListener('click', () => {
    const opening = el.settings.style.display !== 'flex';
    el.settings.style.display = opening ? 'flex' : 'none';
    if (opening) {
      if (el.provider.value === 'pc') loadPcModels(true);
      else if (el.apiKey.value.trim()) loadGeminiModels(true);
    }
  });

  el.saveBtn.addEventListener('click', async () => {
    cfg.provider = el.provider.value;
    cfg.apiKey = el.apiKey.value.trim();
    cfg.geminiModel = el.gmodel.value.trim() || 'gemini-2.5-flash';
    cfg.cloudUrl = (el.cloudUrl.value.trim() || DEFAULT_CLOUD_URL).replace(/\/+$/, '');
    cfg.groqApiKey = el.groqKey.value.trim();
    cfg.groqModel = el.groqModel.value || 'llama-3.3-70b-versatile';
    cfg.openrouterApiKey = el.orKey.value.trim();
    cfg.openrouterModel = el.orModel.value || 'openrouter/free';
    cfg.pcUrl = (el.pcUrl.value.trim() || DEFAULT_PC_URL).replace(/\/+$/, '');
    cfg.pcModel = el.pcModel.value.trim() || 'opencode-go/deepseek-v4.1-flash';
    cfg.tone = el.tone.value;
    cfg.glossary = el.glossary.value.trim();
    await setStore('cfg', cfg);
    el.settings.style.display = 'none';
    setStatus('บันทึกการตั้งค่าแล้ว ✓');
  });

  (async () => {
    const saved = await getStore('cfg', null);
    if (saved && typeof saved === 'object') Object.assign(cfg, saved);
    if (!cfg.cloudUrl && DEFAULT_CLOUD_URL) cfg.cloudUrl = DEFAULT_CLOUD_URL;
    el.provider.value = cfg.provider;
    el.apiKey.value = cfg.apiKey;
    el.cloudUrl.value = cfg.cloudUrl || '';
    el.groqKey.value = cfg.groqApiKey || '';
    el.groqModel.value = cfg.groqModel || 'llama-3.3-70b-versatile';
    el.orKey.value = cfg.openrouterApiKey || '';
    el.orModel.value = cfg.openrouterModel || 'openrouter/free';
    if (!Array.from(el.gmodel.options).some((o) => o.value === cfg.geminiModel)) {
      const opt = document.createElement('option');
      opt.value = cfg.geminiModel;
      opt.textContent = cfg.geminiModel;
      el.gmodel.appendChild(opt);
    }
    el.gmodel.value = cfg.geminiModel;
    el.pcUrl.value = cfg.pcUrl;
    if (!Array.from(el.pcModel.options).some((o) => o.value === cfg.pcModel)) {
      const opt = document.createElement('option');
      opt.value = cfg.pcModel;
      opt.textContent = cfg.pcModel;
      el.pcModel.appendChild(opt);
    }
    el.pcModel.value = cfg.pcModel;
    el.tone.value = cfg.tone;
    el.glossary.value = cfg.glossary;
    el.subModeBtn.textContent = cfg.subEngine === 'fast' ? '⚡ ไว' : '🤖 AI';
    el.dualBtn.textContent = cfg.subDual ? 'ไทยล้วน' : '2 ภาษา';
    syncSettingsUI();
    applySubFontSize(cfg.subFontSize, false);
  })();

  // ==================== FAST & AI TRANSLATION ENGINES ====================
  async function translateLinesFast(lines) {
    if (!lines.length) return [];
    const body = lines.map((l) => `q=${encodeURIComponent(l.text || '')}`).join('&');
    const res = await gmRequest({
      url: 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=th',
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      data: body,
      timeout: 15000
    });
    if (!res.ok) throw new Error(`Fast Translate Error (${res.status})`);
    const json = JSON.parse(res.responseText);
    let items = Array.isArray(json) ? json : [];
    if (lines.length === 1 && typeof items[0] === 'string') items = [items[0]];
    return lines.map((l, idx) => {
      const entry = items[idx];
      const thai = Array.isArray(entry) ? String(entry[0] || '') : String(entry || '');
      return { id: l.id, thai: thai.trim() };
    });
  }

  async function translateBlocksCloudOpenAI(blocks, mode = 'manga') {
    const isGroq = cfg.provider === 'groq';
    const apiKey = isGroq ? cfg.groqApiKey : cfg.openrouterApiKey;
    const model = isGroq ? cfg.groqModel : cfg.openrouterModel;
    const endpoint = isGroq
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : 'https://openrouter.ai/api/v1/chat/completions';
    const label = isGroq ? 'Groq' : 'OpenRouter';
    if (!apiKey) throw new Error(`ยังไม่ได้ใส่ ${label} API Key ใน ⚙️`);

    const sysPrompt =
      mode === 'subtitle'
        ? 'Translate every spoken English subtitle line into natural, concise Thai. Output 100% Thai script ONLY (no Chinese/Arabic/Japanese/Korean). Reply ONLY with valid JSON: {"translations":[{"id":1,"thai":"..."}]}'
        : `You are an expert manga translator. Tone: ${cfg.tone}. Output 100% THAI SCRIPT ONLY (no Chinese/Japanese/Korean/Arabic). Translate EVERY block concisely for manga speech bubbles. Reply ONLY with valid JSON: {"translations":[{"id":0,"thai":"..."}]}`;
    const userPrompt = [
      `Title: ${document.title}`,
      cfg.glossary ? `Glossary: ${cfg.glossary}` : '',
      JSON.stringify(blocks.map((b) => ({ id: b.id, original: b.original ?? b.text ?? '' })))
    ]
      .filter(Boolean)
      .join('\n');

    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    };
    if (!isGroq) {
      headers['HTTP-Referer'] = 'https://github.com/manga-translator-ext';
      headers['X-Title'] = 'Manga Thai Translator iOS';
    }
    const body = {
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: userPrompt }
      ]
    };
    if (isGroq) body.response_format = { type: 'json_object' };

    const res = await gmRequest({
      url: endpoint,
      method: 'POST',
      headers,
      data: JSON.stringify(body),
      timeout: 45000
    });
    if (!res.ok) throw new Error(`${label} Error (${res.status})`);
    const json = JSON.parse(res.responseText);
    const raw = String(json?.choices?.[0]?.message?.content || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .trim();
    const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const brace = raw.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse((fence && fence[1]) || (brace && brace[0]) || raw);
    return (parsed.translations || []).map((t) => ({
      id: t.id,
      thai: String(t.thai || '').replace(FOREIGN_SCRIPT_GLOBAL_RE, '').replace(/\s+/g, ' ').trim()
    }));
  }

  async function translateLinesAI(lines) {
    if (cfg.provider === 'groq' || cfg.provider === 'openrouter') {
      return await translateBlocksCloudOpenAI(lines, 'subtitle');
    }

    if (cfg.provider === 'pc') {
      const res = await gmRequest({
        url: `${cfg.pcUrl}/opencode/translate`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify({
          model: cfg.pcModel,
          blocks: lines.map((l) => ({ id: l.id, original: l.text })),
          extraContext: document.title,
          tone: cfg.tone,
          glossary: cfg.glossary,
          mode: 'subtitle'
        })
      });
      if (!res.ok) throw new Error(`PC Backend Error (${res.status})`);
      const json = JSON.parse(res.responseText);
      return json.translations || [];
    }

    if (!cfg.apiKey) throw new Error('ยังไม่ได้ใส่ Gemini API Key ใน ⚙️');
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.geminiModel)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    const prompt = [
      'Translate every spoken English subtitle line into natural, concise Thai. Output 100% Thai script ONLY (no Chinese/Arabic/Japanese/Korean).',
      cfg.glossary ? `Glossary: ${cfg.glossary}` : '',
      'Return JSON: {"translations":[{"id":1,"thai":"..."}]}',
      JSON.stringify(lines)
    ].filter(Boolean).join('\n');

    const res = await gmRequest({
      url: endpoint,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
      })
    });
    if (!res.ok) {
      let detail = `Gemini Error (${res.status})`;
      try {
        const ej = JSON.parse(res.responseText);
        if (ej?.error?.message) detail = `${res.status}: ${ej.error.message.slice(0, 90)}`;
      } catch (_) {}
      throw new Error(detail);
    }
    const json = JSON.parse(res.responseText);
    const txt = json?.candidates?.[0]?.content?.parts?.[0]?.text || '{"translations":[]}';
    const parsed = JSON.parse(txt.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());
    return (parsed.translations || []).map((t) => ({
      id: t.id,
      thai: FOREIGN_SCRIPT_RE.test(t.thai || '')
        ? String(t.thai || '').replace(FOREIGN_SCRIPT_GLOBAL_RE, '').replace(/\s+/g, ' ').trim()
        : String(t.thai || '').trim()
    }));
  }

  // ==================== MANGA IMAGE TRANSLATOR ====================
  function findMangaImages(onlyVisible) {
    const vh = window.innerHeight;
    const out = [];
    for (const img of document.querySelectorAll('img')) {
      const liveSrc = img.currentSrc || img.src || '';
      const origSrc = img.getAttribute('data-mtt-orig-src');
      const src = liveSrc && !liveSrc.startsWith('data:image/') ? liveSrc : (origSrc || liveSrc);
      if (!src || src.startsWith('data:image/svg')) continue;
      const rect = img.getBoundingClientRect();
      const w = Math.max(img.naturalWidth || 0, rect.width || 0);
      const h = Math.max(img.naturalHeight || 0, rect.height || 0);
      if (w < 220 || h < 180 || rect.width === 0 || rect.height === 0) continue;
      if (/logo|avatar|banner|icon/i.test(src)) continue;
      const isVis = rect.bottom >= 0 && rect.top <= vh;
      if (onlyVisible && !isVis) continue;
      out.push({ img, src, top: rect.top + window.scrollY, isVis });
    }
    out.sort((a, b) => (a.isVis !== b.isVis ? (a.isVis ? -1 : 1) : a.top - b.top));
    return out;
  }

  async function fetchImgBase64(src, imgEl) {
    if (src.startsWith('data:image/')) {
      const [meta, b64] = src.split(',');
      return { base64: b64, mimeType: meta.match(/data:(image\/[^;]+)/)?.[1] || 'image/jpeg' };
    }
    // CRITICAL FOR MANGADEX iOS: blob: URLs MUST be fetched in page context (GM.xmlHttpRequest cannot access page blobs!)
    if (src.startsWith('blob:')) {
      try {
        const bRes = await fetch(src);
        const blob = await bRes.blob();
        const mimeType = blob.type?.startsWith('image/') ? blob.type : 'image/jpeg';
        const base64 = await blobToBase64(blob);
        if (base64) return { base64, mimeType };
      } catch (_) {}
    }
    // Try drawing already-loaded <img> directly to canvas first (instant, 0 network wait!)
    if (imgEl?.complete && imgEl.naturalWidth > 0) {
      try {
        const c = document.createElement('canvas');
        c.width = imgEl.naturalWidth;
        c.height = imgEl.naturalHeight;
        c.getContext('2d').drawImage(imgEl, 0, 0);
        const b64 = c.toDataURL('image/jpeg', 0.90).split(',')[1];
        if (b64) return { base64: b64, mimeType: 'image/jpeg' };
      } catch (_) {}
    }
    try {
      const res = await gmRequest({ url: src, responseType: 'blob', timeout: 20000 });
      if (res.ok && res.response) {
        const mimeType = res.response.type?.startsWith('image/') ? res.response.type : 'image/jpeg';
        const base64 = await blobToBase64(res.response);
        if (base64) return { base64, mimeType };
      }
    } catch (_) {}
    throw new Error('โหลดภาพไม่สำเร็จ');
  }

  async function callGeminiSingle(base64, mimeType) {
    if (!cfg.apiKey) throw new Error('กรุณาใส่ Gemini API Key ใน ⚙️ ก่อน');
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.geminiModel)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    const prompt = [
      'You are an expert manga/manhwa/manhua translator specializing in natural, idiomatic Thai.',
      'Detect EVERY readable English or foreign dialogue bubble, thought bubble, and narration box in this comic image.',
      'MUST DETECT ALL OF THESE (do NOT skip):',
      '- Text in ANY font color (black, blue, red, purple, gold, mixed black+blue emphasis words, or dark text with white outline).',
      '- Bubbles of ANY background (pure white, off-white, gray, lavender, semi-transparent, gradient bubbles, spiky/radiating/glowing thought bubbles, and dark/black bubbles).',
      '- Italic, bold, or stylized comic fonts inside speech or thought bubbles.',
      'STRICTLY SKIP:',
      '- Bubbles containing ONLY punctuation or symbols (such as "...", "?", "?!", "...?", "…").',
      '- Decorative title logos, watermarks, or tiny scanlator credits.',
      'CRITICAL FOR box_2d:',
      '- box_2d is [ymin, xmin, ymax, xmax] normalized to 0..1000 integers (0 = top/left edge, 1000 = bottom/right edge of THIS image).',
      '- box_2d MUST tightly and accurately enclose ALL lines and ALL letters of the English text inside that bubble — NEVER shift the box above or to the left of the actual letters.',
      '- Group all lines of the same speech bubble into ONE single box_2d. Keep two separate bubbles (even if connected/touching) as two separate entries.',
      'Return JSON with original text, accurate box_2d, concise natural 100% Thai script translation, and is_dark_bg (true ONLY if the bubble interior behind the letters is dark/black).',
      cfg.glossary ? `STRICT GLOSSARY: ${cfg.glossary}` : ''
    ].filter(Boolean).join('\n');

    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await gmRequest({
        url: endpoint,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [
              { text: prompt },
              { inline_data: { mime_type: mimeType, data: base64 } }
            ]
          }],
          generationConfig: {
            temperature: 0.15,
            responseMimeType: 'application/json',
            responseSchema: {
              type: 'OBJECT',
              properties: {
                regions: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      original: { type: 'STRING' },
                      box_2d: { type: 'ARRAY', items: { type: 'INTEGER' } },
                      thai: { type: 'STRING' },
                      is_dark_bg: { type: 'BOOLEAN' }
                    },
                    required: ['box_2d', 'original', 'thai', 'is_dark_bg']
                  }
                }
              },
              required: ['regions']
            }
          }
        }),
        timeout: 60000
      });
      if (res.ok) {
        const json = JSON.parse(res.responseText);
        const txt = json?.candidates?.[0]?.content?.parts?.[0]?.text || '{"regions":[]}';
        const parsed = JSON.parse(txt.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());
        return (parsed.regions || []).map((r) => {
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
          // Skip punctuation-only source bubbles (e.g. "...?", "… ?")
          if (r.original && !/[A-Za-z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(r.original)) return false;
          return true;
        });
      }
      let detail = `Gemini Error (${res.status})`;
      try {
        const ej = JSON.parse(res.responseText);
        if (ej?.error?.message) detail = `${res.status}: ${ej.error.message.slice(0, 90)}`;
      } catch (_) {}
      lastErr = new Error(detail);
      if (attempt === 0 && (res.status === 429 || res.status >= 500 || res.status === 0)) {
        await sleep(1800);
        continue;
      }
      throw lastErr;
    }
    throw lastErr || new Error('Gemini Error');
  }

  async function translateImageViaGemini(base64, mimeType, imgObj) {
    const W = imgObj?.naturalWidth || 0;
    const H = imgObj?.naturalHeight || 0;
    // Slice vertical comic/webtoon images (H > 1.5*W) into near-square overlapping chunks.
    // Near-square chunks prevent Gemini Vision downscaling blur (colored/small fonts stay sharp)
    // and keep box_2d coordinates dead-accurate without vertical drift!
    if (W > 0 && H > W * 1.5) {
      const sliceH = Math.max(960, Math.round(W * 1.35));
      const overlap = Math.min(260, Math.round(sliceH * 0.22));
      const step = Math.max(360, sliceH - overlap);
      const allRegions = [];
      const sc = document.createElement('canvas');
      sc.width = W;
      const sctx = sc.getContext('2d');

      for (let sy = 0; sy < H; sy += step) {
        if (shouldStopManga) break;
        const ey = Math.min(H, sy + sliceH);
        const curH = ey - sy;
        if (curH < 120) break;
        sc.height = curH;
        sctx.clearRect(0, 0, W, curH);
        sctx.drawImage(imgObj, 0, sy, W, curH, 0, 0, W, curH);
        const sliceB64 = sc.toDataURL('image/jpeg', 0.92).split(',')[1];
        const sliceRegs = await callGeminiSingle(sliceB64, 'image/jpeg');
        for (const r of sliceRegs) {
          if (!r.box_2d || r.box_2d.length !== 4) continue;
          const [ymin, xmin, ymax, xmax] = r.box_2d;
          const x1 = (xmin / 1000) * W;
          const y1 = sy + (ymin / 1000) * curH;
          const x2 = (xmax / 1000) * W;
          const y2 = sy + (ymax / 1000) * curH;
          const cx = (x1 + x2) * 0.5;
          const cy = (y1 + y2) * 0.5;
          // How cleanly inside this slice is this bubble? (Avoid bubbles clipped at slice borders)
          const topMargin = sy === 0 ? 999 : (ymin / 1000) * curH;
          const botMargin = ey >= H ? 999 : ((1000 - ymax) / 1000) * curH;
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
            if (mapped._edgeScore > prev._edgeScore + 15 || (Math.abs(mapped._edgeScore - prev._edgeScore) <= 15 && mapped.thai.length > prev.thai.length)) {
              allRegions[dupIdx] = mapped;
            }
          } else {
            allRegions.push(mapped);
          }
        }
        if (ey >= H) break;
        await sleep(300);
      }
      return allRegions;
    }
    return callGeminiSingle(base64, mimeType);
  }

  async function translateImageViaCloud(base64, mimeType) {
    const base = (cfg.cloudUrl || DEFAULT_CLOUD_URL || '').replace(/\/+$/, '');
    if (!base) throw new Error('ยังไม่ได้ใส่ Cloud OCR URL (https://xxx.hf.space) ใน ⚙️');
    const procRes = await gmRequest({
      url: `${base}/process`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ base64, mimeType, provider: cfg.provider }),
      timeout: 60000
    });
    if (!procRes.ok) throw new Error(`เชื่อม Cloud OCR ไม่ได้ (${procRes.status})`);
    const procData = JSON.parse(procRes.responseText);
    const blocks = procData.blocks || [];
    const cleanedUrl = `data:${procData.mimeType || 'image/jpeg'};base64,${procData.cleaned_base64}`;
    const imgObj = await loadImage(cleanedUrl);
    if (!blocks.length) return { imgObj, alreadyCleaned: true, regions: [] };

    const trList = await translateBlocksCloudOpenAI(blocks, 'manga');
    const trMap = new Map(trList.map((t) => [String(t.id), String(t.thai || '').trim()]));
    const regions = blocks
      .map((b) => ({
        box_2d: b.box_2d,
        px_box: b.px_box,
        thai: trMap.get(String(b.id)) || '',
        is_dark_bg: b.is_dark_bg
      }))
      .filter((r) => r.thai && /[\u0E00-\u0E7F]/.test(r.thai));
    return { imgObj, alreadyCleaned: true, regions };
  }

  async function translateImageViaPC(base64, mimeType) {
    const procRes = await gmRequest({
      url: `${cfg.pcUrl}/process`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ base64, mimeType, provider: cfg.pcProvider }),
      timeout: 60000
    });
    if (!procRes.ok) throw new Error(`เชื่อมคอม ${cfg.pcUrl} ไม่ได้ (${procRes.status})`);
    const procData = JSON.parse(procRes.responseText);
    const blocks = procData.blocks || [];
    const cleanedUrl = `data:${procData.mimeType || 'image/jpeg'};base64,${procData.cleaned_base64}`;
    const imgObj = await loadImage(cleanedUrl);
    if (!blocks.length) return { imgObj, alreadyCleaned: true, regions: [] };

    const trRes = await gmRequest({
      url: `${cfg.pcUrl}/opencode/translate`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({
        model: cfg.pcModel,
        blocks,
        extraContext: document.title,
        tone: cfg.tone,
        glossary: cfg.glossary,
        mode: 'manga'
      }),
      timeout: 60000
    });
    if (!trRes.ok) throw new Error(`PC OpenCode Error (${trRes.status})`);
    const trJson = JSON.parse(trRes.responseText);
    const trMap = new Map((trJson.translations || []).map((t) => [String(t.id), String(t.thai || '').trim()]));
    const regions = blocks
      .map((b) => ({
        box_2d: b.box_2d,
        px_box: b.px_box,
        thai: trMap.get(String(b.id)) || '',
        is_dark_bg: b.is_dark_bg
      }))
      .filter((r) => r.thai && /[\u0E00-\u0E7F]/.test(r.thai));
    return { imgObj, alreadyCleaned: true, regions };
  }

  function wrapThaiText(ctx, text, maxWidth) {
    const raw = thaiSegmenter
      ? Array.from(thaiSegmenter.segment(text), (s) => s.segment)
      : text.split(/(\s+)/);
    const words = [];
    for (const tok of raw) {
      if (words.length > 0 && /^[.,!?…ๆฯ)+]+$/.test(tok)) words[words.length - 1] += tok;
      else words.push(tok);
    }
    const lines = [];
    let cur = '';
    for (const w of words) {
      if (w === '\n') { lines.push(cur.trim()); cur = ''; continue; }
      const test = cur + w;
      if (ctx.measureText(test).width <= maxWidth || cur === '') cur = test;
      else { lines.push(cur.trim()); cur = w.trimStart(); }
    }
    if (cur.trim()) lines.push(cur.trim());
    return lines;
  }

  function drawFittedThaiText(ctx, text, x, y, w, h, pageW, pageH, isDarkBg, fontScale, bgRgb) {
    // Clamp drawing box strictly inside the image bounds so text near edges is never sliced off
    const padEdge = 4;
    const cx1 = Math.max(padEdge, x);
    const cy1 = Math.max(padEdge, y);
    const cx2 = Math.min(pageW - padEdge, x + w);
    const cy2 = Math.min(pageH - padEdge, y + h);
    x = cx1;
    y = cy1;
    w = Math.max(24, cx2 - cx1);
    h = Math.max(20, cy2 - cy1);

    const fontFamily = "-apple-system, 'Sarabun', 'Noto Sans Thai', sans-serif";
    const baseSize = Math.max(15, Math.round(pageW * 0.025 * fontScale));
    const maxFont = Math.min(64, Math.max(baseSize, Math.round(Math.min(w, h) * 0.42 * fontScale)));
    const minFont = Math.max(9, Math.round(9 * fontScale));
    const innerW = Math.max(22, w * 0.88);
    const innerH = Math.max(18, h * 0.84);
    let chosenSize = minFont;
    let chosenLines = [text];

    for (let s = maxFont; s >= minFont; s--) {
      ctx.font = `700 ${s}px ${fontFamily}`;
      const ls = wrapThaiText(ctx, text, innerW);
      const totalH = ls.length * s * 1.28;
      const maxW = Math.max(...ls.map((l) => ctx.measureText(l).width));
      if (totalH <= innerH && maxW <= innerW * 1.04) {
        chosenSize = s;
        chosenLines = ls;
        break;
      }
      chosenSize = s;
      chosenLines = ls;
    }

    if (chosenLines.length >= 2) {
      ctx.font = `700 ${chosenSize}px ${fontFamily}`;
      const n = chosenLines.length;
      const spread = (ls) => {
        const ws = ls.map((l) => ctx.measureText(l).width);
        return Math.max(...ws) - Math.min(...ws);
      };
      let best = chosenLines;
      let bestSp = spread(chosenLines);
      for (const ratio of [0.90, 0.82, 0.74, 0.66]) {
        const cand = wrapThaiText(ctx, text, innerW * ratio);
        if (cand.length === n && spread(cand) < bestSp) {
          bestSp = spread(cand);
          best = cand;
        }
      }
      chosenLines = best;
    }

    ctx.save();
    ctx.font = `700 ${chosenSize}px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lh = chosenSize * 1.28;
    const totalBlockH = chosenLines.length * lh;
    let startY = y + h / 2 - totalBlockH / 2 + lh / 2;
    // Prevent top/bottom clipping against canvas edges
    const minStartY = padEdge + chosenSize * 0.6;
    const maxStartY = pageH - padEdge - chosenSize * 0.6 - (chosenLines.length - 1) * lh;
    if (startY > maxStartY) startY = Math.max(minStartY, maxStartY);
    if (startY < minStartY) startY = minStartY;

    const cx = Math.max(padEdge + w * 0.25, Math.min(pageW - padEdge - w * 0.25, x + w / 2));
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
    for (let i = 0; i < chosenLines.length; i++) {
      ctx.strokeText(chosenLines[i], cx, startY + i * lh);
      ctx.fillText(chosenLines[i], cx, startY + i * lh);
    }
    ctx.restore();
  }

  function cleanRegionOnCanvas(ctx, origImg, x, y, w, h, maxW, maxH, isDarkBg, otherBoxes = []) {
    const rx = Math.max(0, Math.floor(x));
    const ry = Math.max(0, Math.floor(y));
    const rw = Math.min(maxW - rx, Math.max(8, Math.ceil(w)));
    const rh = Math.min(maxH - ry, Math.max(8, Math.ceil(h)));

    // 1. Sample real smooth background color (R, G, B) and luminance inside the region
    // Handles pure white, off-white, translucent lavender/gray, and gradient bubbles accurately!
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
          if (grad > 26) continue; // skip text strokes & sharp edges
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

    // 2. For light / medium / translucent / gradient / spiky thought bubbles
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

        // Classify bubble background pixels dynamically (handles white, off-white, translucent lavender,
        // and gray-blue gradients while rejecting black borders & saturated colored text!)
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

        // 1px and 2px erosion: 2px erosion closes up to 4px gaps between spiky thought-bubble rays
        // so BFS stays 100% trapped inside spiky thought ovals without leaking into white page fog!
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

          // Check if another region shares this same connected bubble (e.g., merged double-bubble!)
          const absMinX = roiX + bMinX, absMaxX = roiX + bMaxX;
          const absMinY = roiY + bMinY, absMaxY = roiY + bMaxY;
          const hasOtherInside = otherBoxes.some((ob) => {
            const ocx = ob.x + ob.w * 0.5;
            const ocy = ob.y + ob.h * 0.5;
            return ocx >= absMinX && ocx <= absMaxX && ocy >= absMinY && ocy <= absMaxY;
          });

          // Helper: sample clean row edge color for seamless gradient & translucent bubble matching!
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
            // SUBCASE A: Single closed bubble -> seamlessly clean ENTIRE bubble interior preserving exact color/gradient!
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

            // Snap text box to the core oval body (middle 70% rows ignore skinny speech bubble tails!)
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

          // SUBCASE B: Open / glowing / merged double-bubble -> NEVER stamp a hard white rectangle!
          // Use a soft-feathered superellipse matched to the real local bubble color & clipped inside walls.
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
            const dy2 = dy * dy;
            const rowOff = yy * roiW;

            for (let xx = xStart; xx <= xEnd; xx++) {
              if (isClosedBubble && (yy < colMin[xx] + margin || yy > colMax[xx] - margin)) continue;
              const dx = (xx - ecx) / erx;
              // Smooth superellipse (n=3) covers rectangular text corners cleanly with zero harsh box edges!
              const dist = Math.pow(Math.pow(Math.abs(dx), 3) + Math.pow(Math.abs(dy), 3), 1 / 3);
              if (dist >= 1.0) continue;
              let alpha = dist <= 0.72 ? 1.0 : Math.max(0, (1.0 - dist) / 0.28);
              alpha = alpha * alpha * (3 - 2 * alpha); // smoothstep feather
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

    // 3. For dark/artwork backgrounds (or open text on artwork): smooth edge-sampled blur patch
    try {
      const stripH = Math.max(3, Math.min(8, Math.round(rh * 0.1)));
      const srcTopY = Math.max(0, ry - stripH);
      const srcBotY = Math.min(maxH - stripH, ry + rh);
      const blurC = document.createElement('canvas');
      blurC.width = Math.max(6, Math.round(rw / 6));
      blurC.height = Math.max(6, Math.round(rh / 6));
      const bctx = blurC.getContext('2d');
      const halfBh = Math.ceil(blurC.height / 2);
      bctx.drawImage(origImg, rx, srcTopY, rw, stripH, 0, 0, blurC.width, halfBh);
      bctx.drawImage(origImg, rx, srcBotY, rw, stripH, 0, halfBh, blurC.width, blurC.height - halfBh);

      ctx.save();
      const rad = Math.min(14, rw * 0.22, rh * 0.22);
      ctx.beginPath();
      ctx.moveTo(rx + rad, ry);
      ctx.lineTo(rx + rw - rad, ry);
      ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + rad);
      ctx.lineTo(rx + rw, ry + rh - rad);
      ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - rad, ry + rh);
      ctx.lineTo(rx + rad, ry + rh);
      ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - rad);
      ctx.lineTo(rx, ry + rad);
      ctx.quadraticCurveTo(rx, ry, rx + rad, ry);
      ctx.closePath();
      ctx.clip();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(blurC, 0, 0, blurC.width, blurC.height, rx - 4, ry - 4, rw + 8, rh + 8);
      ctx.restore();
    } catch (_) {}
    return { isDarkBg: actualDark, box: null, bgRgb: [bgR, bgG, bgB] };
  }

  function renderMangaImg(imgEl) {
    const entry = pageCache.get(imgEl);
    if (!entry) return;
    if (showOriginal || !entry.regions.length) {
      imgEl.src = entry.origSrc;
      return;
    }
    const { imgObj, regions, alreadyCleaned } = entry;
    const c = document.createElement('canvas');
    c.width = imgObj.naturalWidth;
    c.height = imgObj.naturalHeight;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(imgObj, 0, 0);
    const scale = (cfg.fontScale || 100) / 100;

    // Precompute pixel boxes so merged double-bubbles know about sibling regions
    const rawItems = [];
    for (const r of regions) {
      let x, y, w, h;
      if (r.px_box && r.px_box.length === 4) {
        [x, y] = r.px_box;
        w = r.px_box[2] - r.px_box[0];
        h = r.px_box[3] - r.px_box[1];
      } else if (r.box_2d && r.box_2d.length === 4) {
        const [ymin, xmin, ymax, xmax] = r.box_2d;
        x = (xmin / 1000) * c.width;
        y = (ymin / 1000) * c.height;
        w = ((xmax - xmin) / 1000) * c.width;
        h = ((ymax - ymin) / 1000) * c.height;
      } else continue;
      rawItems.push({ r, x, y, w, h, dark: Boolean(r.is_dark_bg) });
    }

    const resolved = [];
    for (let i = 0; i < rawItems.length; i++) {
      const it = rawItems[i];
      let { x, y, w, h, dark } = it;
      let bgRgb = null;
      if (!alreadyCleaned) {
        const others = rawItems.filter((_, j) => j !== i);
        const info = cleanRegionOnCanvas(ctx, imgObj, x, y, w, h, c.width, c.height, dark, others);
        if (info) {
          dark = info.isDarkBg;
          bgRgb = info.bgRgb || null;
          if (info.box) [x, y, w, h] = info.box;
        }
      }
      resolved.push({ thai: it.r.thai, x, y, w, h, dark, bgRgb });
    }

    for (const item of resolved) {
      drawFittedThaiText(ctx, item.thai, item.x, item.y, item.w, item.h, c.width, c.height, item.dark, scale, item.bgRgb);
    }

    imgEl.removeAttribute('srcset');
    imgEl.src = c.toDataURL('image/jpeg', 0.90);
  }

  async function runMangaTranslate(onlyVisible) {
    if (isMangaRunning && !onlyVisible) return;
    if (cfg.provider === 'gemini' && !cfg.apiKey) {
      el.settings.style.display = 'flex';
      return setStatus('กรุณาใส่ Gemini API Key ใน ⚙️ ก่อน');
    }
    if (cfg.provider === 'groq' && (!cfg.groqApiKey || !cfg.cloudUrl)) {
      el.settings.style.display = 'flex';
      return setStatus('กรุณาใส่ Cloud OCR URL และ Groq API Key ใน ⚙️ ก่อน');
    }
    if (cfg.provider === 'openrouter' && (!cfg.openrouterApiKey || !cfg.cloudUrl)) {
      el.settings.style.display = 'flex';
      return setStatus('กรุณาใส่ Cloud OCR URL และ OpenRouter API Key ใน ⚙️ ก่อน');
    }
    const targets = findMangaImages(onlyVisible).filter((t) => onlyVisible || !pageCache.has(t.img));
    if (!targets.length) {
      return setStatus(onlyVisible ? 'ไม่พบรูปการ์ตูนบนหน้าจอ' : 'แปลครบทุกภาพที่โหลดแล้ว ✓');
    }

    isMangaRunning = true;
    shouldStopManga = false;
    el.allBtn.style.display = 'none';
    el.stopBtn.style.display = 'block';
    // Auto-collapse big panel into a tiny non-blocking pill while translating on iPhone!
    el.panel.style.display = 'none';
    el.mini.style.display = 'flex';
    showOriginal = false;

    let okCount = 0;
    let lastErr = '';
    for (let i = 0; i < targets.length; i++) {
      if (shouldStopManga) break;
      const { img, src } = targets[i];
      setStatus(`กำลังแปลภาพ ${i + 1}/${targets.length}...`);
      try {
        const { base64, mimeType } = await fetchImgBase64(src, img);
        let imgObj, alreadyCleaned, regions;
        if (cfg.provider === 'pc') {
          ({ imgObj, alreadyCleaned, regions } = await translateImageViaPC(base64, mimeType));
        } else if (cfg.provider === 'groq' || cfg.provider === 'openrouter') {
          ({ imgObj, alreadyCleaned, regions } = await translateImageViaCloud(base64, mimeType));
        } else {
          imgObj = await loadImage(`data:${mimeType};base64,${base64}`);
          alreadyCleaned = false;
          regions = await translateImageViaGemini(base64, mimeType, imgObj);
        }
        if (!img.getAttribute('data-mtt-orig-src')) {
          img.setAttribute('data-mtt-orig-src', img.currentSrc || img.src || src);
        }
        pageCache.set(img, {
          origSrc: img.getAttribute('data-mtt-orig-src'),
          imgObj,
          alreadyCleaned,
          regions
        });
        renderMangaImg(img);
        okCount++;
      } catch (err) {
        lastErr = err.message || 'แปลไม่สำเร็จ';
        setStatus(`ผิดพลาดรูป ${i + 1}: ${lastErr}`);
      }
      if (cfg.provider === 'gemini' && i < targets.length - 1) await sleep(1200);
    }

    isMangaRunning = false;
    el.allBtn.style.display = 'block';
    el.stopBtn.style.display = 'none';
    el.mini.style.display = 'none';
    if (shouldStopManga) {
      setStatus('หยุดแปลแล้ว');
    } else if (okCount === 0 && lastErr) {
      el.panel.style.display = 'flex';
      setStatus(`แปลไม่สำเร็จ: ${lastErr}`);
    } else {
      setStatus(`แปลภาพเสร็จสิ้น ${okCount}/${targets.length} รูป ✓`);
    }
  }

  el.allBtn.addEventListener('click', () => runMangaTranslate(false));
  el.curBtn.addEventListener('click', () => runMangaTranslate(true));
  el.stopBtn.addEventListener('click', () => { shouldStopManga = true; });
  el.toggleBtn.addEventListener('click', () => {
    showOriginal = !showOriginal;
    el.toggleBtn.textContent = showOriginal ? 'ดูแปลไทย' : 'ต้นฉบับ';
    for (const img of pageCache.keys()) renderMangaImg(img);
  });

  // ==================== VIDEO THAI SUBTITLE SYSTEM (iOS) ====================
  let subActive = false;
  let subTimer = null;
  let subLastText = '';
  let subPriorityBusy = false;
  let subBulkBusy = false;
  let subBulkRunning = false;
  let ytVid = '';
  let ytCues = [];
  let ytLoading = false;
  let ytLastTry = 0;
  const subCache = new Map();
  const subInFlight = new Set();

  const subOverlay = document.createElement('div');
  subOverlay.id = 'mtt-ios-sub-overlay';
  subOverlay.innerHTML = `<div class="mtt-sub-th"></div><div class="mtt-sub-en" style="display:none;"></div>`;
  document.body.appendChild(subOverlay);
  const subThEl = subOverlay.querySelector('.mtt-sub-th');
  const subEnEl = subOverlay.querySelector('.mtt-sub-en');

  const subBadge = document.createElement('div');
  subBadge.id = 'mtt-ios-sub-badge';
  document.body.appendChild(subBadge);

  function applySubFontSize(px, save = false) {
    cfg.subFontSize = Math.max(13, Math.min(48, Math.round(px)));
    subThEl.style.fontSize = `${cfg.subFontSize}px`;
    subEnEl.style.fontSize = `${Math.max(11, Math.round(cfg.subFontSize * 0.68))}px`;
    if (save) setStore('cfg', cfg);
  }

  // Touch drag-to-move subtitle on iPhone/iPad!
  let touchDrag = null;
  subOverlay.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    const rect = subOverlay.getBoundingClientRect();
    touchDrag = { sx: t.clientX, sy: t.clientY, cx: rect.left + rect.width / 2, top: rect.top };
  }, { passive: true });
  subOverlay.addEventListener('touchmove', (e) => {
    if (!touchDrag || e.touches.length !== 1) return;
    e.preventDefault();
    const t = e.touches[0];
    const nx = Math.max(30, Math.min(window.innerWidth - 30, touchDrag.cx + (t.clientX - touchDrag.sx)));
    const ny = Math.max(12, Math.min(window.innerHeight - 30, touchDrag.top + (t.clientY - touchDrag.sy)));
    subOverlay.style.left = `${Math.round(nx)}px`;
    subOverlay.style.top = `${Math.round(ny)}px`;
    subOverlay.style.bottom = '';
    cfg.subCustomPos = { leftPct: (nx / window.innerWidth) * 100, topPct: (ny / window.innerHeight) * 100 };
  }, { passive: false });
  subOverlay.addEventListener('touchend', () => {
    if (touchDrag && cfg.subCustomPos) setStore('cfg', cfg);
    touchDrag = null;
  });

  function positionSubOverlay(video) {
    if (cfg.subCustomPos) {
      subOverlay.style.left = `${cfg.subCustomPos.leftPct}%`;
      subOverlay.style.top = `${cfg.subCustomPos.topPct}%`;
      subOverlay.style.bottom = '';
      return;
    }
    if (video) {
      const r = video.getBoundingClientRect();
      if (r.width > 120 && r.height > 100) {
        subOverlay.style.left = `${Math.round(r.left + r.width / 2)}px`;
        subOverlay.style.bottom = `${Math.max(16, Math.round(window.innerHeight - r.bottom + 42))}px`;
        subOverlay.style.top = '';
        return;
      }
    }
    subOverlay.style.left = '50%';
    subOverlay.style.bottom = '84px';
    subOverlay.style.top = '';
  }

  function normCue(raw) {
    return String(raw || '').replace(/<[^>]+>/g, ' ').replace(/\[(?:Music|Applause|Laughter)\]/gi, '').replace(/\s+/g, ' ').trim();
  }

  function getYtId() {
    if (!/(^|\.)youtube\.com$/i.test(location.hostname)) return '';
    return new URLSearchParams(location.search).get('v') || '';
  }

  function extractJsonArrayAfter(str, keyToken) {
    const idx = str.indexOf(keyToken);
    if (idx < 0) return null;
    const start = str.indexOf('[', idx + keyToken.length);
    if (start < 0) return null;
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < str.length; i++) {
      const ch = str[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === '"') inStr = true;
        else if (ch === '[') depth++;
        else if (ch === ']') {
          if (--depth === 0) {
            try { return JSON.parse(str.slice(start, i + 1)); } catch (_) { return null; }
          }
        }
      }
    }
    return null;
  }

  function parseYtText(raw) {
    const t = String(raw || '').trim();
    if (!t) return [];
    const cues = [];
    if (t.startsWith('{')) {
      try {
        const j = JSON.parse(t);
        for (const ev of j.events || []) {
          if (ev.aAppend === 1 || !Array.isArray(ev.segs)) continue;
          const text = normCue(ev.segs.map((s) => s.utf8 || '').join(''));
          if (!text) continue;
          const st = (ev.tStartMs || 0) / 1000;
          cues.push({ startTime: st, endTime: st + Math.max(900, ev.dDurationMs || 2500) / 1000, text });
        }
      } catch (_) {}
    } else if (t.startsWith('<')) {
      const doc = new DOMParser().parseFromString(t, 'text/xml');
      const tmp = document.createElement('textarea');
      for (const n of doc.querySelectorAll('text')) {
        const st = parseFloat(n.getAttribute('start') || '0');
        const dur = parseFloat(n.getAttribute('dur') || '2.5');
        tmp.innerHTML = n.textContent || '';
        const text = normCue(tmp.value);
        if (text) cues.push({ startTime: st, endTime: st + dur, text });
      }
    }
    cues.sort((a, b) => a.startTime - b.startTime);
    for (let i = 0; i < cues.length - 1; i++) {
      if (cues[i].endTime > cues[i + 1].startTime) cues[i].endTime = cues[i + 1].startTime;
    }
    return cues;
  }

  async function ensureYtCues() {
    const vid = getYtId();
    if (!vid) return [];
    if (ytVid === vid && ytCues.length) return ytCues;
    if (ytLoading || Date.now() - ytLastTry < 2500) return ytCues;
    ytLoading = true;
    ytLastTry = Date.now();
    try {
      let cues = [];
      // 1. Live timedtext URL from performance buffer
      const entries = performance.getEntriesByType('resource') || [];
      let liveUrl = '';
      for (let i = entries.length - 1; i >= 0; i--) {
        if ((entries[i].name || '').includes('/api/timedtext') && entries[i].name.includes(`v=${vid}`)) {
          liveUrl = entries[i].name;
          break;
        }
      }
      if (liveUrl) {
        const uEn = new URL(liveUrl); uEn.searchParams.delete('tlang');
        const uTh = new URL(uEn.toString()); uTh.searchParams.set('tlang', 'th');
        const [enR, thR] = await Promise.all([
          fetch(uEn.toString(), { credentials: 'include' }).catch(() => null),
          cfg.subEngine === 'fast' ? fetch(uTh.toString(), { credentials: 'include' }).catch(() => null) : Promise.resolve(null)
        ]);
        if (enR?.ok) cues = parseYtText(await enR.text());
        if (cfg.subEngine === 'fast' && thR?.ok && cues.length) {
          const thCues = parseYtText(await thR.text());
          let j = 0;
          for (const c of cues) {
            while (j + 1 < thCues.length && Math.abs(thCues[j + 1].startTime - c.startTime) <= Math.abs(thCues[j].startTime - c.startTime)) j++;
            if (thCues[j] && Math.abs(thCues[j].startTime - c.startTime) <= 1.8) subCache.set(c.text, thCues[j].text);
          }
        }
      }
      // 2. Fallback watch page captionTracks
      if (!cues.length) {
        const r = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`, { credentials: 'include' });
        const tracks = extractJsonArrayAfter(await r.text(), '"captionTracks":');
        if (Array.isArray(tracks) && tracks.length) {
          const ch = tracks.find((t) => /^en/i.test(t.languageCode || '')) || tracks[0];
          if (ch?.baseUrl) {
            const base = ch.baseUrl.replace(/&fmt=[^&]+/g, '');
            const sep = base.includes('?') ? '&' : '?';
            const tr = await fetch(`${base}${sep}fmt=srv1`, { credentials: 'include' });
            if (tr.ok) cues = parseYtText(await tr.text());
          }
        }
      }
      if (cues.length) {
        ytVid = vid;
        ytCues = cues;
      }
      return cues;
    } catch (_) {
      return [];
    } finally {
      ytLoading = false;
    }
  }

  function getActiveVideo() {
    const vs = Array.from(document.querySelectorAll('video'));
    return vs.find((v) => !v.paused && v.readyState >= 2) || vs[0] || null;
  }

  function getTimedCues(video) {
    if (video?.textTracks?.length) {
      const tracks = Array.from(video.textTracks);
      let tr = tracks.find((t) => t.mode === 'showing') || tracks.find((t) => t.mode === 'hidden') || tracks[0];
      if (tr && tr.mode === 'disabled') { try { tr.mode = 'hidden'; } catch (_) {} }
      if (tr?.cues?.length) {
        return Array.from(tr.cues).map((c) => ({ startTime: c.startTime, endTime: c.endTime, text: normCue(c.text) })).filter((c) => c.text);
      }
    }
    const vid = getYtId();
    return vid && ytVid === vid ? ytCues : [];
  }

  async function requestSubBatch(texts, isPriority = false) {
    const unique = texts.filter((t) => t && !subCache.has(t) && !subInFlight.has(t));
    if (!unique.length) return;
    if (isPriority && subPriorityBusy) return;
    if (!isPriority && subBulkBusy) return;
    if (isPriority) subPriorityBusy = true; else subBulkBusy = true;
    unique.forEach((t) => subInFlight.add(t));
    try {
      const lines = unique.map((text, idx) => ({ id: idx + 1, text }));
      const trs = cfg.subEngine === 'fast' ? await translateLinesFast(lines) : await translateLinesAI(lines);
      for (const item of trs) {
        const src = lines[item.id - 1]?.text;
        if (src && item.thai) subCache.set(src, item.thai);
      }
      if (subActive && subLastText && subCache.has(subLastText)) {
        renderSub(subLastText, getActiveVideo());
      }
    } catch (err) {
      setStatus(`ซับไทย: ${err.message}`);
    } finally {
      unique.forEach((t) => subInFlight.delete(t));
      if (isPriority) subPriorityBusy = false; else subBulkBusy = false;
    }
  }

  function renderSub(enText, video) {
    if (!subActive || !enText) {
      subOverlay.style.display = 'none';
      return;
    }
    positionSubOverlay(video);
    subThEl.textContent = subCache.get(enText) || '...';
    subOverlay.style.display = 'flex';
    if (cfg.subDual) {
      subEnEl.textContent = enText;
      subEnEl.style.display = 'block';
    } else {
      subEnEl.style.display = 'none';
    }
  }

  function tickSubs() {
    if (!subActive) return;
    const video = getActiveVideo();
    const vid = getYtId();
    if (vid && ytVid !== vid) { ytCues = []; ensureYtCues(); }
    const cues = getTimedCues(video);
    let cur = '', next = '';
    if (cues.length && video) {
      const now = video.currentTime || 0;
      const idx = cues.findIndex((c) => now >= c.startTime && now <= c.endTime);
      if (idx >= 0) {
        cur = cues[idx].text;
        if (idx + 1 < cues.length) next = cues[idx + 1].text;
      }
    } else {
      const segs = Array.from(document.querySelectorAll('.ytp-caption-segment, .vjs-text-track-cue'));
      cur = normCue(segs.map((n) => n.textContent || '').join(' '));
    }

    if (cur) {
      subLastText = cur;
      renderSub(cur, video);
      if (!subCache.has(cur) && !subInFlight.has(cur) && !subPriorityBusy) {
        const urgent = [cur];
        if (next && !subCache.has(next)) urgent.push(next);
        requestSubBatch(urgent, true);
      }
    } else {
      subLastText = '';
      subOverlay.style.display = 'none';
    }
  }

  async function runSubPretranslate() {
    if (subBulkRunning) return;
    subBulkRunning = true;
    try {
      while (subActive) {
        const video = getActiveVideo();
        let cues = getTimedCues(video);
        if (!cues.length && getYtId()) cues = await ensureYtCues();
        if (!cues.length) { await sleep(1000); continue; }
        const now = video ? (video.currentTime || 0) : 0;
        let si = cues.findIndex((c) => c.endTime >= now);
        if (si < 0) si = 0;
        const ordered = [...cues.slice(si), ...cues.slice(0, si)];
        const uniq = [...new Set(ordered.map((c) => c.text).filter(Boolean))];
        const todo = uniq.filter((t) => !subCache.has(t) && !subInFlight.has(t));
        const done = uniq.length - todo.length;
        const pct = uniq.length ? Math.round((done / uniq.length) * 100) : 0;

        if (!todo.length && uniq.length) {
          subBadge.textContent = `✅ ซับไทยครบทั้งคลิป ${uniq.length}/${uniq.length} (100%)`;
          subBadge.style.color = '#34d399';
          subBadge.style.display = 'block';
          setTimeout(() => { if (subBadge.textContent.startsWith('✅')) subBadge.style.display = 'none'; }, 3500);
          await sleep(3000);
          continue;
        }
        subBadge.textContent = `${cfg.subEngine === 'fast' ? '⚡' : '🤖'} แปลล่วงหน้า ${done}/${uniq.length} (${pct}%)`;
        subBadge.style.color = '#e2e8f0';
        subBadge.style.display = 'block';
        if (subPriorityBusy) { await sleep(200); continue; }
        await requestSubBatch(todo.slice(0, cfg.subEngine === 'fast' ? 20 : 8), false);
        await sleep(100);
      }
    } finally {
      subBulkRunning = false;
    }
  }

  function startSubs() {
    subActive = true;
    document.documentElement.classList.add('mtt-ios-hide-native-subs');
    const ytCc = document.querySelector('.ytp-subtitles-button[aria-pressed="false"]');
    if (ytCc) { try { ytCc.click(); } catch (_) {} }
    el.subBtn.textContent = 'ปิดซับไทย';
    el.subBtn.classList.replace('mtt-ios-btn-purple', 'mtt-ios-btn-green');
    el.subModeBtn.style.display = 'block';
    el.dualBtn.style.display = 'block';
    el.resetPosBtn.style.display = 'block';
    setStatus('เปิดซับไทยแล้ว (ใช้นิ้วลากย้ายตำแหน่งซับได้)');
    if (subTimer) clearInterval(subTimer);
    subTimer = setInterval(tickSubs, 180);
    tickSubs();
    runSubPretranslate();
  }

  function stopSubs() {
    subActive = false;
    document.documentElement.classList.remove('mtt-ios-hide-native-subs');
    if (subTimer) { clearInterval(subTimer); subTimer = null; }
    subOverlay.style.display = 'none';
    subBadge.style.display = 'none';
    el.subBtn.textContent = 'ซับไทยวิดีโอ';
    el.subBtn.classList.replace('mtt-ios-btn-green', 'mtt-ios-btn-purple');
    el.subModeBtn.style.display = 'none';
    el.dualBtn.style.display = 'none';
    el.resetPosBtn.style.display = 'none';
    setStatus('ปิดซับไทยแล้ว');
  }

  el.subBtn.addEventListener('click', () => (subActive ? stopSubs() : startSubs()));
  el.subModeBtn.addEventListener('click', () => {
    cfg.subEngine = cfg.subEngine === 'fast' ? 'ai' : 'fast';
    setStore('cfg', cfg);
    el.subModeBtn.textContent = cfg.subEngine === 'fast' ? '⚡ ไว' : '🤖 AI';
    subCache.clear();
    ytVid = '';
    ytCues = [];
    setStatus(cfg.subEngine === 'fast' ? 'สลับเป็นซับโหมดไว ⚡' : 'สลับเป็นซับโหมด AI 🤖');
  });
  el.dualBtn.addEventListener('click', () => {
    cfg.subDual = !cfg.subDual;
    setStore('cfg', cfg);
    el.dualBtn.textContent = cfg.subDual ? 'ไทยล้วน' : '2 ภาษา';
    if (subActive && subLastText) renderSub(subLastText, getActiveVideo());
  });
  el.decBtn.addEventListener('click', () => {
    if (subActive) { applySubFontSize(cfg.subFontSize - 3, true); }
    else { cfg.fontScale = Math.max(70, (cfg.fontScale || 100) - 15); setStore('cfg', cfg); for (const i of pageCache.keys()) renderMangaImg(i); }
  });
  el.incBtn.addEventListener('click', () => {
    if (subActive) { applySubFontSize(cfg.subFontSize + 3, true); }
    else { cfg.fontScale = Math.min(220, (cfg.fontScale || 100) + 15); setStore('cfg', cfg); for (const i of pageCache.keys()) renderMangaImg(i); }
  });
  el.resetPosBtn.addEventListener('click', () => {
    cfg.subCustomPos = null;
    setStore('cfg', cfg);
    positionSubOverlay(getActiveVideo());
  });
})();
