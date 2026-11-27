import { escapeHtml, monthLabel, daysInMonth, firstWeekdayMonday, dateLabel, levelFor } from './util.js';
import { icon, taskIcon } from './icons.js';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function shiftMonth(month, amount) {
  const [y, m] = month.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1 + amount, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function renderCalendar(root, state, actions = {}) {
  const month = state.calendarMonth;
  const selected = state.calendarSelected || state.today;
  const rows = state.month[month] || [];
  const byDate = Object.fromEntries(rows.map((row) => [row.date, row]));
  const total = daysInMonth(month);
  const offset = firstWeekdayMonday(month);
  const monthProductive = rows.filter((row) => row.productive).length;
  const monthRate = rows.length ? Math.round((monthProductive / rows.length) * 100) : 0;
  const stats = state.stats || {};

  const cells = [];
  for (let i = 0; i < offset; i += 1) cells.push('<div class="calendar-cell blank" aria-hidden="true"></div>');
  for (let day = 1; day <= total; day += 1) {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    const row = byDate[date] || { completed: 0, total: 0, progress: 0, level: 'none' };
    const classes = ['calendar-cell', `level-${row.level}`];
    if (date === selected) classes.push('selected');
    if (date === state.today) classes.push('today');
    cells.push(`
      <button class="${classes.join(' ')}" type="button" data-date="${date}" style="--cell-index:${cells.length}"
        aria-label="${dateLabel(date)}, ${row.completed} of ${row.total} done" aria-pressed="${date === selected}">
        <span class="day-number">${day}</span>
        ${row.total ? '<span class="day-dot" aria-hidden="true"></span>' : ''}
      </button>`);
  }
  const trailing = (7 - ((offset + total) % 7)) % 7;
  for (let i = 0; i < trailing; i += 1) cells.push('<div class="calendar-cell blank" aria-hidden="true"></div>');

  const dayDetail = state.selectedDay?.date === selected
    ? state.selectedDay
    : selected === state.today ? state.day : byDate[selected];
  const completed = dayDetail?.tasks || [];
  const level = dayDetail?.level || levelFor(dayDetail?.progress || 0);
  const levelNames = { none: 'No plan', low: 'Light', medium: 'Building', high: 'Strong', full: 'Complete' };

  root.innerHTML = `
    <div class="page-head">
      <p class="eyebrow">Calendar</p>
      <h1>Days on the board.</h1>
      <p>A day counts when half the blocks are done. Grey means nothing logged.</p>
    </div>
    <div class="page-grid">
      <section class="panel calendar-slide ${actions.slideDirection === 'right' ? 'slide-right' : actions.slideDirection === 'left' ? 'slide-left' : ''}" aria-label="Month view">
        <div class="calendar-toolbar">
          <button class="pill" type="button" data-action="cal-prev" aria-label="Previous month">${icon('chevron-left', 20)}</button>
          <h2>${monthLabel(month)}</h2>
          <button class="pill" type="button" data-action="cal-next" aria-label="Next month">${icon('chevron-right', 20)}</button>
        </div>
        <div class="facts">
          <div class="fact"><strong>${monthRate}%</strong><span>Monthly rate</span></div>
          <div class="fact"><strong>${monthProductive}</strong><span>Productive days</span></div>
          <div class="fact"><strong>${stats.bestStreak ?? 0}</strong><span>Best streak</span></div>
          <div class="fact"><strong>${stats.totalCompleted ?? 0}</strong><span>Total completed</span></div>
        </div>
        <div class="calendar-grid" id="calendar-grid" role="grid" aria-label="${monthLabel(month)}">
          ${WEEKDAYS.map((day) => `<div class="calendar-weekday" role="columnheader">${day}</div>`).join('')}
          ${cells.join('')}
        </div>
        <div class="calendar-legend" aria-label="Day levels">
          <span><i class="swatch-none"></i> No day</span>
          <span><i class="swatch-low"></i> 1–33%</span>
          <span><i class="swatch-medium"></i> 34–66%</span>
          <span><i class="swatch-high"></i> 67–99%</span>
          <span><i class="swatch-full"></i> 100%</span>
        </div>
        <p class="calendar-note">Week to date: ${(stats.weekly || []).map((w) => w.completed).reduce((a, b) => a + b, 0)} blocks.</p>
      </section>

      <aside class="panel calendar-detail" aria-label="Selected day">
        <p class="eyebrow">${dateLabel(selected, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
        <h2 class="section-title">${dayDetail?.completed || 0} of ${dayDetail?.total || 0} done</h2>
        <div class="day-facts">
          <div class="fact"><strong>${dayDetail?.progress || 0}%</strong><span>Progress</span></div>
          <div class="fact"><strong class="day-fact-text">${levelNames[level]}</strong><span>Level</span></div>
          <div class="fact"><strong class="day-fact-text">${dayDetail?.productive ? 'Counted' : 'Open'}</strong><span>Day status</span></div>
        </div>
        <h3 class="day-guide-title">How days count</h3>
        <p class="day-guide">Half the blocks done marks a productive day. Any logged plan gets one dot in the grid.</p>
        <div class="week-strip">
          <p class="eyebrow">Last seven days</p>
          <div class="week-bars">
            ${(state.stats?.weekly || []).map((week) => `
              <div class="week-bar" title="${dateLabel(week.date)}: ${week.progress}%">
                <span data-progress-scale="${Math.max(0.04, Math.min(1, week.progress / 100))}"></span>
                <small>${dateLabel(week.date, { weekday: 'short' })}</small>
              </div>`).join('')}
          </div>
        </div>
        <div class="day-list">
          ${completed.length ? completed.map((item) => {
            const task = state.tasks.find((t) => t.title === item.task_title);
            return `<div class="day-item"><span class="day-icon">${taskIcon(task?.art)}</span><span>${escapeHtml(item.task_title)}</span></div>`;
          }).join('') : `<div class="empty-state"><div class="empty-illustration is-sleeping" aria-hidden="true">${icon('moon', 26)}</div><p class="muted">Nothing logged. Happens.</p></div>`}
        </div>
        ${selected !== state.today ? '<p class="calendar-note">Past totals stay as they were logged.</p>' : ''}
      </aside>
    </div>`;

  const grid = root.querySelector('#calendar-grid');
  const focusable = () => [...grid.querySelectorAll('.calendar-cell[data-date]')];

  grid.addEventListener('click', (event) => {
    const cell = event.target.closest('.calendar-cell[data-date]');
    if (!cell) return;
    actions.onSelectDate(cell.dataset.date);
  });

  grid.addEventListener('keydown', (event) => {
    const cell = event.target.closest('.calendar-cell[data-date]');
    if (!cell) return;
    const list = focusable();
    const index = list.indexOf(cell);
    const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (event.key in moves) {
      event.preventDefault();
      const next = list[index + moves[event.key]];
      if (next) next.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      list[event.key === 'Home' ? 0 : list.length - 1]?.focus();
    }
  });

  root.querySelectorAll('[data-action="cal-prev"], [data-action="cal-next"]').forEach((button) => {
    button.addEventListener('click', () => actions.onMonthChange(shiftMonth(month, button.dataset.action === 'cal-prev' ? -1 : 1)));
  });

  const selectedCell = grid.querySelector('.calendar-cell.selected');
  if (selectedCell) selectedCell.tabIndex = 0;
  focusable().forEach((cell) => { if (cell !== selectedCell) cell.tabIndex = -1; });
}

export { shiftMonth };
