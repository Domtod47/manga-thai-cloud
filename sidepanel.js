const els = {
  chapterTitle: document.getElementById('chapterTitle'),
  statusSubtitle: document.getElementById('statusSubtitle'),
  settingsBtn: document.getElementById('settingsBtn'),
  settingsPanel: document.getElementById('settingsPanel'),
  apiKeyInput: document.getElementById('apiKeyInput'),
  modelSelect: document.getElementById('modelSelect'),
  refreshModelsBtn: document.getElementById('refreshModelsBtn'),
  delayInput: document.getElementById('delayInput'),
  fontScaleInput: document.getElementById('fontScaleInput'),
  fontScaleVal: document.getElementById('fontScaleVal'),
  saveSettingsBtn: document.getElementById('saveSettingsBtn'),
  progressBarFill: document.getElementById('progressBarFill'),
  progressPercent: document.getElementById('progressPercent'),
  pageCounter: document.getElementById('pageCounter'),
  startBtn: document.getElementById('startBtn'),
  stopBtn: document.getElementById('stopBtn'),
  toggleOriginalBtn: document.getElementById('toggleOriginalBtn'),
  readerContainer: document.getElementById('readerContainer'),
  emptyState: document.getElementById('emptyState')
};

let isRunning = false;
let shouldStop = false;
let showOriginal = false;
let activeTabId = null;
let renderedPages = []; // { id, img, canvas, regions, statusEl }

const thaiSegmenter =
  typeof Intl !== 'undefined' && Intl.Segmenter
    ? new Intl.Segmenter('th', { granularity: 'word' })
    : null;

// Load saved settings
chrome.storage.local.get(['apiKey', 'model', 'delaySec', 'fontScale'], (res) => {
  if (res.apiKey) els.apiKeyInput.value = res.apiKey;
  if (res.delaySec) els.delayInput.value = res.delaySec;
  if (res.fontScale) {
    els.fontScaleInput.value = res.fontScale;
    els.fontScaleVal.textContent = `${res.fontScale}%`;
  }
  if (res.apiKey) {
    fetchAndPopulateModels(res.apiKey, res.model);
  } else {
    if (res.model) els.modelSelect.value = res.model;
    els.settingsPanel.classList.remove('hidden');
  }
});

els.refreshModelsBtn.addEventListener('click', () => {
  const key = els.apiKeyInput.value.trim();
  if (!key) {
    els.statusSubtitle.textContent = 'กรุณาใส่ API Key ก่อนกดดึงรายชื่อรุ่น';
    return;
  }
  fetchAndPopulateModels(key, els.modelSelect.value);
});

async function fetchAndPopulateModels(apiKey, preferredModel) {
  els.refreshModelsBtn.disabled = true;
  els.statusSubtitle.textContent = 'กำลังดึงรายชื่อ Model จาก Gemini API...';
  try {
    const res = await sendMessageAsync({ type: 'LIST_GEMINI_MODELS', apiKey });
    if (!res.ok || !res.models?.length) {
      throw new Error(res.error || 'ไม่พบรายชื่อรุ่น');
    }

    const current = preferredModel || els.modelSelect.value;
    els.modelSelect.innerHTML = '';
    for (const m of res.models) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.id;
      els.modelSelect.appendChild(opt);
    }

    if (res.models.some((m) => m.id === current)) {
      els.modelSelect.value = current;
    } else {
      const flashDefault = res.models.find((m) => m.id.includes('flash')) || res.models[0];
      if (flashDefault) els.modelSelect.value = flashDefault.id;
    }
    els.statusSubtitle.textContent = `โหลดรายชื่อ Model สำเร็จ (${res.models.length} รุ่น)`;
  } catch (err) {
    els.statusSubtitle.textContent = `ดึงรายชื่อรุ่นไม่สำเร็จ: ${err.message}`;
  } finally {
    els.refreshModelsBtn.disabled = false;
  }
}

els.settingsBtn.addEventListener('click', () => {
  els.settingsPanel.classList.toggle('hidden');
});

els.fontScaleInput.addEventListener('input', () => {
  els.fontScaleVal.textContent = `${els.fontScaleInput.value}%`;
  rerenderAllPages();
});

els.saveSettingsBtn.addEventListener('click', () => {
  const settings = {
    apiKey: els.apiKeyInput.value.trim(),
    model: els.modelSelect.value,
    delaySec: Math.max(1, parseFloat(els.delayInput.value) || 4),
    fontScale: parseInt(els.fontScaleInput.value, 10) || 100
  };
  chrome.storage.local.set(settings, () => {
    els.settingsPanel.classList.add('hidden');
    els.statusSubtitle.textContent = 'บันทึกการตั้งค่าแล้ว พร้อมใช้งาน';
    if (settings.apiKey) {
      fetchAndPopulateModels(settings.apiKey, settings.model);
    }
    rerenderAllPages();
  });
});

els.toggleOriginalBtn.addEventListener('click', () => {
  showOriginal = !showOriginal;
  els.toggleOriginalBtn.textContent = showOriginal ? 'ดูแปลไทย' : 'ดูต้นฉบับ';
  rerenderAllPages();
});

els.stopBtn.addEventListener('click', () => {
  shouldStop = true;
  els.statusSubtitle.textContent = 'กำลังหยุด...';
});

els.startBtn.addEventListener('click', startTranslation);

async function startTranslation() {
  if (isRunning) return;

  const apiKey = els.apiKeyInput.value.trim();
  if (!apiKey) {
    els.settingsPanel.classList.remove('hidden');
    els.statusSubtitle.textContent = 'กรุณาใส่ Gemini API Key ก่อนเริ่มแปล';
    return;
  }

  const model = els.modelSelect.value;
  const delayMs = Math.max(1000, (parseFloat(els.delayInput.value) || 4) * 1000);

  isRunning = true;
  shouldStop = false;
  showOriginal = false;
  els.toggleOriginalBtn.textContent = 'ดูต้นฉบับ';
  els.startBtn.classList.add('hidden');
  els.stopBtn.classList.remove('hidden');
  els.statusSubtitle.textContent = 'กำลังสแกนหารูปการ์ตูนในหน้าเว็บ...';

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('ไม่พบแท็บที่เปิดอยู่');
    activeTabId = tab.id;

    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js']
    });

    const scanResult = injection?.result;
    if (!scanResult || !scanResult.images?.length) {
      throw new Error('ไม่พบรูปการ์ตูนในหน้านี้ (ลองเลื่อนหน้าเว็บให้รูปโหลดก่อน)');
    }

    els.chapterTitle.textContent = scanResult.title;
    const total = scanResult.images.length;
    updateProgress(0, total);

    // Prepare reader DOM
    els.readerContainer.innerHTML = '';
    renderedPages = [];

    for (let i = 0; i < total; i++) {
      const wrap = document.createElement('div');
      wrap.className = 'page-item';

      const canvas = document.createElement('canvas');
      const statusEl = document.createElement('div');
      statusEl.className = 'page-status-bar';
      statusEl.textContent = `รอคิว #${i + 1}`;

      wrap.appendChild(canvas);
      wrap.appendChild(statusEl);
      els.readerContainer.appendChild(wrap);

      renderedPages.push({
        id: scanResult.images[i].id,
        url: scanResult.images[i].url,
        img: null,
        canvas,
        regions: [],
        statusEl
      });
    }

    els.toggleOriginalBtn.disabled = false;

    for (let i = 0; i < total; i++) {
      if (shouldStop) break;

      const page = renderedPages[i];
      page.statusEl.textContent = `กำลังโหลดภาพ #${i + 1}...`;
      els.statusSubtitle.textContent = `กำลังแปลภาพที่ ${i + 1} จาก ${total}...`;

      try {
        const fetched = await sendMessageAsync({
          type: 'FETCH_IMAGE_AS_BASE64',
          url: page.url
        });

        if (!fetched.ok) throw new Error(fetched.error || 'โหลดภาพไม่สำเร็จ');

        const dataUrl = `data:${fetched.mimeType};base64,${fetched.base64}`;
        const img = await loadImage(dataUrl);
        page.img = img;
        drawPage(page);

        page.statusEl.textContent = `กำลังแปล #${i + 1}...`;

        const translated = await translateWithRetry({
          apiKey,
          model,
          base64: fetched.base64,
          mimeType: fetched.mimeType,
          extraContext: scanResult.title
        }, page.statusEl);

        page.regions = Array.isArray(translated?.regions) ? translated.regions : [];
        drawPage(page);

        page.statusEl.classList.add('done');
        page.statusEl.textContent =
          page.regions.length > 0 ? `แปลแล้ว (${page.regions.length} จุด)` : 'ไม่มีข้อความ';
      } catch (err) {
        page.statusEl.classList.add('error');
        page.statusEl.textContent = `ข้าม #${i + 1}: ${err.message.slice(0, 40)}`;
      }

      updateProgress(i + 1, total);

      // Delay between requests for Free Tier rate limit
      if (i < total - 1 && !shouldStop) {
        await sleep(delayMs);
      }
    }

    els.statusSubtitle.textContent = shouldStop
      ? 'หยุดการแปลแล้ว'
      : `แปลเสร็จสิ้นทั้งหมด ${total} รูป!`;
  } catch (err) {
    els.statusSubtitle.textContent = `เกิดข้อผิดพลาด: ${err.message}`;
  } finally {
    isRunning = false;
    els.startBtn.classList.remove('hidden');
    els.stopBtn.classList.add('hidden');
  }
}

async function translateWithRetry(payload, statusEl) {
  let attempt = 0;
  while (attempt < 3) {
    if (shouldStop) throw new Error('หยุดโดยผู้ใช้');
    attempt++;
    const res = await sendMessageAsync({
      type: 'TRANSLATE_IMAGE_GEMINI',
      payload
    });

    if (res.ok) return res.data;

    // Rate limit (429) -> wait and retry automatically
    if (res.status === 429 && attempt < 3) {
      const waitSec = 15 * attempt;
      statusEl.textContent = `ติดลิมิตฟรี รอ ${waitSec} วิ...`;
      await sleep(waitSec * 1000);
      continue;
    }

    throw new Error(res.error || 'แปลไม่สำเร็จ');
  }
  throw new Error('ติดลิมิต API เกินกำหนด');
}

function rerenderAllPages() {
  for (const page of renderedPages) {
    if (page.img) drawPage(page);
  }
}

function drawPage(page) {
  const { img, canvas, regions } = page;
  if (!img) return;

  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  ctx.drawImage(img, 0, 0);

  if (showOriginal || !regions || regions.length === 0) {
    if (regions && regions.length > 0) {
      applyPageToWebTab(page, true);
    }
    return;
  }

  const fontScale = (parseInt(els.fontScaleInput.value, 10) || 100) / 100;

  for (const region of regions) {
    if (!region.box_2d || region.box_2d.length !== 4 || !region.thai) continue;

    const [ymin, xmin, ymax, xmax] = region.box_2d;
    const x = Math.max(0, (xmin / 1000) * canvas.width);
    const y = Math.max(0, (ymin / 1000) * canvas.height);
    const w = Math.max(10, ((xmax - xmin) / 1000) * canvas.width);
    const h = Math.max(10, ((ymax - ymin) / 1000) * canvas.height);

    // Seamless background inpainting (no hard white rectangle!)
    inpaintRegion(ctx, img, x, y, w, h, canvas.width, canvas.height, region.is_dark_bg);

    // Render Thai text fitted cleanly inside the region
    drawFittedThaiText(
      ctx,
      region.thai.trim(),
      x,
      y,
      w,
      h,
      canvas.width,
      region.is_dark_bg,
      fontScale
    );
  }

  // Apply translated image directly onto the webpage's <img> element
  applyPageToWebTab(page, false);
}

function inpaintRegion(ctx, img, x, y, w, h, maxW, maxH, isDarkBg) {
  const rx = Math.max(0, Math.round(x));
  const ry = Math.max(0, Math.round(y));
  const rw = Math.min(maxW - rx, Math.max(8, Math.round(w)));
  const rh = Math.min(maxH - ry, Math.max(8, Math.round(h)));

  // Check if the region sits on a pure white speech bubble
  const topY = Math.max(0, ry - 3);
  const botY = Math.min(maxH - 1, ry + rh + 2);
  let isPureWhiteBubble = false;
  if (!isDarkBg) {
    try {
      const pTop = ctx.getImageData(Math.min(maxW - 1, rx + Math.round(rw / 2)), topY, 1, 1).data;
      const pBot = ctx.getImageData(Math.min(maxW - 1, rx + Math.round(rw / 2)), botY, 1, 1).data;
      const lumTop = 0.299 * pTop[0] + 0.587 * pTop[1] + 0.114 * pTop[2];
      const lumBot = 0.299 * pBot[0] + 0.587 * pBot[1] + 0.114 * pBot[2];
      if (lumTop > 235 && lumBot > 235) isPureWhiteBubble = true;
    } catch (_) {}
  }

  ctx.save();
  drawRoundedRect(ctx, rx, ry, rw, rh, Math.min(16, rw * 0.2, rh * 0.2));
  ctx.clip();

  if (isPureWhiteBubble) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(rx, ry, rw, rh);
  } else {
    // Seamless edge-stretch + blur inpainting: stretches top & bottom background strips
    // across the text area so gradients and scenic backgrounds remain intact
    const stripH = Math.max(2, Math.min(6, Math.round(rh * 0.08)));
    const srcTopY = Math.max(0, ry - stripH);
    const srcBotY = Math.min(maxH - stripH, ry + rh);
    const halfH = Math.ceil(rh / 2);

    ctx.filter = 'blur(8px)';
    ctx.drawImage(img, rx, srcTopY, rw, stripH, rx - 6, ry - 6, rw + 12, halfH + 10);
    ctx.drawImage(img, rx, srcBotY, rw, stripH, rx - 6, ry + halfH - 4, rw + 12, rh - halfH + 10);
    ctx.filter = 'none';
  }
  ctx.restore();
}

function applyPageToWebTab(page, restoreOriginal) {
  if (!activeTabId || !page.id) return;
  const dataUrl = restoreOriginal ? null : page.canvas.toDataURL('image/jpeg', 0.92);

  chrome.scripting
    .executeScript({
      target: { tabId: activeTabId },
      args: [page.id, page.url, dataUrl, restoreOriginal],
      func: (imgId, origUrl, newSrc, restore) => {
        const allImgs = Array.from(document.querySelectorAll('img'));
        const targets = allImgs.filter(
          (img) =>
            img.getAttribute('data-mtt-id') === imgId ||
            img.getAttribute('data-mtt-orig-src') === origUrl ||
            img.currentSrc === origUrl ||
            img.src === origUrl
        );

        for (const img of targets) {
          if (!img.getAttribute('data-mtt-orig-src')) {
            img.setAttribute('data-mtt-orig-src', img.currentSrc || img.src || origUrl);
            if (img.srcset) img.setAttribute('data-mtt-orig-srcset', img.srcset);
          }
          if (restore) {
            const orig = img.getAttribute('data-mtt-orig-src');
            const origSrcset = img.getAttribute('data-mtt-orig-srcset');
            if (orig) img.src = orig;
            if (origSrcset) img.srcset = origSrcset;
          } else if (newSrc) {
            img.removeAttribute('srcset');
            img.src = newSrc;
          }
        }
      }
    })
    .catch(() => {});
}

function sampleDarkBgColor(ctx, x, y, w, h, maxW, maxH) {
  try {
    const ix = Math.min(maxW - 1, Math.max(0, Math.round(x + w / 2)));
    const iy = Math.min(maxH - 1, Math.max(0, Math.round(y + 2)));
    const pixel = ctx.getImageData(ix, iy, 1, 1).data;
    const lum = 0.299 * pixel[0] + 0.587 * pixel[1] + 0.114 * pixel[2];
    if (lum < 90) {
      return `rgb(${pixel[0]}, ${pixel[1]}, ${pixel[2]})`;
    }
  } catch (_) {}
  return '#141418';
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

function segmentThaiWords(text) {
  if (!thaiSegmenter) return text.split(/(\s+)/);
  return Array.from(thaiSegmenter.segment(text), (s) => s.segment);
}

function wrapThaiText(ctx, text, maxWidth) {
  const words = segmentThaiWords(text);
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

function drawFittedThaiText(ctx, text, x, y, w, h, pageWidth, isDarkBg, fontScale) {
  const fontFamily = "'Sarabun', 'Noto Sans Thai', 'Segoe UI', Tahoma, sans-serif";
  // Base font size on overall page width so small bubbles still scale properly with the slider
  const baseSize = Math.max(16, Math.round(pageWidth * 0.024 * fontScale));
  const maxFontSize = Math.min(72, Math.max(baseSize, Math.round(Math.min(w, h) * 0.45 * fontScale)));
  const minFontSize = Math.max(12, Math.round(12 * fontScale));

  let chosenSize = minFontSize;
  let chosenLines = [text];
  const innerW = Math.max(24, w * 0.92);
  const innerH = Math.max(24, h * 0.94);

  for (let size = maxFontSize; size >= minFontSize; size -= 1) {
    ctx.font = `700 ${size}px ${fontFamily}`;
    const lines = wrapThaiText(ctx, text, innerW);
    const lineHeight = size * 1.28;
    const totalH = lines.length * lineHeight;
    const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width));

    if (totalH <= innerH && maxLineW <= innerW * 1.08) {
      chosenSize = size;
      chosenLines = lines;
      break;
    }
    chosenSize = size;
    chosenLines = lines;
  }

  ctx.save();
  ctx.font = `700 ${chosenSize}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lineHeight = chosenSize * 1.28;
  const totalH = chosenLines.length * lineHeight;
  const startY = y + h / 2 - totalH / 2 + lineHeight / 2;
  const centerX = x + w / 2;

  // Subtle contrast outline so text stays readable over blurred/gradient backgrounds
  ctx.fillStyle = isDarkBg ? '#ffffff' : '#111111';
  ctx.strokeStyle = isDarkBg ? 'rgba(0,0,0,0.85)' : 'rgba(255,255,255,0.85)';
  ctx.lineWidth = Math.max(2, chosenSize * 0.12);
  ctx.lineJoin = 'round';

  for (let i = 0; i < chosenLines.length; i++) {
    const ly = startY + i * lineHeight;
    ctx.strokeText(chosenLines[i], centerX, ly);
    ctx.fillText(chosenLines[i], centerX, ly);
  }
  ctx.restore();
}

function updateProgress(done, total) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  els.progressBarFill.style.width = `${pct}%`;
  els.progressPercent.textContent = `${pct}%`;
  els.pageCounter.textContent = `${done} / ${total} รูป`;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('ไม่สามารถแสดงผลภาพได้'));
    img.src = src;
  });
}

function sendMessageAsync(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (res) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
      } else {
        resolve(res || { ok: false, error: 'ไม่มีการตอบกลับจาก background' });
      }
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
