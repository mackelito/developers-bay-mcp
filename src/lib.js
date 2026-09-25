// Pure helpers: hours, dates, Swedish holidays and building update payloads.

const MAX_COMMON_MINUTES = 23 * 60 + 59;

/** Parse user input like "8", "7.5", "7,5", "7:30", "7h30" into minutes. */
export function parseHours(input) {
  const s = String(input).trim().toLowerCase().replace(',', '.');
  let m;
  if ((m = s.match(/^(\d{1,3}):([0-5]\d)$/))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = s.match(/^(\d{1,3})h(?:([0-5]?\d)m?)?$/))) return Number(m[1]) * 60 + Number(m[2] || 0);
  if (/^\d{1,3}(\.\d+)?$/.test(s)) return Math.round(Number(s) * 60);
  throw new Error(`Invalid hours "${input}" (use e.g. 8, 7.5 or 7:30)`);
}

/** Minutes -> "HH:MM" (API format). */
export function formatHours(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** API "HH:MM" (or null) -> minutes. */
export function apiHoursToMinutes(hours) {
  if (!hours) return 0;
  const [h, m] = String(hours).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function validateCommonMinutes(minutes) {
  if (minutes < 0 || minutes > MAX_COMMON_MINUTES) {
    throw new Error(`Hours per day must be between 0 and 23:59 (got ${formatHours(minutes)})`);
  }
}

/** Local date -> "YYYY-MM-DD". */
export function toISODate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function fromISODate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(d, n) {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  r.setDate(r.getDate() + n);
  return r;
}

/** Parse "today", "yesterday", "idag", "igår", "YYYY-MM-DD", "MM-DD" or "DD" (current month). */
export function parseDate(input, today = new Date()) {
  const s = String(input).trim().toLowerCase();
  if (s === 'today' || s === 'idag') return toISODate(today);
  if (s === 'yesterday' || s === 'igår' || s === 'igar') return toISODate(addDays(today, -1));
  let m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) return check(Number(m[1]), Number(m[2]), Number(m[3]));
  if ((m = s.match(/^(\d{1,2})-(\d{1,2})$/))) return check(today.getFullYear(), Number(m[1]), Number(m[2]));
  if ((m = s.match(/^(\d{1,2})$/))) return check(today.getFullYear(), today.getMonth() + 1, Number(m[1]));
  throw new Error(`Invalid date "${input}" (use today, yesterday, YYYY-MM-DD, MM-DD or DD)`);

  function check(y, mo, d) {
    const date = new Date(y, mo - 1, d);
    if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) {
      throw new Error(`Invalid date "${input}"`);
    }
    return toISODate(date);
  }
}

/** Parse "YYYY-MM" (defaults to current month). */
export function parseMonth(input, today = new Date()) {
  if (!input) return toISODate(today).slice(0, 7);
  const m = String(input).trim().match(/^(\d{4})-(\d{1,2})$/);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new Error(`Invalid month "${input}" (use YYYY-MM)`);
  return `${m[1]}-${m[2].padStart(2, '0')}`;
}

/** Easter Sunday (Gregorian, anonymous algorithm). */
export function easterSunday(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

/**
 * Swedish public holidays plus the de facto days off (midsummer eve, christmas eve,
 * new year's eve) that fall on weekdays. Returns Map<"YYYY-MM-DD", name>.
 */
export function swedishHolidays(year) {
  const easter = easterSunday(year);
  const days = [
    [new Date(year, 0, 1), 'Nyårsdagen'],
    [new Date(year, 0, 6), 'Trettondedag jul'],
    [addDays(easter, -2), 'Långfredagen'],
    [addDays(easter, 1), 'Annandag påsk'],
    [new Date(year, 4, 1), 'Första maj'],
    [addDays(easter, 39), 'Kristi himmelsfärdsdag'],
    [new Date(year, 5, 6), 'Sveriges nationaldag'],
    [midsummerEve(year), 'Midsommarafton'],
    [new Date(year, 11, 24), 'Julafton'],
    [new Date(year, 11, 25), 'Juldagen'],
    [new Date(year, 11, 26), 'Annandag jul'],
    [new Date(year, 11, 31), 'Nyårsafton'],
  ];
  return new Map(days.map(([d, name]) => [toISODate(d), name]));
}

function midsummerEve(year) {
  // Friday between 19 and 25 June
  for (let d = 19; d <= 25; d++) {
    const date = new Date(year, 5, d);
    if (date.getDay() === 5) return date;
  }
}

export function isWeekend(iso) {
  const day = fromISODate(iso).getDay();
  return day === 0 || day === 6;
}

export function holidayName(iso) {
  return swedishHolidays(Number(iso.slice(0, 4))).get(iso) || null;
}

export function isWorkday(iso, { holidays = true } = {}) {
  if (isWeekend(iso)) return false;
  if (holidays && holidayName(iso)) return false;
  return true;
}

/** Monday..Friday of the week containing `date` (ISO strings). */
export function weekDates(date = new Date()) {
  const d = typeof date === 'string' ? fromISODate(date) : date;
  const monday = addDays(d, -((d.getDay() + 6) % 7));
  return [0, 1, 2, 3, 4].map((i) => toISODate(addDays(monday, i)));
}

/** All dates of a month "YYYY-MM". */
export function monthDates(ym) {
  const [y, m] = ym.split('-').map(Number);
  const out = [];
  for (let d = new Date(y, m - 1, 1); d.getMonth() === m - 1; d = addDays(d, 1)) out.push(toISODate(d));
  return out;
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Apply changes to a time report.
 * changes: Array<{ date: "YYYY-MM-DD", minutes: number, comment?: string|null }>
 * Returns { input, diff } where input is the UpdateTimeReportInput and diff lists changed days.
 * All existing entries are sent back (with their current values) so nothing else is altered.
 */
export function buildUpdate(report, changes) {
  const entries = report.timeReportEntries || [];
  const byDate = new Map(entries.filter((e) => e.type === 'common' && e.date).map((e) => [e.date, e]));
  const changeByDate = new Map();

  for (const c of changes) {
    validateCommonMinutes(c.minutes);
    if (!byDate.has(c.date)) {
      throw new Error(`Date ${c.date} is not part of time report ${report.id} (${report.date})`);
    }
    changeByDate.set(c.date, c);
  }

  const diff = [];
  const timeReportEntries = entries.map((e) => {
    const out = {
      id: e.id,
      timeReportId: e.timeReportId ?? report.id,
      type: e.type,
      date: e.date ?? null,
      hours: e.hours ?? '00:00',
      comment: e.comment ?? null,
    };
    if (e.type === 'different_rate' && e.usageFee != null) out.usageFee = Number(e.usageFee);

    const c = e.type === 'common' && e.date ? changeByDate.get(e.date) : null;
    if (c) {
      const hours = formatHours(c.minutes);
      const comment = c.comment === undefined ? out.comment : c.comment;
      if (hours !== normalize(out.hours) || comment !== out.comment) {
        diff.push({ date: e.date, from: normalize(out.hours), to: hours, fromComment: out.comment, comment });
      }
      out.hours = hours;
      out.comment = comment;
    }
    return out;
  });

  return { input: { timeReportEntries }, diff };
}

function normalize(hours) {
  return formatHours(apiHoursToMinutes(hours));
}
