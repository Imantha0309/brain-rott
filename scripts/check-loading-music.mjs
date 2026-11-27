import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = 'http://127.0.0.1:3000';
const shotDir = 'C:/Users/RUI/AppData/Local/Temp/opencode';
const browser = await chromium.launch({ headless: true });
const results = [];
const check = (name, pass, detail = '') => results.push({ name, pass, detail });

async function makePage(theme = 'light', viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((choice) => {
    localStorage.setItem('brain-upgrade:v1', JSON.stringify({
      savedAt: Date.now(),
      settings: { name: 'Dilan Perera', theme: choice, focusMin: 25, shortMin: 5, longMin: 15 },
      tasks: [], day: null, stats: null, notes: [], goals: {}, train: {}, month: {}, queue: [],
    }));
    window.__loadedEvents = 0;
    window.addEventListener('brainupgrade:loaded', () => { window.__loadedEvents += 1; });
  }, theme);
  const page = await context.newPage();
  const errors = [];
  const musicRequests = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.url().includes('background-music.mp3')) {
      musicRequests.push({ range: request.headers().range || '', method: request.method() });
    }
  });
  return { context, page, errors, musicRequests };
}

const audioState = () => {
  const node = document.querySelector('audio.background-music');
  return {
    count: document.querySelectorAll('audio.background-music').length,
    paused: node?.paused ?? null,
    volume: node?.volume ?? null,
    loop: node?.loop ?? null,
    preload: node?.preload ?? null,
    src: node?.getAttribute('src') ?? null,
  };
};

const light = await makePage('light');
await light.page.goto(`${base}/#/home`, { waitUntil: 'domcontentloaded' });

check('loader covers the first paint', await light.page.locator('#loader.loader').count() === 1);
check('loader draws a falling angel', await light.page.locator('#loader .loader__angel').count() === 1);
check('loader draws seven wind streaks', await light.page.locator('#loader .loader__wind i').count() === 7);
check('loader draws four rising clouds', await light.page.locator('#loader .loader__cloud').count() === 4);
await light.page.screenshot({ path: `${shotDir}/loading-light-1440.png` });

await light.page.waitForFunction(() => window.__loadedEvents === 1, null, { timeout: 20000 });
check('loaded event fires once', await light.page.evaluate(() => window.__loadedEvents === 1));
check('loader is removed after reveal', await light.page.locator('#loader').count() === 0);
check('body switches to loaded state', await light.page.evaluate(() => document.body.classList.contains('has-loaded') && !document.body.classList.contains('is-loading')));
await light.page.screenshot({ path: `${shotDir}/home-light-1440.png` });

const musicRange = await light.page.evaluate(async () => {
  const response = await fetch('/assets/background-music.mp3', { headers: { Range: 'bytes=0-1' } });
  return { status: response.status, type: response.headers.get('content-type') || '' };
});
check('MP3 is served with an audio content type', [200, 206].includes(musicRange.status) && musicRange.type.includes('audio/mpeg'), `${musicRange.status} ${musicRange.type}`);
check('MP3 preload requests a byte range', light.musicRequests.length > 0 && light.musicRequests.some((item) => item.range.startsWith('bytes=')), JSON.stringify(light.musicRequests));

let state = await light.page.evaluate(audioState);
check('one hidden looping music element', state.count === 1 && state.loop === true && state.preload === 'metadata' && state.src === '/assets/background-music.mp3', JSON.stringify(state));
check('music waits for a gesture when autoplay is blocked', state.paused === true && state.volume === 0, JSON.stringify(state));

await light.page.mouse.click(700, 520);
await light.page.waitForFunction(() => {
  const node = document.querySelector('audio.background-music');
  return node && !node.paused && node.volume > 0.05;
}, null, { timeout: 5000 });
state = await light.page.evaluate(audioState);
check('music starts after the first gesture', state.paused === false && state.volume > 0.05, JSON.stringify(state));

await light.page.evaluate(() => { window.location.hash = '#/timetable'; });
await light.page.waitForSelector('#main section[aria-label="Daily timeline"]');
await light.page.waitForTimeout(300);
state = await light.page.evaluate(audioState);
check('music keeps playing across routes without a new element', state.count === 1 && state.paused === false, JSON.stringify(state));

await light.page.locator('.sidebar .nav-sound').click();
await light.page.waitForTimeout(600);
state = await light.page.evaluate(audioState);
check('master mute leaves music playing', state.paused === false && state.volume > 0.05, JSON.stringify(state));

await light.page.evaluate(() => {
  window.dispatchEvent(new CustomEvent('brainupgrade:sound', {
    detail: { enabled: false, engine: { contextState: 'suspended' } },
  }));
});
await light.page.waitForTimeout(600);
state = await light.page.evaluate(audioState);
check('sleep-style sound stop leaves music playing', state.paused === false && state.volume > 0.05, JSON.stringify(state));

await light.page.locator('.sidebar .nav-sound').click();
await light.page.waitForTimeout(200);
state = await light.page.evaluate(audioState);
check('unmute keeps the same music bed', state.count === 1 && state.paused === false, JSON.stringify(state));

await light.page.evaluate(() => { window.location.hash = '#/settings'; });
await light.page.waitForSelector('[data-music-setting="enabled"]');
const musicSwitch = light.page.locator('[data-music-setting="enabled"]');
check('settings exposes an enabled music switch', await musicSwitch.count() === 1 && await musicSwitch.isChecked());
await musicSwitch.uncheck();
await light.page.waitForFunction(() => {
  const node = document.querySelector('audio.background-music');
  return node && node.paused && node.volume <= 0.01;
}, null, { timeout: 5000 });
check('music switch stops the bed', true);
check('music preference is persisted off', await light.page.evaluate(() => localStorage.getItem('brain-upgrade:music') === '0'));

await light.page.reload({ waitUntil: 'domcontentloaded' });
await light.page.waitForFunction(() => window.__loadedEvents === 1, null, { timeout: 20000 });
await light.page.waitForSelector('[data-music-setting="enabled"]');
check('music preference survives reload', await light.page.locator('[data-music-setting="enabled"]').isChecked() === false);
await light.page.locator('[data-music-setting="enabled"]').check();
await light.page.waitForFunction(() => {
  const node = document.querySelector('audio.background-music');
  return node && !node.paused && node.volume > 0.05;
}, null, { timeout: 5000 });
check('music switch restarts the bed', true);

for (const width of [360, 768, 1440, 1920]) {
  await light.page.setViewportSize({ width, height: 900 });
  await light.page.waitForTimeout(120);
  const overflow = await light.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check(`no horizontal overflow at ${width}px`, overflow);
}
check('no console errors during music and loading', light.errors.length === 0, light.errors.join(' | '));
await light.context.close();

const dark = await makePage('dark', { width: 390, height: 844 });
await dark.page.goto(`${base}/#/home`, { waitUntil: 'domcontentloaded' });
await dark.page.screenshot({ path: `${shotDir}/loading-dark-390.png` });
await dark.page.waitForFunction(() => window.__loadedEvents === 1, null, { timeout: 20000 });
check('dark theme reaches the same loading state', await dark.page.locator('#loader').count() === 0);
await dark.page.screenshot({ path: `${shotDir}/home-dark-390.png` });
check('no console errors in dark theme', dark.errors.length === 0, dark.errors.join(' | '));
await dark.context.close();

const reduced = await makePage('light');
await reduced.page.emulateMedia({ reducedMotion: 'reduce' });
await reduced.page.goto(`${base}/#/home`, { waitUntil: 'domcontentloaded' });
await reduced.page.waitForFunction(() => window.__loadedEvents === 1, null, { timeout: 20000 });
check('reduced motion keeps the loader static', await reduced.page.evaluate(() => [...document.querySelectorAll('#loader *')].every((node) => getComputedStyle(node).animationName === 'none')));
check('reduced motion still removes the loader', await reduced.page.locator('#loader').count() === 0);
check('no console errors with reduced motion', reduced.errors.length === 0, reduced.errors.join(' | '));
await reduced.context.close();

const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
check('ready chime exists in both synthesizers', /loaded:/.test(read('public/js/sound/soft-synth.js')) && /loaded:/.test(read('public/js/sound/synth.js')));
const loaderSource = read('public/js/loading.js');
check('loader plays the registered ready sound', /readySound:\s*'loaded'/.test(loaderSource) && /sound\.play\(CONFIG\.readySound\)/.test(loaderSource));
const musicSource = read('public/js/background-music.js');
check('music uses its own persisted control', /brain-upgrade:music/.test(musicSource) && !/brainupgrade:sound/.test(musicSource));
check('music tries playback on load', /export function initBackgroundMusic\(\)[\s\S]*?startPlayback\(\)/.test(musicSource));

await browser.close();
console.log(JSON.stringify(results, null, 2));
if (results.some((item) => !item.pass)) process.exitCode = 1;
