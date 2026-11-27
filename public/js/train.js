import { escapeHtml } from './util.js';
import { icon } from './icons.js';
import { animateScaleProgress, flashClass } from './motion.js';
import * as sound from './sound-manager.js';

const COLORS = [
  { name: 'Teal', value: '#3F7A6E' },
  { name: 'Ink', value: '#0B1A1A' },
  { name: 'Gold', value: '#E8C547' },
  { name: 'Green', value: '#6FBF8F' },
];
const WORDS = ['river', 'chalk', 'mango', 'train', 'paper', 'light'];

const EXERCISES = [
  { id: 'memory', number: '01', title: 'Memory recall', blurb: 'Six words for ten seconds. Write back what you kept.' },
  { id: 'focus', number: '02', title: 'Focus colour test', blurb: 'Eight rounds. Pick the colour the word is printed in, not what it says.' },
  { id: 'reading', number: '03', title: 'Reading log', blurb: 'Pages or minutes. Both count if you actually read.' },
  { id: 'learn', number: '04', title: 'One new thing', blurb: 'Write one thing you learned today. One is enough.' },
  { id: 'reflect', number: '05', title: 'Daily reflection', blurb: 'What went sideways? What will you change tomorrow?' },
];

let memoryTimeout = null;
let openExercise = 'memory';

const entryFor = (state, kind) => state.train?.[kind] || { passed: false, payload: {} };
const payloadText = (entry) => {
  const payload = entry.payload || {};
  return typeof payload === 'string' ? payload : String(payload.text || payload.recalled || '');
};

function status(entry, flash = false) {
  const className = `status-chip ${entry.passed ? 'done' : 'todo'} ${flash ? 'just-changed' : ''}`;
  return entry.passed
    ? `<span class="${className}">${icon('check', 14)} Done today</span>`
    : `<span class="${className}">${icon('clock', 14)} Not done</span>`;
}

function bodyFor(exercise, state) {
  const entry = entryFor(state, exercise.id);
  if (exercise.id === 'memory') {
    return `<div id="memory-area"><button class="pill pill--accent" type="button" data-action="memory-show">${icon('play', 20)} Show the words</button></div>`;
  }
  if (exercise.id === 'focus') {
    return `<div id="stroop-area"><button class="pill pill--accent" type="button" data-action="stroop-start">${icon('play', 20)} Start eight rounds</button></div>`;
  }
  const config = {
    reading: { id: 'reading-text', placeholder: '12 pages of chapter four', label: 'Reading log', button: 'Save log' },
    learn: { id: 'learn-text', placeholder: 'How indexing makes lookups faster', label: 'One new thing learned', button: 'Save it' },
    reflect: { id: 'reflect-text', placeholder: 'Started coding late. Move it before dinner.', label: 'Daily reflection', button: 'Save reflection' },
  }[exercise.id];
  const value = escapeHtml(payloadText(entry));
  const field = exercise.id === 'learn'
    ? `<input id="${config.id}" type="text" maxlength="300" placeholder="${config.placeholder}" value="${value}">`
    : `<textarea id="${config.id}" rows="${exercise.id === 'reflect' ? 3 : 2}" placeholder="${config.placeholder}">${value}</textarea>`;
  return `
    <div class="field">
      <label class="visually-hidden" for="${config.id}">${config.label}</label>
      ${field}
    </div>
    <div class="control-row"><button class="pill pill--accent" type="button" data-save-text="${exercise.id}">${icon('check', 20)} ${config.button}</button></div>`;
}

export function renderTrain(root, state, actions) {
  const flashedKind = state.flashTrainId;
  delete state.flashTrainId;
  if (memoryTimeout) clearTimeout(memoryTimeout);
  let memoryPhase = 'idle';
  let memoryWords = WORDS;
  let stroop = { round: 0, correct: 0, word: '', ink: '', inkName: '' };

  const doneCount = EXERCISES.filter((exercise) => entryFor(state, exercise.id).passed).length;

  root.innerHTML = `
    <div class="page-head">
      <p class="eyebrow">Train</p>
      <h1>Five small tests.</h1>
      <p>Nothing here takes long. Each one saves for today when you finish it.</p>
    </div>
    <div class="summary-bar">
      <div>
        <p class="eyebrow">Today's training</p>
        <h2 class="section-title">${doneCount} of ${EXERCISES.length} done</h2>
      </div>
      <div class="summary-progress" aria-hidden="true"><span data-progress-scale="${doneCount / EXERCISES.length}" data-progress-axis="x"></span></div>
    </div>
    <div class="exercise-list">
      ${EXERCISES.map((exercise) => {
        const open = exercise.id === openExercise;
        return `
        <section class="exercise ${open ? 'exercise--open' : ''}">
          <button class="exercise-toggle" type="button" data-exercise="${exercise.id}" aria-expanded="${open}" aria-controls="exercise-${exercise.id}">
            <span class="exercise-number">${exercise.number}</span>
            <span class="exercise-copy"><h2>${exercise.title}</h2><p>${exercise.blurb}</p></span>
            ${status(entryFor(state, exercise.id), exercise.id === flashedKind)}
            ${icon('chevron-right', 20)}
          </button>
          <div class="exercise-body" id="exercise-${exercise.id}" ${open ? '' : 'hidden'}>${open ? bodyFor(exercise, state) : ''}</div>
        </section>`;
      }).join('')}
    </div>`;

  root.querySelectorAll('.exercise-toggle').forEach((button) => {
    button.addEventListener('click', () => {
      sound.play('click');
      openExercise = openExercise === button.dataset.exercise ? null : button.dataset.exercise;
      renderTrain(root, state, actions);
    });
  });

  const memoryArea = root.querySelector('#memory-area');
  const stroopArea = root.querySelector('#stroop-area');

  function drawMemory() {
    if (memoryPhase === 'idle') {
      memoryArea.innerHTML = `<button class="pill pill--accent" type="button" data-action="memory-show">${icon('play', 20)} Show the words</button>`;
    } else if (memoryPhase === 'showing') {
      memoryArea.innerHTML = `
        <div class="memory-countdown" aria-hidden="true"><span></span></div>
        <div class="word-reveal">${memoryWords.map((word, index) => `<span class="memory-word" style="--word-index:${index}">${escapeHtml(word)}</span>`).join(' ')}</div>
        <p class="muted">Ten seconds. Look away when it goes.</p>
        <div class="control-row"><button class="pill pill--accent" type="button" data-action="memory-hide">${icon('check', 20)} Ready to write</button></div>`;
    } else {
      memoryArea.innerHTML = `
        <div class="field">
          <label class="visually-hidden" for="memory-answer">Words you remember</label>
          <input id="memory-answer" type="text" placeholder="river, chalk, ...">
        </div>
        <div class="control-row"><button class="pill pill--accent" type="button" data-action="memory-save">${icon('check', 20)} Check recall</button></div>`;
    }
  }

  if (memoryArea) {
    memoryArea.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.action === 'memory-show') {
        sound.play('click');
        memoryWords = [...WORDS].sort(() => Math.random() - 0.5);
        memoryPhase = 'showing';
        drawMemory();
        memoryTimeout = setTimeout(() => {
          memoryPhase = 'input';
          drawMemory();
        }, 10000);
      }
      if (button.dataset.action === 'memory-hide') {
        sound.play('click');
        clearTimeout(memoryTimeout);
        memoryPhase = 'input';
        drawMemory();
      }
      if (button.dataset.action === 'memory-save') {
        const recalled = root.querySelector('#memory-answer').value.split(/[\s,]+/).filter(Boolean);
        const matched = recalled.filter((word) => memoryWords.includes(word.toLowerCase())).length;
        const passed = matched >= 4;
        sound.play(passed ? 'memory-correct' : 'memory-wrong');
        flashClass(memoryArea, passed ? 'is-correct' : 'is-wrong');
        actions.onTrain('memory', { words: memoryWords, recalled }, passed);
        memoryPhase = 'idle';
        drawMemory();
      }
    });
  }

  function nextStroop() {
    const word = COLORS[Math.floor(Math.random() * COLORS.length)];
    const ink = COLORS[Math.floor(Math.random() * COLORS.length)];
    stroop.word = word.name;
    stroop.ink = ink.value;
    stroop.inkName = ink.name;
    stroop.round += 1;
    stroopArea.innerHTML = `
      <p class="muted">Round ${stroop.round} of 8 · ${stroop.correct} right</p>
      <div class="stroop-word" style="color:${ink.value}">${word.name}</div>
      <div class="answer-row">${COLORS.map((color) => `<button class="pill" type="button" data-answer="${color.name}">${color.name}</button>`).join('')}</div>`;
  }

  if (stroopArea) {
    stroopArea.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.action === 'stroop-start') {
        sound.play('timer-start');
        stroop = { round: 0, correct: 0, word: '', ink: '', inkName: '' };
        nextStroop();
        return;
      }
      if (!button.dataset.answer || stroopArea.dataset.busy === '1') return;
      const correct = button.dataset.answer === stroop.inkName;
      if (correct) stroop.correct += 1;
      sound.play(correct ? 'memory-correct' : 'memory-wrong');
      stroopArea.dataset.busy = '1';
      flashClass(stroopArea.querySelector('.stroop-word'), correct ? 'is-correct' : 'is-wrong', 260);
      setTimeout(() => {
        stroopArea.dataset.busy = '0';
        if (stroop.round >= 8) {
          const passed = stroop.correct >= 6;
          sound.play(passed ? 'complete' : 'error');
          stroopArea.innerHTML = `<p><strong>${stroop.correct} of 8 right.</strong> ${passed ? 'That held.' : 'Try it again tomorrow.'}</p>`;
          actions.onTrain('focus', { round: 8, correct: stroop.correct }, passed);
        } else {
          nextStroop();
        }
      }, 280);
    });
  }

  root.querySelectorAll('[data-save-text]').forEach((button) => {
    button.addEventListener('click', () => {
      const kind = button.dataset.saveText;
      const field = root.querySelector(`#${kind}-text`);
      const text = field.value.trim();
      if (!text) {
        sound.play('error');
        flashClass(field, 'is-shaking');
        actions.onMessage('Write something first. Even one line.');
        return;
      }
      sound.play('save');
      flashClass(button, 'is-saved', 520);
      actions.onTrain(kind, { text }, true);
    });
  });

  animateScaleProgress(root);
}
