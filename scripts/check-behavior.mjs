import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addInitScript(() => {
  localStorage.setItem('brain-upgrade:v1', JSON.stringify({
    savedAt: Date.now(),
    settings: { name: 'Dilan Perera', theme: 'light', focusMin: 25, shortMin: 5, longMin: 15 },
    tasks: [], day: null, stats: null, notes: [], goals: {}, train: {}, month: {}, queue: [],
  }));
});
const page = await context.newPage();
const results = [];

async function go(route) {
  await page.goto(`http://127.0.0.1:3000/#/${route}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#main .panel, #main .exercise-list', { timeout: 15000 });
}

await go('home');
results.push({ check: 'one Open plan button', pass: await page.locator('[data-action="open-plan"]').count() === 1 });
results.push({ check: 'hero figure has no face dots', pass: await page.locator('.hero-figure circle').count() === 0 });
results.push({ check: 'nav rail speaker sits in footer', pass: await page.locator('.sidebar .nav-footer .nav-sound[data-action="sound-toggle"]').count() === 1 });
results.push({ check: 'toast stack is a live region', pass: await page.locator('#toast.toast-stack[role="status"][aria-live="polite"]').count() === 1 });

await go('train');
results.push({ check: 'one exercise open initially', pass: await page.locator('.exercise-toggle[aria-expanded="true"]').count() === 1 });
await page.locator('[data-exercise="focus"]').click();
results.push({ check: 'one exercise open after switch', pass: await page.locator('.exercise-toggle[aria-expanded="true"]').count() === 1 });
results.push({ check: 'one primary action in open exercise', pass: await page.locator('.exercise--open .pill--accent').count() === 1 });
results.push({
  check: '01-05 use display face and teal',
  pass: await page.evaluate(() => [...document.querySelectorAll('.exercise-number')].every((node) => {
    const s = getComputedStyle(node);
    return s.fontFamily.includes('Anton') && s.color === 'rgb(63, 122, 110)';
  })),
});

await go('focus');
await page.locator('.timer-tab[data-phase="short"]').click();
results.push({ check: 'short tab active', pass: await page.locator('.timer-tab[data-phase="short"]').getAttribute('aria-selected') === 'true' });
results.push({ check: 'short tab shows 05:00', pass: await page.locator('.timer-digits').textContent() === '05:00' });
results.push({
  check: 'digits centred in ring',
  pass: await page.evaluate(() => {
    const wrap = document.querySelector('.timer-wrap').getBoundingClientRect();
    const digits = document.querySelector('.timer-digits').getBoundingClientRect();
    return Math.abs((wrap.left + wrap.width / 2) - (digits.left + digits.width / 2)) < 2;
  }),
});
await page.locator('[data-action="lengths-toggle"]').click();
results.push({ check: 'lengths toggle reveals form', pass: await page.locator('#timer-settings').isVisible() });

await go('calendar');
results.push({ check: 'calendar legend present', pass: await page.locator('.calendar-legend span').count() === 5 });
results.push({ check: 'trailing blanks complete the last week', pass: await page.locator('.calendar-cell.blank').count() > 0 });
results.push({ check: 'no dash placeholders', pass: await page.locator('.day-progress').count() === 0 });

await go('settings');
results.push({
  check: 'settings mirrors sound, motion and background controls',
  pass: await page.evaluate(() => [
    '[name="soundEnabled"]', '#sound-volume', '[name="sfxEnabled"]', '[name="ambientEnabled"]',
    '#sound-theme', '#ambient-volume', '[data-action="open-mixer"]', '[name="ambientMotion"]', '[name="calmFocus"]',
    '[data-bubble-setting="enabled"]', '#bubble-density', '#bubble-speed',
    '[data-bubble-setting="pop"]', '[data-bubble-setting="pauseFocus"]',
  ].every((selector) => document.querySelector(selector))),
});

await go('home');
const labelBefore = await page.locator('.sidebar .nav-sound').getAttribute('aria-label');
await page.locator('.sidebar .nav-sound').focus();
await page.keyboard.press('Enter');
const railLabel = await page.locator('.sidebar .nav-sound').getAttribute('aria-label');
const topbarLabel = await page.locator('.topbar .sound-toggle').getAttribute('aria-label');
results.push({ check: 'keyboard toggles sound in both controls', pass: railLabel !== labelBefore && railLabel === topbarLabel });

console.log(JSON.stringify(results, null, 2));
await browser.close();
if (results.some((item) => !item.pass)) process.exitCode = 1;
