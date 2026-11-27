import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const banned = [
  'seamless', 'cutting-edge', 'game-changer', 'game changer', 'elevate',
  'unlock', 'streamline', 'empower', 'next-gen', 'supercharge',
  'revolutionize', 'leverage', "in today's fast-paced world",
  'take your', 'to the next level', 'journey', 'holistic',
];

const targets = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'fonts') walk(full);
    } else if (/\.(html|js|css|md)$/.test(entry.name) && entry.name !== 'check-copy.mjs') {
      targets.push(full);
    }
  }
}
walk(path.join(root, 'public'));
targets.push(path.join(root, 'README.md'));

const problems = [];
for (const file of targets) {
  if (!fs.existsSync(file)) continue;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    const lower = line.toLowerCase();
    for (const phrase of banned) {
      if (lower.includes(phrase)) {
        problems.push(`${path.relative(root, file)}:${index + 1} — "${phrase}"`);
      }
    }
  });
}

if (problems.length) {
  console.error('Banned copy found:');
  problems.forEach((problem) => console.error(`  ${problem}`));
  process.exit(1);
}
console.log('Copy check passed.');
