import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.cwd());
const names = [
  'home', 'list', 'calendar', 'clock', 'brain', 'settings', 'search', 'menu',
  'plus', 'rotate-ccw', 'chevron-left', 'chevron-right', 'play', 'pause', 'skip-forward', 'check', 'x',
  'arrow-right', 'arrow-left', 'pencil', 'trash-2', 'circle', 'circle-check',
  'info', 'sparkles', 'sunrise', 'footprints', 'droplets', 'graduation-cap',
  'moon', 'headphones', 'code', 'notebook-pen', 'utensils', 'book-open',
  'dumbbell', 'soup', 'folder-open', 'gamepad-2', 'moon-star', 'music',
  'sun', 'timer', 'zap', 'volume-2', 'volume-x',
];

const lines = names.map((name) => {
  const file = path.join(root, 'node_modules/lucide-static/icons', `${name}.svg`);
  const svg = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/, '').trim();
  const inner = svg
    .replace(/^<svg[^>]*>/s, '')
    .replace(/<\/svg>\s*$/, '')
    .trim()
    .replace(/\n\s*/g, ' ');
  return `  '${name}': '${inner}',`;
});

const module = `// Vendored from lucide-static. One set, 24px grid, 1.75 stroke.\nconst PATHS = {\n${lines.join('\n')}\n};\n\nexport function icon(name, size = 20, className = '') {\n  const body = PATHS[name] || PATHS.info;\n  return \`<svg class="icon \${className}" viewBox="0 0 24 24" width="\${size}" height="\${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">\${body}</svg>\`;\n}\n\nexport function taskIcon(art) {\n  const map = {\n    'wake-up': 'sunrise',\n    'morning-walk': 'footprints',\n    'shower-breakfast': 'droplets',\n    'university-study': 'graduation-cap',\n    'break-sleep': 'moon',\n    'break-sounds': 'headphones',\n    programming: 'code',\n    'personal-rest': 'notebook-pen',\n    lunch: 'utensils',\n    english: 'book-open',\n    memory: 'brain',\n    exercise: 'dumbbell',\n    dinner: 'soup',\n    portfolio: 'folder-open',\n    'free-time': 'gamepad-2',\n    relax: 'moon-star',\n    sleep: 'moon',\n  };\n  return icon(map[art] || 'sparkles');\n}\n`;

fs.writeFileSync(path.join(root, 'public/js/icons.js'), module);
console.log(`Wrote public/js/icons.js with ${names.length} icons.`);
