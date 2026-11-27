import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addInitScript(() => localStorage.setItem('brain-upgrade:plan-seen', '1'));
const page = await context.newPage();
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(error.message));
const results = [];
const check = (name, pass, detail = '') => results.push({ check: name, pass: Boolean(pass), detail });

async function go(route = 'timetable') {
  await page.goto(`http://127.0.0.1:3000/?t=${Date.now()}#/${route}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#main .panel, #main .exercise-list', { timeout: 15000 });
}

async function reset() {
  await page.evaluate(async () => {
    const date = new Date().toISOString().slice(0, 10);
    const root = 'http://127.0.0.1:3000';
    await fetch(`${root}/api/days/${date}/override`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blocks: [] }),
    });
    const tasks = await (await fetch(`${root}/api/tasks`)).json();
    await Promise.all(tasks.map((task) => fetch(`${root}/api/tasks/${task.id}`, { method: 'DELETE' })));
    localStorage.clear();
  });
  await go();
}

async function choose(selector, value) {
  await page.locator(`${selector} .dropdown-button`).click();
  await page.locator(`${selector} [role="option"][data-value="${value}"]`).click();
}

async function wizardToDaySettings() {
  await page.locator('.head-actions [data-action="generate-tasks"]').click();
  await page.locator('[data-plan-action="change-answers"]').click();
  for (const value of ['Software developer', 'Right after waking', '3', '']) {
    await page.locator(`[data-plan-action="choice"][data-plan-value="${value}"]`).click();
    await page.locator('[data-plan-action="wizard-next"]').click();
  }
}

async function applyResult() {
  await page.locator('[data-plan-action="use-plan"]').click();
  if (await page.locator('[data-plan-action="confirm-fresh"]').count()) {
    await page.locator('[data-plan-action="confirm-fresh"]').click();
  }
  await page.waitForSelector('#toast .undo-toast button', { timeout: 15000 });
}

function cached() {
  return page.evaluate(() => JSON.parse(localStorage.getItem('brain-upgrade:v1') || 'null'));
}

await go();

// Short day: the local engine still builds a plan and explains why.
await reset();
await wizardToDaySettings();
await choose('#plan-day-end', '10:00');
await page.waitForFunction(() => [...document.querySelectorAll('#planner-overlay .planner-warning')]
  .some((node) => node.textContent.includes("That's a very short day")));
const shortCopy = await page.locator('#planner-overlay .planner-warning').allTextContents();
check('short day shows the exact backend message', shortCopy.includes("That's a very short day. Give yourself at least 8 hours."), shortCopy.join(' | '));
check('short day shows the sleep warning', shortCopy.includes('Under 7 hours. Your focus pays for it tomorrow.'));
await page.locator('[data-plan-action="wizard-next"]').click();
await page.waitForSelector('#planner-overlay .planner-timeline .plan-row', { timeout: 15000 });
check('short day still builds blocks', await page.locator('#planner-overlay .plan-row').count() > 5);
check('short day result still names its short window',
  /06:00/.test(await page.locator('#planner-overlay').textContent()));

// Conflict dialog when existing blocks sit outside the new window.
await applyResult();
await wizardToDaySettings();
await choose('#plan-day-end', '23:00');
await page.waitForTimeout(80);
await choose('#plan-day-start', '07:00');
await page.waitForFunction(() => document.querySelector('[data-role="day-note"]')?.textContent.includes('16 hours'));
await page.waitForSelector('[data-role="day-conflict"]');
const conflictCopy = await page.locator('[data-role="day-conflict"] p').textContent();
check('conflict dialog names the new window', conflictCopy === 'Move your blocks to fit 07:00–23:00?', conflictCopy);
check('conflict dialog offers Keep times and Fit my day',
  await page.locator('[data-plan-action="conflict-keep"]').count() === 1
  && await page.locator('[data-plan-action="conflict-fit"]').count() === 1);
await page.locator('[data-plan-action="conflict-keep"]').click();
check('Keep times closes the conflict dialog', await page.locator('[data-role="day-conflict"]').count() === 0);

// Today only writes a date override, leaves global tasks alone, and undoes cleanly.
await reset();
await page.locator('.head-actions [data-action="generate-tasks"]').click();
await page.locator('[data-plan-action="today-only"]').click();
await page.waitForSelector('#planner-overlay .planner-timeline .plan-row', { timeout: 15000 });
check('today-only mode is selected',
  await page.locator('[data-plan-action="set-mode"][data-plan-value="today"]').getAttribute('aria-pressed') === 'true');
const beforeToday = (await cached()).tasks.length;
await applyResult();
const afterToday = await cached();
check('today-only creates a date override', Array.isArray(afterToday.override?.blocks) && afterToday.override.blocks.length > 5);
check('today-only leaves global tasks untouched', afterToday.tasks.length === beforeToday,
  `${beforeToday} before, ${afterToday.tasks.length} after`);
await page.locator('#toast .undo-toast button').last().click();
await page.waitForFunction(() => {
  const saved = JSON.parse(localStorage.getItem('brain-upgrade:v1') || 'null');
  const blocks = saved?.override?.blocks;
  return blocks === null || (Array.isArray(blocks) && blocks.length === 0);
}, { timeout: 15000 });
const afterUndo = await cached();
check('undo clears the override', afterUndo.override?.blocks === null || afterUndo.override?.blocks?.length === 0,
  JSON.stringify(afterUndo.override?.blocks)?.slice(0, 120));
check('undo keeps global tasks untouched', afterUndo.tasks.length === beforeToday,
  `${beforeToday} before, ${afterUndo.tasks.length} after`);

// Fill gaps adds blocks without moving existing ones.
await reset();
await wizardToDaySettings();
await page.locator('[data-plan-action="wizard-next"]').click();
await page.waitForSelector('#planner-overlay .planner-timeline .plan-row', { timeout: 15000 });
await applyResult();
const beforeFill = (await cached()).tasks.map((task) => `${task.title}|${task.startTime}`);
await page.locator('.head-actions [data-action="generate-tasks"]').click();
await page.locator('[data-plan-action="generate-again"]').click();
await page.waitForSelector('#planner-overlay .planner-timeline .plan-row', { timeout: 15000 });
await page.locator('[data-plan-action="set-mode"][data-plan-value="fill"]').click();
await applyResult();
const afterFill = (await cached()).tasks.map((task) => `${task.title}|${task.startTime}`);
check('fill gaps keeps every existing block in place', beforeFill.every((key) => afterFill.includes(key)),
  `${beforeFill.length} before, ${afterFill.length} after`);
check('fill gaps adds at least one block', afterFill.length > beforeFill.length);

// Library overlap warning offers Move, Swap and Cancel.
await page.locator('[data-action="task-add"]').click();
await page.waitForSelector('#library-overlay .library-item', { timeout: 15000 });
await page.locator('#library-overlay [data-lib-action="add"]').first().click();
await page.waitForSelector('[data-lib-action="cancel-overlap"]', { timeout: 15000 });
check('library overlap warning has the exact copy',
  (await page.locator('#library-overlay .overlap-copy').textContent()).includes('That overlaps') && (await page.locator('#library-overlay .overlap-copy').textContent()).includes('Move it or swap?'));
check('library overlap offers Move, Swap and Cancel',
  await page.locator('[data-lib-action="move"]').count() === 1
  && await page.locator('[data-lib-action="swap"]').count() === 1
  && await page.locator('[data-lib-action="cancel-overlap"]').count() === 1);
await page.locator('[data-lib-action="cancel-overlap"]').click();
check('Cancel clears the overlap warning', await page.locator('[data-lib-action="cancel-overlap"]').count() === 0);
await page.locator('[data-lib-action="close"]').click();

// History keeps the last five plans and Prev/Next switches between them.
await page.locator('.head-actions [data-action="generate-tasks"]').click();
await page.locator('[data-plan-action="generate-again"]').click();
await page.waitForSelector('#planner-overlay .planner-timeline .plan-row', { timeout: 15000 });
const firstLabel = (await page.locator('#planner-overlay .history-bar span').textContent()).trim();
await page.locator('[data-plan-action="history-prev"]').click();
const secondLabel = (await page.locator('#planner-overlay .history-bar span').textContent()).trim();
check('Prev moves through plan history', firstLabel !== secondLabel, `${firstLabel} -> ${secondLabel}`);
await page.locator('[data-plan-action="history-next"]').click();
check('Next returns to the newer plan',
  (await page.locator('#planner-overlay .history-bar span').textContent()).trim() === firstLabel);

// Dropdowns expose a real listbox and respond to the keyboard.
await page.keyboard.press('Escape');
await page.locator('.head-actions [data-action="generate-tasks"]').click();
await page.locator('[data-plan-action="change-answers"]').click();
for (const value of ['Software developer', 'Right after waking', '3', '']) {
  await page.locator(`[data-plan-action="choice"][data-plan-value="${value}"]`).click();
  await page.locator('[data-plan-action="wizard-next"]').click();
}
check('dropdown panel is a listbox with option roles',
  await page.locator('#plan-day-end .dropdown-panel').getAttribute('role') === 'listbox'
  && await page.locator('#plan-day-end [role="option"]').count() === 96);
await page.locator('#plan-day-end .dropdown-button').click();
await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter');
check('keyboard changes the dropdown value',
  (await page.locator('#plan-day-end').getAttribute('value')) === '22:15'
  || (await page.locator('#plan-day-end input[type="hidden"]').inputValue()) === '22:15');
check('no console errors', errors.length === 0, errors.join(' | '));

await browser.close();
const failed = results.filter((item) => !item.pass);
for (const item of results) console.log(`${item.pass ? 'PASS' : 'FAIL'} ${item.check}${item.detail ? ` — ${item.detail}` : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length) process.exitCode = 1;
