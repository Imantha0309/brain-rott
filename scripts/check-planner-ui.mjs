import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addInitScript(() => {
  localStorage.removeItem('brain-upgrade:plan-seen');
  localStorage.removeItem('brain-upgrade:plan-undo');
  localStorage.setItem('brain-upgrade:v1', JSON.stringify({
    savedAt: Date.now(),
    settings: { name: 'Dilan Perera', theme: 'light', focusMin: 25, shortMin: 5, longMin: 15 },
    tasks: [], day: null, stats: null, notes: [], goals: {}, train: {}, month: {}, queue: [],
  }));
});
const page = await context.newPage();
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(error.message));
const results = [];
const check = (name, pass, detail = '') => results.push({ check: name, pass: Boolean(pass), detail });

async function go(route) {
  await page.goto(`http://127.0.0.1:3000/?t=${Date.now()}#/${route}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#main .panel, #main .exercise-list', { timeout: 15000 });
}

async function choose(selector, value) {
  await page.locator(`${selector} .dropdown-button`).click();
  await page.locator(`${selector} [role="option"][data-value="${value}"]`).click();
}

async function next(selector) {
  await page.locator(selector).click();
}

await go('home');
check('home has a secondary Build my day pill',
  await page.locator('#main [data-action="generate-tasks"]').count() === 1
  && (await page.locator('#main [data-action="generate-tasks"]').textContent()).includes('Build my day'));
check('home keeps one Open plan pill', await page.locator('[data-action="open-plan"]').count() === 1);

await page.evaluate(async () => {
  const tasks = await (await fetch('/api/tasks')).json();
  await Promise.all(tasks.map((task) => fetch(`/api/tasks/${task.id}`, { method: 'DELETE' })));
});
await go('timetable');
check('timetable header has a Generate tasks pill',
  (await page.locator('.head-actions [data-action="generate-tasks"]').textContent()).includes('Generate tasks'));
check('Generate tasks uses the wand icon',
  (await page.locator('.head-actions [data-action="generate-tasks"] svg').innerHTML()).includes('m3 21 9-9'));
check('empty timetable explains the day',
  await page.locator('.empty-plan').textContent().then((text) => text.includes('Nothing planned. Answer five questions and get a day.')));

await page.locator('.head-actions [data-action="generate-tasks"]').click();
check('first click opens the five questions',
  (await page.locator('#planner-overlay .planner-question h3').textContent()).includes('What are you mainly working on?')
  && await page.locator('#planner-overlay .planner-progress i').count() === 5);

for (const [value, expected] of [
  ['Software developer', 'When do you think best?'],
  ['Right after waking', 'How much deep work fits today?'],
  ['3', 'What usually gets in the way?'],
  ['', 'When does your day run?'],
]) {
  await page.locator(`[data-plan-action="choice"][data-plan-value="${value}"]`).click();
  await next('[data-plan-action="wizard-next"]');
  check(`question advances to ${expected}`, (await page.locator('#planner-overlay .planner-question h3').textContent()).includes(expected));
}

check('day settings use 15-minute dropdowns',
  await page.locator('#plan-day-start .dropdown-button').count() === 1
  && await page.locator('#plan-day-end .dropdown-button').count() === 1
  && JSON.parse(await page.locator('#plan-day-end').getAttribute('options')).every((option) => /:(00|15|30|45)$/.test(option.value)));
check('day settings have a mini hour strip', await page.locator('#plan-day-end .dropdown-strip button').count() === 24);

await page.locator('[data-plan-action="goal"]').first().click();
await next('[data-plan-action="wizard-next"]');
await page.waitForSelector('#planner-overlay .planner-timeline .plan-row', { timeout: 15000 });
check('result has a vertical timeline with art', await page.locator('#planner-overlay .plan-row .plan-art svg').count() > 5);
for (const copy of ['Why this plan', "Coach's note", 'Warnings', 'Use this plan', 'Shuffle', 'Swap a task', 'Back', 'Last five plans']) {
  check(`result shows ${copy}`, (await page.locator('#planner-overlay').textContent()).includes(copy));
}
check('result shows the variation label', /Variation \d of 8/.test(await page.locator('#planner-overlay .variation-chip').textContent()));
check('result shows the exact footer',
  (await page.locator('#planner-overlay .planner-foot').textContent())
    === 'Built from rules and a sleep-science checklist, not an AI model. It runs on your device.');
check('full mode shows the replacement warning',
  (await page.locator('#planner-overlay .planner-warning').first().textContent())
    === 'This replaces your current plan. You can undo it for 30 seconds.');

await page.locator('[data-plan-action="use-plan"]').click();
if (await page.locator('[data-plan-action="confirm-fresh"]').count()) {
  check('tick confirmation asks to keep ticks', /^You have \d+ blocks ticked today\. Keep them\?$/.test(
    await page.locator('#planner-overlay .quick-card p strong').textContent(),
  ));
  await page.locator('[data-plan-action="confirm-fresh"]').click();
}
await page.waitForSelector('#toast .undo-toast button', { timeout: 15000 });
const toastText = await page.locator('#toast .toast').last().textContent();
check('apply toast names the blocks and sleep', /Plan applied\. \d+ blocks, sleep at \d{2}:\d{2}\./.test(toastText), toastText.trim());
check('apply offers Undo (30s)', (await page.locator('#toast .undo-toast button').last().textContent()).includes('Undo (30s)'));
check('applied plan fills the timetable', await page.locator('#main .timeline-row').count() > 5);
check('first block has focus', await page.evaluate(() => document.activeElement?.classList.contains('timeline-row')));
check('dialog is closed after apply', await page.locator('#planner-overlay').getAttribute('hidden') !== null);

await page.locator('.head-actions [data-action="generate-tasks"]').click();
check('later clicks open the quick menu',
  await page.locator('#planner-overlay .quick-list button').count() === 4);
for (const label of ['Generate again', 'Change my answers', 'Add tasks to today only', 'Pick from library']) {
  check(`menu offers ${label}`, (await page.locator('#planner-overlay .quick-list').textContent()).includes(label));
}

await page.locator('[data-plan-action="pick-library"]').click();
await page.waitForSelector('#library-overlay .library-item', { timeout: 15000 });
check('library shows all 50 blocks', await page.locator('#library-overlay .library-item').count() === 50);
check('library has search, chips, energy and sort', await page.evaluate(() => Boolean(
  document.querySelector('#library-search')
  && document.querySelectorAll('#library-overlay .chip').length > 1
  && document.querySelector('#lib-energy')
  && document.querySelector('#lib-sort'),
)));
await page.locator('#library-search').fill('lunch');
check('library search narrows the list', await page.locator('#library-overlay .library-item').count() === 3);
await page.locator('#library-search').fill('nothing-matches-this');
check('library search can empty the list', await page.locator('#library-overlay .library-item').count() === 0);
await page.locator('[data-lib-action="close"]').click();

await page.setViewportSize({ width: 390, height: 844 });
await go('timetable');
check('mobile floating pill is visible on the timetable', await page.locator('.generate-fab').isVisible());
await page.locator('.generate-fab').click();
check('mobile floating pill hides while the planner is open', !(await page.locator('.generate-fab').isVisible()));
await page.keyboard.press('Escape');
check('Escape closes the planner', await page.locator('#planner-overlay').getAttribute('hidden') !== null);
check('mobile floating pill returns after close', await page.locator('.generate-fab').isVisible());
check('no horizontal overflow on mobile', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
check('no console errors', errors.length === 0, errors.join(' | '));

await browser.close();
const failed = results.filter((item) => !item.pass);
for (const item of results) console.log(`${item.pass ? 'PASS' : 'FAIL'} ${item.check}${item.detail ? ` — ${item.detail}` : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length) process.exitCode = 1;
