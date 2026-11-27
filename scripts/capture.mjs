import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).map((part) => {
  const [key, ...rest] = part.replace(/^--/, '').split('=');
  return [key, rest.join('=') || '1'];
}));

const route = args.route || 'home';
const width = Number(args.width || 1440);
const height = Number(args.height || 900);
const out = args.out || `screenshots/${route}-${width}.png`;
const fullPage = args.full !== '0';

fs.mkdirSync(path.dirname(out), { recursive: true });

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
await page.waitForTimeout(700);
await page.screenshot({ path: out, fullPage });

const report = await page.evaluate(() => {
  const offenders = [];
  document.querySelectorAll('body *').forEach((node) => {
    if (node.scrollWidth > node.clientWidth + 2 && getComputedStyle(node).overflowX !== 'auto') {
      offenders.push(`${node.tagName.toLowerCase()}.${node.className?.toString().slice(0, 40)} ${node.scrollWidth}>${node.clientWidth}`);
    }
  });
  const titles = [...document.querySelectorAll('h1, h2')].map((node) => ({
    text: node.textContent.trim().slice(0, 44),
    font: getComputedStyle(node).fontFamily.split(',')[0],
    size: getComputedStyle(node).fontSize,
    tracking: getComputedStyle(node).letterSpacing,
  }));
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    scrollHeight: document.documentElement.scrollHeight,
    offenders: offenders.slice(0, 20),
    titles,
  };
});
console.log(JSON.stringify({ out, ...report }, null, 2));
await browser.close();
