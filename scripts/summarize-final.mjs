import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(process.cwd(), 'screenshots');
const routes = ['home', 'timetable', 'calendar', 'focus', 'train', 'stats', 'notes', 'settings'];
const widths = [1440, 1024, 768, 390];

const issues = [];
for (const route of routes) {
  for (const width of widths) {
    const file = path.join(dir, `final-${route}-${width}.json`);
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (data.overflow.length) issues.push(`${route} ${width}: overflow ${data.overflow.length}`);
    if (data.clipped.length) issues.push(`${route} ${width}: clipped ${data.clipped.length}`);
    if (data.emptyPanels.length) issues.push(`${route} ${width}: empty panels ${data.emptyPanels.length}`);
    if (data.overlaps.length) issues.push(`${route} ${width}: overlaps ${data.overlaps.length}`);
    if (data.badControls.length) issues.push(`${route} ${width}: bad controls ${data.badControls.length}`);
  }
}

const focus = [];
for (const route of routes) {
  for (const width of widths) {
    const file = path.join(dir, `focuscheck-${route}-${width}.json`);
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    focus.push(`${route} ${width}: ${data.focusVisibleCount} focused, ${Array.isArray(data.focusOutOfCompliance) ? data.focusOutOfCompliance.length : data.focusOutOfCompliance}`);
  }
}

console.log('Layout issues:');
console.log(issues.length ? issues.join('\n') : 'none');
console.log('\nFocus checks:');
console.log(focus.join('\n'));
