// Shared logic for the CLI and the MCP server.
import {
  buildUpdate, formatHours, apiHoursToMinutes, weekDates, monthDates, addDays, toISODate,
  isWeekend, isWorkday, holidayName, fromISODate, WEEKDAYS,
} from './lib.js';

/** Error with a stable machine-readable code (and optional details). */
export class DevbayError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/** Shown after every save: the tool only saves hours, the user submits the report in BOX. */
export const DISCLAIMER = 'You are always personally responsible for your time report. developers-bay only saves hours – review the report and submit the final version manually in BOX: https://box.developersbay.se';

export const BOX_URL = 'https://box.developersbay.se';

/** BOX page for a time report. The month is closed (submitted) there, never through the API. */
export function reportUrl(id) {
  return `${BOX_URL}/time-reports/${id}`;
}

/** BOX's timeReportStatus: 0 = closed, 1 = open. */
export function reportStatus(r) {
  if (r?.status === 0) return 'closed';
  if (r?.status === 1) return 'open';
  return null;
}

export function errorToJSON(err) {
  return { error: { code: err.code || 'ERROR', message: err.message, ...(err.details ? { details: err.details } : {}) } };
}

export function userName(r) {
  return [r?.usage?.firstName, r?.usage?.lastName].filter(Boolean).join(' ');
}

export function summarizeReportListItem(r) {
  return {
    id: String(r.id), month: String(r.date).slice(0, 7), date: r.date, status: reportStatus(r), totalHours: r.totalHours, user: userName(r), url: reportUrl(r.id),
  };
}

/** Find the report id for a month, or fail with NO_REPORT / MULTIPLE_REPORTS. */
export async function resolveReportId(client, ym, reportId) {
  if (reportId) return String(reportId);
  const list = (await client.listReports({ since: `${ym}-01` })).filter((r) => String(r.date).startsWith(ym));
  if (!list.length) {
    throw new DevbayError('NO_REPORT', `No time report found for ${ym}. Reports are created by Developers Bay when an assignment is active.`);
  }
  if (list.length > 1) {
    throw new DevbayError('MULTIPLE_REPORTS', `Several time reports for ${ym} – pick one with a report id.`, {
      reports: list.map(summarizeReportListItem),
    });
  }
  return String(list[0].id);
}

/** Structured view of a report: every day, flags, totals and missing workdays. */
export function summarizeReport(report, { today = toISODate(new Date()), holidays = true } = {}) {
  const entries = report.timeReportEntries || [];
  const days = entries
    .filter((e) => e.type === 'common' && e.date)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((e) => {
      const minutes = apiHoursToMinutes(e.hours);
      return {
        date: e.date,
        weekday: WEEKDAYS[fromISODate(e.date).getDay()],
        hours: formatHours(minutes),
        comment: e.comment ?? null,
        weekend: isWeekend(e.date),
        holiday: holidayName(e.date),
        workday: isWorkday(e.date, { holidays }),
      };
    });
  const other = entries
    .filter((e) => e.type !== 'common')
    .map((e) => ({ type: e.type, hours: formatHours(apiHoursToMinutes(e.hours)), usageFee: e.usageFee ?? null, comment: e.comment ?? null }));
  const total = entries.reduce((s, e) => s + apiHoursToMinutes(e.hours), 0);
  const missingWorkdays = days.filter((d) => d.workday && d.hours === '00:00' && d.date <= today).map((d) => d.date);
  return {
    id: String(report.id),
    month: String(report.date).slice(0, 7),
    status: reportStatus(report),
    url: reportUrl(report.id),
    user: userName(report),
    totalHours: formatHours(total),
    missingWorkdays,
    days,
    otherEntries: other,
  };
}

/** Changes for Mon–Fri workdays of this (or last) week. */
export function weekChanges(minutes, { last = false, holidays = true, today = new Date() } = {}) {
  const base = last ? addDays(today, -7) : today;
  return weekDates(base).filter((d) => isWorkday(d, { holidays })).map((date) => ({ date, minutes }));
}

/** Changes for workdays in a month, up to today unless toEnd. */
export function monthChanges(ym, minutes, { toEnd = false, holidays = true, today = new Date() } = {}) {
  const t = toISODate(today);
  return monthDates(ym).filter((d) => isWorkday(d, { holidays }) && (toEnd || d <= t)).map((date) => ({ date, minutes }));
}

/**
 * Work out what would change. Groups by month (a week can span two reports).
 * Returns [{ report, input, diff }], only for reports that actually change.
 */
export async function planChanges(client, changes, { onlyEmpty = false, reportId } = {}) {
  const byMonth = new Map();
  for (const c of changes) {
    const ym = c.date.slice(0, 7);
    if (!byMonth.has(ym)) byMonth.set(ym, []);
    byMonth.get(ym).push(c);
  }
  if (reportId && byMonth.size > 1) {
    throw new DevbayError('SPANS_MONTHS', 'A report id can only be given when all dates are in the same month.');
  }

  const plans = [];
  for (const [ym, monthChanges] of byMonth) {
    const report = await client.getReport(await resolveReportId(client, ym, reportId));
    if (reportStatus(report) === 'closed') {
      const url = reportUrl(report.id);
      throw new DevbayError('REPORT_CLOSED', `The time report for ${ym} is closed and can't be changed. Only Developers Bay can reopen it: ${url}`, {
        reportId: String(report.id), month: ym, url,
      });
    }
    let relevant = monthChanges;
    if (onlyEmpty) {
      const current = new Map(
        (report.timeReportEntries || []).filter((e) => e.type === 'common' && e.date).map((e) => [e.date, apiHoursToMinutes(e.hours)]),
      );
      relevant = monthChanges.filter((c) => !current.get(c.date));
    }
    let built;
    try {
      built = buildUpdate(report, relevant);
    } catch (err) {
      throw new DevbayError('INVALID_CHANGE', err.message);
    }
    if (built.diff.length) plans.push({ report, ...built });
  }
  return plans;
}

export async function savePlans(client, plans) {
  const saved = [];
  for (const { report, input } of plans) saved.push(await client.updateReport(report.id, input));
  return saved;
}

/** JSON-friendly description of plans. */
export function describePlans(plans) {
  return plans.map(({ report, diff }) => ({
    reportId: String(report.id),
    month: String(report.date).slice(0, 7),
    changes: diff.map((d) => ({
      date: d.date,
      weekday: WEEKDAYS[fromISODate(d.date).getDay()],
      from: d.from,
      to: d.to,
      comment: d.comment ?? null,
      holiday: holidayName(d.date),
      weekend: isWeekend(d.date),
    })),
  }));
}
