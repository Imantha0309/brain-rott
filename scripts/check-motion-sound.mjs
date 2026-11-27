import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = 'http://127.0.0.1:3000';

const browser = await chromium.launch({ headless: true });
const results = [];
const check = (name, pass, detail = '') => results.push({ name, pass, detail });

async function makePage(options = {}) {
  const { ambience = null, ...contextOptions } = options;
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ...contextOptions,
  });
  await context.addInitScript((choice) => {
    localStorage.setItem('brain-upgrade:v1', JSON.stringify({
      savedAt: Date.now(),
      settings: { name: 'Dilan Perera', theme: 'light', focusMin: 25, shortMin: 5, longMin: 15 },
      tasks: [], day: null, stats: null, notes: [], goals: {}, train: {}, month: {}, queue: [],
    }));
    if (choice) {
      localStorage.setItem('brain-upgrade:sound-enabled', '1');
      localStorage.setItem('brain-upgrade:sound-sfx', '1');
      localStorage.setItem('brain-upgrade:sound-ambient', '1');
      localStorage.setItem('brain-upgrade:focus-ambience', choice);
    }
    window.__audioContexts = 0;
    window.__longTasks = 0;
    window.__longTaskDetails = [];
    const Audio = window.AudioContext;
    if (Audio) {
      window.AudioContext = class extends Audio {
        constructor(...args) {
          super(...args);
          window.__audioContexts += 1;
        }
      };
    }
    try {
      new PerformanceObserver((list) => {
        list.getEntries().forEach((entry) => {
          if (entry.duration > 50) {
            window.__longTasks += 1;
            window.__longTaskDetails.push({ name: entry.name, duration: Math.round(entry.duration), startTime: Math.round(entry.startTime) });
          }
        });
      }).observe({ entryTypes: ['longtask'] });
    } catch { /* longtask is optional */ }
  }, ambience);
  const page = await context.newPage();
  const errors = [];
  const soundRequests = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.url().includes('/sounds/')) soundRequests.push(request.url());
  });
  return { context, page, errors, soundRequests };
}

const SOUND_KEYS = [
  'hover', 'click', 'nav', 'toggle-on', 'toggle-off', 'tick', 'untick', 'complete',
  'perfect-day', 'save', 'add', 'pop', 'loaded', 'delete', 'error', 'timer-start', 'timer-tick', 'timer-end',
  'break-start', 'modal-open', 'modal-close', 'toast', 'badge', 'streak',
  'memory-correct', 'memory-wrong',
];

const sourceRegistry = fs.readFileSync(path.join(root, 'src/config/sounds.js'), 'utf8');
const servedRegistry = fs.readFileSync(path.join(root, 'public/src/config/sounds.js'), 'utf8');
check('registry mirror matches src/config', sourceRegistry === servedRegistry);
check('registry maps all 26 sound keys', SOUND_KEYS.every((key) => new RegExp(`['"]?${key}['"]?:`).test(sourceRegistry)), `${SOUND_KEYS.length} keys`);
check('alias mapping keeps Round 1 callers', sourceRegistry.includes('timerStart:') && sourceRegistry.includes('timerEnd:'));
check('asset availability is empty', sourceRegistry.includes('new Set()'));

const registry = await browser.newPage();
const registryResponse = await registry.request.get(`${base}/src/config/sounds.js`);
check('registry is browser-accessible', registryResponse.status() === 200, `status ${registryResponse.status()}`);
await registry.close();

const { context, page, errors, soundRequests } = await makePage();
await page.goto(`${base}/#/home`, { waitUntil: 'networkidle' });
await page.waitForSelector('#main .panel');

check('single fixed ambient layer', await page.locator('body > .ambient[aria-hidden="true"]').count() === 1);
check('ambient has 12 rising dots', await page.locator('.ambient__dots span').count() === 12);
const infiniteAnimations = await page.evaluate(() => document.getAnimations()
  .filter((animation) => animation.effect?.getTiming().iterations === Infinity)
  .filter((animation) => !animation.effect?.target?.closest?.('.bubbles'))
  .length);
check('non-bubble ambient loops stay at 16 or fewer', infiniteAnimations <= 16, String(infiniteAnimations));
check('no sound before first gesture', await page.evaluate(() => window.__audioContexts === 0));
check('nav rail speaker is present', await page.locator('.sidebar .nav-sound[data-action="sound-toggle"]').count() === 1);
check('topbar speaker is present', await page.locator('.topbar .sound-toggle[data-action="sound-toggle"]').count() === 1);
check('nav indicator is present', await page.locator('.nav-indicator:not([hidden])').count() >= 1);

const homeIndex = await page.locator('.sidebar .nav-indicator').evaluate((node) => node.style.getPropertyValue('--active-index'));
await page.locator('.sidebar a[href="#/timetable"]').click();
await page.waitForFunction(() => document.querySelector('#main').getAnimations().length > 0, null, { timeout: 2000 }).catch(() => {});
const routeAnimated = await page.evaluate(() => document.querySelector('#main').getAnimations().length > 0);
check('route change animates main', routeAnimated);
await page.waitForTimeout(300);
const tableIndex = await page.locator('.sidebar .nav-indicator').evaluate((node) => node.style.getPropertyValue('--active-index'));
check('nav indicator follows active route', homeIndex === '0' && tableIndex === '1', `${homeIndex} -> ${tableIndex}`);
check('audio context starts after gesture', await page.evaluate(() => window.__audioContexts > 0));
check('sanctuary pad plays after the first gesture', await page.evaluate(async () => {
  const state = (await import('/js/sound-manager.js')).getState();
  return state.engine.playing && state.engine.layers.some((layer) => layer.id === 'sanctuary' && layer.playing);
}));

await page.goto(`${base}/#/stats`, { waitUntil: 'networkidle' });
await page.waitForTimeout(350);
const barsAnimated = await page.evaluate(() => {
  const bars = [...document.querySelectorAll('.chart [data-progress-scale]')];
  return bars.length > 0 && bars.every((node) => node.style.transform === `scaleY(${node.dataset.progressScale})`);
});
check('progress bars use compositor transforms', barsAnimated);
check('sanctuary keeps playing across routes', await page.evaluate(async () => {
  const state = (await import('/js/sound-manager.js')).getState();
  return state.engine.playing && state.engine.layers.some((layer) => layer.id === 'sanctuary' && layer.playing);
}));

const topbarToggle = page.locator('.topbar [data-action="sound-toggle"]');
await topbarToggle.click();
const mutedLabel = await topbarToggle.getAttribute('aria-label');
const storedWhileMuted = await page.evaluate(() => localStorage.getItem('brain-upgrade:sound-enabled'));
check('toggle switches to unmute label', mutedLabel === 'Unmute sound', mutedLabel);
check('mute state persists', storedWhileMuted === '0', String(storedWhileMuted));
check('toggle keeps keyboard focus', await page.evaluate(() => document.activeElement?.dataset?.action === 'sound-toggle'));
check('rail and topbar controls agree', await page.locator('.sidebar .nav-sound').getAttribute('aria-label') === mutedLabel);

await page.goto(`${base}/#/settings`, { waitUntil: 'networkidle' });
check('settings checkbox reflects mute', !(await page.locator('[name="soundEnabled"]').isChecked()));
check('settings mirrors volume and effects', await page.locator('#sound-volume').count() === 1
  && await page.locator('[name="sfxEnabled"]').count() === 1
  && await page.locator('[name="ambientEnabled"]').count() === 1
  && await page.locator('#sound-theme').count() === 1
  && await page.locator('#ambient-volume').count() === 1
  && await page.locator('[data-action="open-mixer"]').count() === 1);
check('settings mirrors motion preferences', await page.locator('[name="ambientMotion"]').count() === 1
  && await page.locator('[name="calmFocus"]').count() === 1);
await topbarToggle.click();
check('toggle restores sound', await topbarToggle.getAttribute('aria-label') === 'Mute sound');

await page.goto(`${base}/#/home`, { waitUntil: 'networkidle' });
await page.locator('.sidebar .nav-sound').hover();
await page.mouse.down();
await page.waitForTimeout(520);
await page.mouse.up();
check('long press opens soundscape mixer', await page.locator('#soundscape-mixer').isVisible());
check('mixer opens from keyboard too', await page.evaluate(() => {
  const button = document.querySelector('.sidebar .nav-sound');
  button.focus();
  button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  return document.querySelector('#soundscape-mixer')?.hidden === false;
}));
await page.keyboard.press('Escape');
check('Escape closes mixer and restores focus', await page.locator('#soundscape-mixer').isHidden()
  && await page.evaluate(() => document.activeElement?.classList?.contains('nav-sound')));

const pausedByVisibility = await page.evaluate(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  document.dispatchEvent(new Event('visibilitychange'));
  const paused = document.querySelector('.ambient').classList.contains('paused')
    && getComputedStyle(document.querySelector('.ambient__paper'), '::before').animationPlayState === 'paused';
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  document.dispatchEvent(new Event('visibilitychange'));
  return paused;
});
check('ambient pauses when page is hidden', pausedByVisibility);

const calmState = await page.evaluate(() => {
  localStorage.removeItem('brain-upgrade:calm-focus');
  window.dispatchEvent(new CustomEvent('brainupgrade:focus', { detail: { running: true, phase: 'focus' } }));
  const paused = document.documentElement.classList.contains('motion-paused')
    && document.querySelector('.ambient').classList.contains('paused')
    && document.documentElement.dataset.calmFocus === '1';
  window.dispatchEvent(new CustomEvent('brainupgrade:focus', { detail: { running: false, phase: 'focus' } }));
  return paused;
});
check('calm focus pauses ambient by default', calmState);

await page.evaluate(() => {
  window.__longTasks = 0;
  window.__longTaskDetails = [];
});
await page.waitForTimeout(1200);
const ambientLongTasks = await page.evaluate(() => ({ count: window.__longTasks, details: window.__longTaskDetails }));
check('ambient loops create no long tasks', ambientLongTasks.count === 0, JSON.stringify(ambientLongTasks.details));

for (const width of [1440, 1024, 768, 390]) {
  await page.setViewportSize({ width, height: 900 });
  for (const route of ['home', 'timetable', 'calendar', 'focus', 'train']) {
    await page.goto(`${base}/#/${route}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(120);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
    check(`${route} at ${width} has no horizontal overflow`, fits);
  }
}

const readSoundState = (target) => target.evaluate(async () => (await import('/js/sound-manager.js')).getState());
async function chooseDropdown(target, selector, value) {
  await target.locator(`${selector} .dropdown-button`).click();
  await target.locator(`${selector} [role="option"][data-value="${value}"]`).click();
}

await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(`${base}/#/home`, { waitUntil: 'networkidle' });
await page.locator('.sidebar .nav-sound').focus();
await page.keyboard.press('ArrowDown');
await page.waitForSelector('#soundscape-mixer:not([hidden])');
check('mixer lists 14 generated scenes', await page.locator('#soundscape-mixer .scene-button').count() === 14);
check('mixer explains that nothing is downloaded',
  (await page.locator('.mixer-note').textContent()).includes('generated in your browser'));
check('mixer has a polite live region', await page.locator('#soundscape-mixer [aria-live="polite"]').count() === 1);
check('mixer exposes fade and sleep ranges', await page.evaluate(() => {
  const values = (selector) => JSON.parse(document.querySelector(selector).getAttribute('options'))
    .map((option) => option.value).join();
  return values('[data-setting="fade"]') === '1,2,3'
    && values('[data-setting="sleep"]') === '0,15,30,60';
}));
check('soft is the default theme', (await readSoundState(page)).theme === 'soft');
await page.locator('[data-theme="crisp"]').click();
const crispTheme = (await readSoundState(page)).theme;
await page.locator('[data-theme="off"]').click();
const offTheme = (await readSoundState(page)).theme;
await page.locator('[data-theme="soft"]').click();
check('sound themes switch without reload', crispTheme === 'crisp' && offTheme === 'off'
  && (await readSoundState(page)).theme === 'soft' && page.url().endsWith('#/home'));
check('all 14 scenes start and loop', await page.evaluate(async () => {
  const sound = await import('/js/sound-manager.js');
  const ids = ['rain', 'storm', 'forest', 'ocean', 'fireplace', 'cafe', 'crickets',
    'wind', 'brown', 'pink', 'pad', 'bowls', 'focus-tone', 'sanctuary'];
  return ids.every((id) => {
    sound.setLayers([{ id, volume: 0.5 }]);
    const state = sound.getState();
    return state.engine.playing && state.engine.layers.length === 1 && state.engine.layers[0].id === id;
  });
}));
await page.evaluate(async () => { (await import('/js/sound-manager.js')).setLayers([]); });

for (const id of ['rain', 'brown', 'fireplace']) await page.locator(`[data-scene="${id}"]`).click();
const mixed = await readSoundState(page);
check('three ambient layers mix', mixed.layers.length === 3
  && mixed.engine.layers.filter((layer) => layer.playing).length === 3);
await page.locator('[data-scene="ocean"]').click();
check('a fourth layer is refused', (await readSoundState(page)).layers.every((layer) => layer.id !== 'ocean'));
check('scene changes are announced', /playing|already/.test(await page.locator('[data-role="live"]').textContent()));
await page.locator('[data-scene-volume="rain"]').evaluate((node) => {
  node.value = '80';
  node.dispatchEvent(new Event('input', { bubbles: true }));
});
check('layer volumes are independent',
  (await readSoundState(page)).layers.find((layer) => layer.id === 'rain').volume === 0.8);

await page.locator('[data-setting="visualAmbience"]').check();
check('visual ambience follows the rain scene', await page.evaluate(() => document.documentElement.dataset.visualScene === 'rain'
  && getComputedStyle(document.querySelector('.ambient__rain')).display === 'block'));
await page.locator('[data-setting="visualAmbience"]').uncheck();
check('visual ambience stops with its toggle',
  await page.evaluate(() => document.documentElement.dataset.visualScene === ''));

await page.locator('[data-theme="soft"]').focus();
await page.keyboard.press('m');
const mutedByKeyboard = (await readSoundState(page)).enabled === false;
await page.keyboard.press('m');
check('M mutes and restores sound from the mixer',
  mutedByKeyboard && (await readSoundState(page)).enabled === true);
await page.evaluate(() => document.querySelector('.mixer-hint').dispatchEvent(
  new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
check('Space pauses the soundscape', (await readSoundState(page)).layers.length === 0);
await page.evaluate(() => document.querySelector('.mixer-hint').dispatchEvent(
  new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
check('Space resumes a default scene', (await readSoundState(page)).layers[0]?.id === 'brown');

await chooseDropdown(page, '[data-setting="sleep"]', '30');
check('sleep timer is stored', (await readSoundState(page)).sleepMinutes === 30
  && await page.evaluate(() => localStorage.getItem('brain-upgrade:ambient-sleep')) === '30');
await chooseDropdown(page, '[data-setting="sleep"]', '0');

await page.locator('[data-setting="focusAuto"]').check();
await page.evaluate(() => window.dispatchEvent(new CustomEvent('brainupgrade:focus', {
  detail: { running: true, phase: 'focus' },
})));
const focusScene = (await readSoundState(page)).layers[0];
await page.evaluate(() => window.dispatchEvent(new CustomEvent('brainupgrade:focus', {
  detail: { running: true, phase: 'short' },
})));
const breakScene = (await readSoundState(page)).layers[0];
check('focus auto-scene uses brown then calm pad', focusScene.id === 'brown' && focusScene.volume === 0.25
  && breakScene.id === 'pad' && breakScene.volume === 0.3);
await page.locator('[data-setting="focusAuto"]').uncheck();
await page.keyboard.press('Escape');

await page.locator('.sidebar .nav-sound').focus();
await page.keyboard.press('ArrowDown');
await page.locator('[data-theme="crisp"]').click();
await page.locator('[data-setting="pauseHidden"]').check();
await page.goto(`${base}/#/home`, { waitUntil: 'networkidle' });
const persisted = await readSoundState(page);
check('round 3 settings survive refresh', persisted.theme === 'crisp' && persisted.pauseHidden === true);

await page.goto(`${base}/#/timetable`, { waitUntil: 'networkidle' });
await page.evaluate(async () => {
  (await import('/js/sound-manager.js')).setLayers([]);
  const api = await import('/js/api.js');
  const date = new Date().toISOString().slice(0, 10);
  await api.post('/tasks/reset-default', { date });
  const tasks = await api.get('/tasks');
  await api.put(`/days/${date}/override`, { blocks: tasks });
});
await page.reload({ waitUntil: 'networkidle' });
const studyId = await page.evaluate(async () => {
  const tasks = await (await import('/js/api.js')).get('/tasks');
  return tasks.find((task) => String(task.category).toLowerCase().includes('study'))?.id;
});
await page.locator(`.timeline-row[data-task-id="${studyId}"]`).click();
check('timetable offers a category scene chip', await page.locator('[data-suggest-scene="brown"]').count() === 1);
check('scene suggestion does not autoplay', (await readSoundState(page)).layers.length === 0);
await page.locator('[data-suggest-scene="brown"]').click();
check('scene suggestion starts only on tap', (await readSoundState(page)).layers[0]?.id === 'brown');
await page.goto(`${base}/#/focus`, { waitUntil: 'networkidle' });
await page.locator('#main .page-head [data-action="open-mixer"]').click();
check('focus opens the soundscape mixer', await page.locator('#soundscape-mixer').isVisible());
await page.keyboard.press('Escape');

check('no sound asset requests while registry is empty', soundRequests.length === 0, soundRequests.join(', '));
check('no console errors', errors.length === 0, errors.join(' | '));
await context.close();

const ambienceSession = await makePage({ ambience: 'rain' });
await ambienceSession.page.goto(`${base}/#/focus`, { waitUntil: 'networkidle' });
await ambienceSession.page.locator('.sidebar a[href="#/home"]').click();
await ambienceSession.page.waitForTimeout(300);
check('equaliser animates while ambience plays', await ambienceSession.page.locator('.sidebar .nav-sound.is-playing .equaliser i').count() === 3);
check('focus ambience creates no asset request', ambienceSession.soundRequests.length === 0, ambienceSession.soundRequests.join(', '));
check('no console errors with ambience', ambienceSession.errors.length === 0, ambienceSession.errors.join(' | '));
await ambienceSession.context.close();

const sleepSession = await makePage();
await sleepSession.page.clock.install();
await sleepSession.page.goto(`${base}/#/home`, { waitUntil: 'domcontentloaded' });
await sleepSession.page.waitForSelector('#main .panel');
await sleepSession.page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
await sleepSession.page.locator('.sidebar .nav-sound').focus();
await sleepSession.page.keyboard.press('ArrowDown');
await sleepSession.page.locator('[data-scene="rain"]').click();
await chooseDropdown(sleepSession.page, '[data-setting="sleep"]', '15');
const beforeSleep = await readSoundState(sleepSession.page);
await sleepSession.page.clock.fastForward(15 * 60 * 1000 + 1000);
await sleepSession.page.evaluate(() => Promise.resolve());
const afterSleep = await readSoundState(sleepSession.page);
check('sleep timer fades out and fully stops', beforeSleep.engine.playing && !afterSleep.engine.playing
  && afterSleep.contextState === 'suspended', `${beforeSleep.engine.playing} -> ${afterSleep.engine.playing} / ${afterSleep.contextState}`);
check('no console errors with sleep timer', sleepSession.errors.length === 0, sleepSession.errors.join(' | '));
await sleepSession.context.close();

const eveningSession = await makePage();
await eveningSession.page.clock.install({ time: new Date('2026-11-27T21:30:00') });
await eveningSession.page.goto(`${base}/#/home`, { waitUntil: 'domcontentloaded' });
await eveningSession.page.waitForSelector('#main .panel');
await eveningSession.page.locator('.sidebar .nav-sound').focus();
await eveningSession.page.keyboard.press('ArrowDown');
const eveningState = await readSoundState(eveningSession.page);
check('evening preselects fireplace without playing it',
  await eveningSession.page.locator('[data-scene="fireplace"].is-suggested').count() === 1
  && eveningState.layers.some((layer) => layer.id === 'sanctuary')
  && eveningState.layers.every((layer) => layer.id !== 'fireplace'));
check('no console errors with evening preselection', eveningSession.errors.length === 0, eveningSession.errors.join(' | '));
await eveningSession.context.close();

const reduced = await makePage({ reducedMotion: 'reduce' });
await reduced.page.goto(`${base}/#/home`, { waitUntil: 'networkidle' });
const reducedAnimations = await reduced.page.evaluate(() => document.getAnimations().length);
check('reduced motion skips all animations', reducedAnimations === 0, String(reducedAnimations));
check('reduced motion hides ambient layer', await reduced.page.locator('.ambient').isHidden());
check('no console errors with reduced motion', reduced.errors.length === 0, reduced.errors.join(' | '));
await reduced.context.close();

await browser.close();
console.log(JSON.stringify(results, null, 2));
if (results.some((item) => !item.pass)) process.exitCode = 1;
