import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAREER_ANSWERS } from '../src/data/careerProfiles.js';
import { TASK_LIBRARY } from '../src/data/taskLibrary.js';
import { CHRONOTYPES, OBSTACLES, buildPlan, dayLength } from '../src/planner/engine.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const check = (name, pass, detail = '') => results.push({ name, pass, detail });

const mirrors = [
  ['src/data/taskLibrary.js', 'public/src/data/taskLibrary.js'],
  ['src/data/careerProfiles.js', 'public/src/data/careerProfiles.js'],
  ['src/planner/engine.js', 'public/src/planner/engine.js'],
];

for (const [source, served] of mirrors) {
  const sourceText = fs.readFileSync(path.join(root, source), 'utf8');
  const servedText = fs.readFileSync(path.join(root, served), 'utf8');
  check(`${source} mirror matches public`, sourceText === servedText);
  check(`${source} makes no network calls`, !/\b(fetch|XMLHttpRequest|axios)\b/.test(sourceText));
}

check('library holds exactly 50 tasks', TASK_LIBRARY.length === 50, `${TASK_LIBRARY.length} tasks`);
check('library ids are 1 to 50 with no repeats', TASK_LIBRARY.every((task, index) => task.id === index + 1));
check('profiles hold exactly 8 careers', CAREER_ANSWERS.length === 8, `${CAREER_ANSWERS.length} careers`);

let validPlans = 0;
for (const career of CAREER_ANSWERS) {
  for (const chronotype of CHRONOTYPES) {
    for (const obstacle of OBSTACLES) {
      const answers = {
        career,
        chronotype,
        dayStart: '06:00',
        dayEnd: '22:00',
        focusHours: 3,
        obstacle,
        goals: [],
        seed: 1,
      };
      const plan = buildPlan(answers);
      const sorted = [...plan.blocks].sort((a, b) => a.offset - b.offset);
      const noOverlap = sorted.every((block, index) => (
        index === 0 || sorted[index - 1].offset + sorted[index - 1].durationMin <= block.offset
      ));
      const sleep = plan.blocks.find((block) => block.kind === 'sleep');
      const sleepOk = sleep
        && sleep.offset === dayLength(answers.dayStart, answers.dayEnd)
        && (sleep.durationMin >= 450 || plan.warnings.some((warning) => /7 hours/i.test(warning)));
      if (noOverlap && sleepOk && plan.blocks.length >= 10 && plan.blocks.length <= 22) validPlans += 1;
    }
  }
}
check('all 200 career × chronotype × obstacle plans are valid', validPlans === 200, `${validPlans}/200`);

console.log(JSON.stringify(results, null, 2));
if (results.some((result) => !result.pass)) process.exitCode = 1;
