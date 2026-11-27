export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

export function pad2(value) {
  return String(value).padStart(2, '0');
}

export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function addDays(date, amount) {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + amount));
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
}

export function daysInMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function firstWeekdayMonday(month) {
  const [y, m] = month.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
}

export function weekDates(anchor) {
  const [y, m, d] = anchor.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const offset = (day + 6) % 7;
  return Array.from({ length: 7 }, (_, i) => addDays(anchor, i - offset));
}

export function durationLabel(minutes) {
  const value = Number(minutes);
  if (value < 60) return `${value}m`;
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

export function dateLabel(date, options = { weekday: 'long', day: 'numeric', month: 'long' }) {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', options).format(new Date(y, m - 1, d));
}

export function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1));
}

export function timeLabel(value) {
  return String(value).slice(0, 5);
}

export function greeting(dateValue = localDate()) {
  const hour = new Date().getHours();
  const name = `${dateValue}`;
  if (hour < 12) return `Morning, ${name}.`;
  if (hour < 18) return `Afternoon, ${name}.`;
  return `Evening, ${name}.`;
}

export function levelFor(progress) {
  if (progress <= 0) return 'none';
  if (progress <= 33) return 'low';
  if (progress <= 66) return 'medium';
  if (progress <= 99) return 'high';
  return 'full';
}

export function progressOf(completed, total) {
  return total > 0 ? Math.round((completed / total) * 100) : 0;
}

export function uid(prefix = 'c') {
  const random = globalThis.crypto?.randomUUID?.() || `${Date.now()}${Math.random()}`;
  return `${prefix}-${random}`;
}

export function reducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
