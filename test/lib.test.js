import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHours, formatHours, apiHoursToMinutes, parseDate, parseMonth, easterSunday, swedishHolidays,
  isWorkday, weekDates, monthDates, buildUpdate, toISODate,
} from '../src/lib.js';

test('parseHours', () => {
  assert.equal(parseHours('8'), 480);
  assert.equal(parseHours(8), 480);
  assert.equal(parseHours('7.5'), 450);
  assert.equal(parseHours('7,5'), 450);
  assert.equal(parseHours('7:30'), 450);
  assert.equal(parseHours('7h30'), 450);
  assert.equal(parseHours('0'), 0);
  assert.throws(() => parseHours('abc'));
});

test('formatHours / apiHoursToMinutes', () => {
  assert.equal(formatHours(450), '07:30');
  assert.equal(formatHours(11520), '192:00');
  assert.equal(apiHoursToMinutes('08:30'), 510);
  assert.equal(apiHoursToMinutes(null), 0);
});

test('parseDate', () => {
  const today = new Date(2026, 8, 25);
  assert.equal(parseDate('today', today), '2026-09-25');
  assert.equal(parseDate('igår', today), '2026-09-24');
  assert.equal(parseDate('2026-02-28', today), '2026-02-28');
  assert.equal(parseDate('10-01', today), '2026-10-01');
  assert.equal(parseDate('3', today), '2026-09-03');
  assert.throws(() => parseDate('2026-02-30', today));
});

test('parseMonth', () => {
  assert.equal(parseMonth('2026-9'), '2026-09');
  assert.equal(parseMonth(undefined, new Date(2026, 0, 5)), '2026-01');
  assert.throws(() => parseMonth('2026-13'));
});

test('easter and Swedish holidays', () => {
  assert.equal(toISODate(easterSunday(2026)), '2026-04-05');
  assert.equal(toISODate(easterSunday(2027)), '2027-03-28');
  const h = swedishHolidays(2026);
  assert.equal(h.get('2026-04-03'), 'Långfredagen');
  assert.equal(h.get('2026-05-14'), 'Kristi himmelsfärdsdag');
  assert.equal(h.get('2026-06-19'), 'Midsommarafton');
  assert.equal(isWorkday('2026-04-06'), false); // Annandag påsk
  assert.equal(isWorkday('2026-04-06', { holidays: false }), true);
  assert.equal(isWorkday('2026-09-26'), false); // Saturday
});

test('weekDates / monthDates', () => {
  assert.deepEqual(weekDates('2026-09-27'), ['2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25']);
  assert.equal(monthDates('2026-02').length, 28);
});

const report = {
  id: '17243',
  date: '2026-09-01',
  timeReportEntries: [
    { id: '1', timeReportId: '17243', type: 'common', date: '2026-09-01', hours: '08:00', comment: null },
    { id: '2', timeReportId: '17243', type: 'common', date: '2026-09-02', hours: '00:00', comment: null },
    { id: '3', timeReportId: '17243', type: 'different_rate', date: null, hours: '10:00', usageFee: '800', comment: 'x' },
  ],
};

test('buildUpdate sends all entries and only changes the given days', () => {
  const { input, diff } = buildUpdate(report, [{ date: '2026-09-02', minutes: 450, comment: 'hej' }]);
  assert.equal(input.timeReportEntries.length, 3);
  assert.deepEqual(input.timeReportEntries[0], { id: '1', timeReportId: '17243', type: 'common', date: '2026-09-01', hours: '08:00', comment: null });
  assert.equal(input.timeReportEntries[1].hours, '07:30');
  assert.equal(input.timeReportEntries[1].comment, 'hej');
  assert.equal(input.timeReportEntries[2].usageFee, 800);
  assert.deepEqual(diff, [{ date: '2026-09-02', from: '00:00', to: '07:30', fromComment: null, comment: 'hej' }]);
});

test('buildUpdate: no diff when unchanged, error for unknown date or too many hours', () => {
  assert.equal(buildUpdate(report, [{ date: '2026-09-01', minutes: 480 }]).diff.length, 0);
  assert.throws(() => buildUpdate(report, [{ date: '2026-10-01', minutes: 480 }]), /not part of/);
  assert.throws(() => buildUpdate(report, [{ date: '2026-09-01', minutes: 24 * 60 }]), /23:59/);
});
