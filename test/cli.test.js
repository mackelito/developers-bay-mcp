// End-to-end: runs the CLI against a fake GraphQL server.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeApi, freshReport } from '../test-support/fake-api.js';

let api;
before(async () => { api = await startFakeApi(); });
after(() => api.close());
beforeEach(() => api.reset());

function run(...args) {
  return new Promise((resolve) => {
    execFile('node', ['cli/developers-bay.js', ...args], {
      env: { ...process.env, DEVELOPERS_BAY_TOKEN: 'secret', DEVELOPERS_BAY_API_URL: api.url, XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'developers-bay-')) },
    }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }));
  });
}

const report = () => api.state.reports[0];

test('set saves one day and sends bearer token', async () => {
  const r = await run('set', '2026-09-02', '7.5', 'Planering', '--yes');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Wed 2026-09-02 {2}00:00 → 07:30/);
  assert.match(r.stdout, /personally responsible.*submit the final version manually in BOX: https:\/\/box\.developersbay\.se/);
  const [upd] = api.updates();
  assert.equal(upd.auth, 'Bearer secret');
  assert.equal(upd.variables.id, '500');
  assert.equal(upd.variables.input.timeReportEntries.length, 30);
  assert.equal(report().timeReportEntries[1].hours, '07:30');
  assert.equal(report().timeReportEntries[1].comment, 'Planering');
  assert.equal(report().timeReportEntries[0].hours, '08:00');
});

test('dry run does not save', async () => {
  const r = await run('set', '2026-09-03', '8', '--dry-run');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /dry run/);
  assert.equal(api.updates().length, 0);
});

test('fill --to-end fills empty workdays only, skipping weekends', async () => {
  const r = await run('fill', '2026-09', '8', '--to-end', '--yes');
  assert.equal(r.code, 0, r.stderr);
  const filled = report().timeReportEntries.filter((e) => e.hours === '08:00').map((e) => e.date);
  assert.equal(filled.length, 22); // 22 weekdays in Sept 2026
  assert.ok(!filled.includes('2026-09-05')); // Saturday
  assert.doesNotMatch(r.stdout, /2026-09-01/); // already had hours
});

test('without --yes and no TTY it refuses to save', async () => {
  const r = await run('set', '2026-09-02', '8');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--yes/);
  assert.equal(api.updates().length, 0);
});

test('status prints the month', async () => {
  const r = await run('status', '2026-09');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Time report 500 · 2026-09 · Test User/);
  assert.match(r.stdout, /Tue 2026-09-01 {2}08:00/);
  assert.match(r.stdout, /Total: 08:00/);
});

test('--json status returns structured data', async () => {
  const r = await run('status', '2026-09', '--json');
  assert.equal(r.code, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.equal(data.id, '500');
  assert.equal(data.days.length, 30);
  assert.equal(data.days[0].hours, '08:00');
  assert.equal(data.days[4].weekend, true);
});

test('--json write without --yes returns CONFIRMATION_REQUIRED with the preview', async () => {
  const r = await run('set', '2026-09-02', '8', '--json');
  assert.equal(r.code, 1);
  const data = JSON.parse(r.stdout);
  assert.equal(data.error.code, 'CONFIRMATION_REQUIRED');
  assert.equal(data.error.details.reports[0].changes[0].to, '08:00');
  assert.equal(api.updates().length, 0);
});

test('--json set --yes saves', async () => {
  const r = await run('set', '2026-09-02', '8', '--json', '--yes');
  assert.equal(r.code, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.equal(data.saved, true);
  assert.equal(data.totals[0].totalHours, '16:00');
  assert.match(data.notice, /personally responsible/);
});

test('several reports in a month → MULTIPLE_REPORTS with the options', async () => {
  api.state.reports.push(freshReport({ id: '501' }));
  const r = await run('status', '2026-09', '--json');
  assert.equal(r.code, 1);
  const data = JSON.parse(r.stdout);
  assert.equal(data.error.code, 'MULTIPLE_REPORTS');
  assert.deepEqual(data.error.details.reports.map((x) => x.id), ['500', '501']);
  const ok = await run('status', '2026-09', '--json', '--report', '501');
  assert.equal(JSON.parse(ok.stdout).id, '501');
});

test('session-start hook suggests connecting only when no token is configured', async () => {
  const hook = (env) => new Promise((resolve) => {
    execFile('node', ['cli/developers-bay.js', 'hook', 'session-start'], {
      env: { PATH: process.env.PATH, XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'developers-bay-')), HOME: tmpdir(), ...env },
    }, (err, stdout) => resolve({ code: err?.code ?? 0, stdout }));
  });
  const none = await hook({});
  assert.equal(none.code, 0);
  assert.equal(JSON.parse(none.stdout).hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(JSON.parse(none.stdout).hookSpecificOutput.additionalContext, /not connected/);
  const withToken = await hook({ DEVELOPERS_BAY_TOKEN: 'x' });
  assert.equal(withToken.code, 0);
  assert.equal(withToken.stdout, '');
});

test('cvs lists CVs and cv shows the primary one', async () => {
  const list = await run('cvs');
  assert.equal(list.code, 0, list.stderr);
  assert.match(list.stdout, /71 +sv +Utvecklare {2}\(primary\)/);
  const cv = await run('cv');
  assert.equal(cv.code, 0, cv.stderr);
  assert.match(cv.stdout, /CV 71 · Test User · Utvecklare · primary/);
  assert.match(cv.stdout, /Skills: JavaScript \(5\)\n/);
  assert.match(cv.stdout, /2022-02-01 – now {2}Tech lead @ Shop/);
});

test('cv --json by id', async () => {
  const r = await run('cv', '70', '--json');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).title, 'Developer');
});

test('cvs falls back to the user on the time reports when currentUser is unavailable', async () => {
  api.state.noCurrentUser = true;
  const r = await run('cvs', '--json');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).cvs.length, 2);
});

test('an "Unauthenticated." GraphQL error is reported as AUTH', async () => {
  api.state.unauthenticated = true;
  const r = await run('reports', '--json');
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.stdout).error.code, 'AUTH');
});
