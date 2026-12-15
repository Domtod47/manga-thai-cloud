// Injected into the active tab to collect manga/manhwa images in reading order
(() => {
  const MIN_WIDTH = 280;
  const MIN_HEIGHT = 200;

  const imgs = Array.from(document.querySelectorAll('img'));
  const seen = new Set();
  const results = [];

  for (const img of imgs) {
    const src =
      img.currentSrc ||
      img.getAttribute('data-src') ||
      img.getAttribute('data-lazy-src') ||
      img.getAttribute('data-original') ||
      img.src;

    if (!src || src.startsWith('data:image/svg') || seen.has(src)) continue;

    const rect = img.getBoundingClientRect();
    const w = Math.max(img.naturalWidth || 0, rect.width || 0);
    const h = Math.max(img.naturalHeight || 0, rect.height || 0);
    const isBlob = src.startsWith('blob:');

    // Filter out avatars, logos, icons, and tiny banners (always keep blob: manga pages)
    if (!isBlob && (w < MIN_WIDTH || h < MIN_HEIGHT)) continue;

    // Filter out obvious non-manga images by URL hints
    const lower = src.toLowerCase();
    if (
      lower.includes('logo') ||
      lower.includes('avatar') ||
      lower.includes('banner') ||
      lower.includes('discord') ||
      lower.includes('patreon')
    ) {
      continue;
    }

    seen.add(src);
    const id = `mtt-${results.length}`;
    img.setAttribute('data-mtt-id', id);
    if (!img.getAttribute('data-mtt-orig-src')) {
      img.setAttribute('data-mtt-orig-src', img.src || src);
      if (img.srcset) img.setAttribute('data-mtt-orig-srcset', img.srcset);
    }

    results.push({
      id,
      url: src,
      width: w,
      height: h,
      top: rect.top + window.scrollY
    });
  }

  // Sort top-to-bottom as they appear on the page
  results.sort((a, b) => a.top - b.top);

  return {
    title: document.title || location.hostname,
    pageUrl: location.href,
    images: results.map(({ id, url, width, height }) => ({ id, url, width, height }))
  };
})();
