import { chromium } from 'playwright';

const args = Object.fromEntries(process.argv.slice(2).map((part) => {
  const [key, ...rest] = part.replace(/^--/, '').split('=');
  return [key, rest.join('=') || '1'];
}));

const route = args.route || 'home';
const width = Number(args.width || 1440);
const height = Number(args.height || 900);
const focus = args.focus === '1';

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
await context.addInitScript(() => {
  localStorage.setItem('brain-upgrade:v1', JSON.stringify({
    savedAt: Date.now(),
    settings: { name: 'Dilan Perera', theme: 'light' },
    tasks: [], day: null, stats: null, notes: [], goals: {}, train: {}, month: {}, queue: [],
  }));
});
const page = await context.newPage();
await page.goto(`http://127.0.0.1:3000/#/${route}`, { waitUntil: 'networkidle' });
await page.waitForSelector('#main .panel, #main .exercise-list', { timeout: 15000 });
await page.waitForTimeout(500);

const layout = await page.evaluate(() => {
  const rect = (node) => {
    const r = node.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const visible = (node) => {
    const style = getComputedStyle(node);
    const r = node.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || r.width <= 0 || r.height <= 0) return false;
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const ps = getComputedStyle(parent);
      if (!['auto', 'scroll', 'hidden'].includes(ps.overflowY) && !['auto', 'scroll', 'hidden'].includes(ps.overflowX)) continue;
      const pr = parent.getBoundingClientRect();
      if (r.bottom <= pr.top + 1 || r.top >= pr.bottom - 1 || r.right <= pr.left + 1 || r.left >= pr.right - 1) return false;
    }
    return true;
  };
  const label = (node) => (node.getAttribute('aria-label') || node.getAttribute('title') || node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 48);

  const overflow = [];
  const clipped = [];
  document.querySelectorAll('body *').forEach((node) => {
    if (!visible(node) || node.classList.contains('visually-hidden')) return;
    const style = getComputedStyle(node);
    if (node.scrollWidth > node.clientWidth + 2 && !['auto', 'scroll', 'hidden'].includes(style.overflowX)) {
      overflow.push({ tag: node.tagName.toLowerCase(), cls: String(node.className).slice(0, 60), scroll: node.scrollWidth, client: node.clientWidth });
    }
    if (node.children.length === 0 && node.scrollWidth > node.clientWidth + 2 && node.textContent.trim()) {
      clipped.push({ text: node.textContent.trim().slice(0, 40), scroll: node.scrollWidth, client: node.clientWidth });
    }
  });

  const panels = [...document.querySelectorAll('#main .panel, #main .exercise')].map((panel) => {
    const p = rect(panel);
    const kids = [...panel.querySelectorAll('*')].filter(visible);
    const bottom = kids.length ? Math.max(...kids.map((kid) => kid.getBoundingClientRect().bottom)) : p.y;
    const empty = Math.max(0, Math.round((p.y + p.h - bottom) / p.h * 100));
    return { cls: String(panel.className).slice(0, 60), rect: p, emptyPercent: empty };
  });

  const controls = [...document.querySelectorAll('button, input, textarea, select, a[href]')].filter(visible).map((node) => ({
    tag: node.tagName.toLowerCase(),
    label: label(node),
    rect: rect(node),
    inViewport: rect(node).x >= -2 && rect(node).x + rect(node).w <= window.innerWidth + 2,
    focusable: node.tabIndex >= 0,
    named: Boolean(node.getAttribute('aria-label') || node.getAttribute('title') || node.textContent.trim() || node.labels?.length || node.getAttribute('placeholder')),
  }));

  const overlaps = [];
  const leaves = [...document.querySelectorAll('#main button, #main h1, #main h2, #main p, #main .day-number, #main .round-item, #main .exercise-copy, #main .timeline-title')].filter(visible);
  for (let i = 0; i < leaves.length; i += 1) {
    for (let j = i + 1; j < leaves.length; j += 1) {
      const a = leaves[i]; const b = leaves[j];
      if (a.contains(b) || b.contains(a)) continue;
      const ra = a.getBoundingClientRect(); const rb = b.getBoundingClientRect();
      const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (ox > 6 && oy > 6) overlaps.push({ a: label(a), b: label(b), ox: Math.round(ox), oy: Math.round(oy) });
    }
  }

  return {
    viewport: { width: window.innerWidth, height: window.innerHeight, scrollHeight: document.documentElement.scrollHeight },
    overflow,
    clipped,
    panels,
    controls,
    overlaps: overlaps.slice(0, 20),
  };
});

let focusReport = [];
if (focus) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const seen = [];
  for (let i = 0; i < 80; i += 1) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      return {
        tag: el.tagName.toLowerCase(),
        label: (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 36),
        outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
      };
    });
    if (!info) break;
    const key = `${info.tag}:${info.label}`;
    if (!seen.some((item) => item.key === key)) seen.push({ key, ...info });
    if (seen.length >= 40) break;
  }
  focusReport = seen.map(({ key, ...rest }) => rest).filter((item) => !item.outline.startsWith('none'));
}

const focusIssues = focusReport.length ? focusReport.filter((item) => !/solid/.test(item.outline) || !/3px/.test(item.outline)) : 'not checked';
const result = { route, ...layout, focusVisibleCount: focusReport.length, focusOutOfCompliance: focusIssues };
if (args.brief === '1') {
  console.log(JSON.stringify({
    route,
    viewport: layout.viewport,
    overflow: layout.overflow,
    clipped: layout.clipped,
    emptyPanels: layout.panels.filter((panel) => panel.emptyPercent > 30),
    badControls: layout.controls.filter((control) => !control.inViewport || !control.focusable || !control.named)
      .filter((control) => !control.label.match(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) \d/)),
    overlaps: layout.overlaps,
    focusVisibleCount: focusReport.length,
    focusOutOfCompliance: focusIssues,
  }, null, 2));
} else {
  console.log(JSON.stringify(result, null, 2));
}
await browser.close();
