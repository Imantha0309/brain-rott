const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;

export function isDate(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const [, y, m, d] = value.match(DATE).map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= daysInMonth(y, m);
}

export function isMonth(value) {
  if (typeof value !== 'string' || !MONTH.test(value)) return false;
  const [, y, m] = value.match(MONTH).map(Number);
  return m >= 1 && m <= 12;
}

export function daysInMonth(year, month) {
  if (month === 2) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function formatUtc(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Calendar arithmetic only. The app's "today" always comes from the client.
export function addDays(date, amount) {
  const [, y, m, d] = date.match(DATE).map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + amount));
  return formatUtc(next);
}

export function firstWeekdayMonday(month) {
  const [, y, m] = month.match(MONTH).map(Number);
  return (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
}

export function monthDates(month) {
  const [, year, monthNumber] = month.match(MONTH).map(Number);
  const total = daysInMonth(year, monthNumber);
  return Array.from({ length: total }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

export function weekDates(anchor) {
  const [, y, m, d] = anchor.match(DATE).map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const mondayOffset = (day + 6) % 7;
  return Array.from({ length: 7 }, (_, i) => addDays(anchor, i - mondayOffset));
}

export function monthOf(date) {
  return date.slice(0, 7);
}
