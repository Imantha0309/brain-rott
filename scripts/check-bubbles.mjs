import { chromium } from 'playwright';

const base = 'http://127.0.0.1:3000';
const browser = await chromium.launch({ headless: true });
const results = [];
const check = (name, pass, detail = '') => results.push({ check: name, pass, detail });

async function makePage(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${base}/#/home`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.bubbles .bubble');
  return { context, page, errors };
}

const session = await makePage();
const { page, errors } = session;

check('fixed background layer', await page.evaluate(() => {
  const layer = document.querySelector('.bubbles');
  const style = getComputedStyle(layer);
  return layer.getAttribute('aria-hidden') === 'true'
    && style.position === 'fixed' && style.top === '0px' && style.left === '0px'
    && style.right === '0px' && style.bottom === '0px'
    && style.zIndex === '-1' && style.pointerEvents === 'none'
    && style.overflow === 'hidden' && style.contain.includes('layout')
    && style.contain.includes('paint');
}));

check('desktop starts with 14 calm bubbles', await page.locator('.bubbles .bubble:not([data-temporary])').count() === 14);
check('screen is populated on load', await page.evaluate(() => {
  const bubbles = [...document.querySelectorAll('.bubbles .bubble')];
  return bubbles.filter((node) => Number(getComputedStyle(node).opacity) > .05).length >= 6;
}));
check('bubble timing does not sync', await page.evaluate(() => {
  const pairs = [...document.querySelectorAll('.bubbles .bubble:not([data-temporary])')].map((node) => {
    const style = getComputedStyle(node);
    return `${style.animationDuration}/${style.animationDelay}`;
  });
  return new Set(pairs).size === pairs.length;
}));
check('bubble colours stay inside the palette', await page.evaluate(() => {
  const tones = [...document.querySelectorAll('.bubbles .bubble:not([data-temporary])')].map((node) => [...node.classList]
    .find((name) => /^bubble--(sage|paper|yellow|outline)$/.test(name)));
  const yellow = tones.filter((tone) => tone === 'bubble--yellow').length;
  return tones.every(Boolean) && yellow <= Math.floor(tones.length / 10 + .5);
}));
check('blur and near depth are capped', await page.evaluate(() => {
  const bubbles = [...document.querySelectorAll('.bubbles .bubble:not([data-temporary])')];
  return bubbles.filter((node) => node.classList.contains('has-blur')).length <= 6
    && bubbles.filter((node) => node.classList.contains('bubble--near')).length <= 3;
}));
check('bubbles do not own focus', await page.evaluate(() => document.querySelectorAll('.bubbles [tabindex], .bubbles button, .bubbles a').length === 0));

check('clicks reach controls under the layer', await page.evaluate(() => {
  const control = document.querySelector('.sidebar a[href="#/timetable"]');
  control.click();
  return location.hash === '#/timetable';
}));
await page.waitForTimeout(120);

{
  const taskResult = await page.evaluate(() => {
    const selector = '.bubbles .bubble[data-temporary]';
    const before = document.querySelectorAll(selector).length;
    const total = document.querySelectorAll('.bubbles .bubble').length;
    const expected = Math.min(3, 24 - total);
    window.dispatchEvent(new CustomEvent('brainupgrade:bubbles', {
      detail: { type: 'task', x: 300, y: 300 },
    }));
    return { before, expected, after: document.querySelectorAll(selector).length };
  });
  results.push({
    check: 'task tick releases up to three small bubbles',
    pass: taskResult.after === taskResult.before + taskResult.expected,
    detail: `${taskResult.before} -> ${taskResult.after} (cap room ${taskResult.expected})`,
  });
}
check('perfect day wave stays within the total cap', await page.evaluate(() => {
  window.dispatchEvent(new CustomEvent('brainupgrade:bubbles', { detail: { type: 'perfect' } }));
  const bubbles = document.querySelectorAll('.bubbles .bubble');
  return document.querySelectorAll('.bubble.is-wave').length === 12 && bubbles.length <= 24;
}));

check('focus pauses bubbles', await page.evaluate(() => {
  window.dispatchEvent(new CustomEvent('brainupgrade:focus', { detail: { running: true, phase: 'focus' } }));
  const paused = document.querySelector('.bubbles').classList.contains('paused')
    && getComputedStyle(document.querySelector('.bubbles .bubble')).animationPlayState === 'paused';
  window.dispatchEvent(new CustomEvent('brainupgrade:focus', { detail: { running: false, phase: 'focus' } }));
  return paused && !document.querySelector('.bubbles').classList.contains('paused');
}));
check('hidden tab pauses bubbles', await page.evaluate(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  document.dispatchEvent(new Event('visibilitychange'));
  const paused = document.querySelector('.bubbles').classList.contains('paused');
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  document.dispatchEvent(new Event('visibilitychange'));
  return paused && !document.querySelector('.bubbles').classList.contains('paused');
}));
check('water scenes speed the layer up', await page.evaluate(() => {
  const before = document.querySelector('.bubbles').style.getPropertyValue('--speed');
  window.dispatchEvent(new CustomEvent('brainupgrade:sound', {
    detail: { playing: true, engine: { layers: [{ id: 'ocean', playing: true }] } },
  }));
  const after = document.querySelector('.bubbles').style.getPropertyValue('--speed');
  window.dispatchEvent(new CustomEvent('brainupgrade:sound', {
    detail: { playing: false, engine: { layers: [] } },
  }));
  return Number(after) < Number(before);
}));

{
  const themeResult = await page.evaluate(async () => {
    const layer = document.querySelector('.bubbles');
    const node = layer.querySelector('.bubble');
    window.__bubbleNode = node;
    document.documentElement.dataset.theme = 'light';
    await new Promise((resolve) => setTimeout(resolve, 450));
    const before = getComputedStyle(node.querySelector('.bubble__core')).borderColor;
    document.documentElement.dataset.theme = 'dark';
    await new Promise((resolve) => setTimeout(resolve, 220));
    const style = getComputedStyle(node.querySelector('.bubble__core'));
    const after = style.borderColor;
    document.documentElement.dataset.theme = 'light';
    return {
      same: node === window.__bubbleNode,
      changed: before !== after,
      fade: style.transitionDuration.includes('0.4s'),
      before, after,
    };
  });
  results.push({
    check: 'theme change cross-fades without rebuilding',
    pass: themeResult.same && themeResult.changed && themeResult.fade,
    detail: `${themeResult.before} -> ${themeResult.after}`,
  });
}

await page.goto(`${base}/#/settings`, { waitUntil: 'networkidle' });
check('settings expose the Background section', await page.evaluate(() => [
  '[data-bubble-setting="enabled"]', '#bubble-density', '#bubble-speed',
  '[data-bubble-setting="pop"]', '[data-bubble-setting="pauseFocus"]',
].every((selector) => document.querySelector(selector))));

async function chooseDropdown(selector, value) {
  await page.locator(`${selector} .dropdown-button`).click();
  await page.locator(`${selector} [role="option"][data-value="${value}"]`).click();
}
await chooseDropdown('#bubble-density', 'many');
await chooseDropdown('#bubble-speed', 'slow');
await page.locator('[data-bubble-setting="pop"]').check();
check('density and speed apply live', await page.evaluate(() => document.querySelectorAll('.bubbles .bubble:not([data-temporary])').length === 20
  && Number(document.querySelector('.bubbles').style.getPropertyValue('--speed')) === 1.4));

await page.reload({ waitUntil: 'networkidle' });
await page.goto(`${base}/#/settings`, { waitUntil: 'networkidle' });
check('bubble settings survive refresh', await page.evaluate(() => {
  const stored = JSON.parse(localStorage.getItem('brain-upgrade:bubbles'));
  return stored.density === 'many' && stored.speed === 'slow' && stored.pop === true
    && document.querySelector('#bubble-density').value === 'many'
    && document.querySelector('#bubble-speed').value === 'slow'
    && document.querySelector('[data-bubble-setting="pop"]').checked;
}));

check('pop respects bubbles without blocking the click', await page.evaluate(() => {
  const bubble = [...document.querySelectorAll('.bubbles .bubble')].find((node) => {
    const rect = node.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    return Number(getComputedStyle(node).opacity) > .05 && x > 0 && x < innerWidth && y > 0 && y < innerHeight
      && Boolean(document.elementFromPoint(x, y));
  });
  if (!bubble) return false;
  const rect = bubble.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const target = document.elementFromPoint(x, y);
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
  return bubble.classList.contains('is-popping');
}));

check('turning bubbles off hides the layer', await page.evaluate(() => {
  const control = document.querySelector('[data-bubble-setting="enabled"]');
  control.checked = false;
  control.dispatchEvent(new Event('change', { bubbles: true }));
  const hidden = document.documentElement.dataset.bubbles === 'off'
    && getComputedStyle(document.querySelector('.bubbles')).display === 'none';
  control.checked = true;
  control.dispatchEvent(new Event('change', { bubbles: true }));
  return hidden && document.documentElement.dataset.bubbles === 'on';
}));

for (const width of [360, 768, 1440, 1920]) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${base}/#/home`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  const expected = width <= 360 ? 8 : width <= 768 ? 12 : 20;
  const count = await page.locator('.bubbles .bubble:not([data-temporary])').count();
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
  check(`${width}px has ${expected} bubbles and no horizontal overflow`, count === expected && fits, `count ${count}`);
}

check('no console errors', errors.length === 0, errors.join(' | '));
await session.context.close();

const reduced = await makePage({ reducedMotion: 'reduce' });
check('reduced motion renders eight static bubbles', await reduced.page.evaluate(() => {
  const layer = document.querySelector('.bubbles');
  return layer.classList.contains('is-static')
    && layer.querySelectorAll('.bubble').length === 8
    && document.getAnimations().length === 0;
}));
check('no console errors with reduced motion', reduced.errors.length === 0, reduced.errors.join(' | '));
await reduced.context.close();

await browser.close();
console.log(JSON.stringify(results, null, 2));
if (results.some((item) => !item.pass)) process.exitCode = 1;
