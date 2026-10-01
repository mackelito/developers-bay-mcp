// End-to-end: runs the CLI against a fake GraphQL server.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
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

test('reports and status show whether a month is open or closed, with a link to BOX', async () => {
  api.state.reports.push(freshReport({ id: '400', month: '2026-08', status: 0 }));
  const list = await run('reports');
  assert.equal(list.code, 0, list.stderr);
  assert.match(list.stdout, /500 +2026-09 {2}open /);
  assert.match(list.stdout, /400 +2026-08 {2}closed/);

  const open = await run('status', '2026-09');
  assert.match(open.stdout, /Time report 500 · 2026-09 · Test User · open/);
  assert.match(open.stdout, /Close the month in BOX when it's final: https:\/\/box\.developersbay\.se\/time-reports\/500/);
  const closed = await run('status', '2026-08');
  assert.match(closed.stdout, /· closed/);
  assert.doesNotMatch(closed.stdout, /Close the month/);

  const data = JSON.parse((await run('reports', '--json')).stdout);
  assert.deepEqual(data.reports.map((r) => [r.id, r.status, r.url]), [
    ['500', 'open', 'https://box.developersbay.se/time-reports/500'],
    ['400', 'closed', 'https://box.developersbay.se/time-reports/400'],
  ]);
});

test('writes to a closed month fail with REPORT_CLOSED and save nothing', async () => {
  report().status = 0;
  const r = await run('set', '2026-09-02', '8', '--yes');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /2026-09 is closed.*https:\/\/box\.developersbay\.se\/time-reports\/500/);
  const j = JSON.parse((await run('fill', '2026-09', '--to-end', '--dry-run', '--json')).stdout);
  assert.equal(j.error.code, 'REPORT_CLOSED');
  assert.deepEqual(j.error.details, { reportId: '500', month: '2026-09', url: 'https://box.developersbay.se/time-reports/500' });
  assert.equal(api.updates().length, 0);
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
  assert.match(cv.stdout, /CV 71 · sv · Test User · Utvecklare · primary/);
  assert.match(cv.stdout, /Years of experience: 9-15/);
  assert.match(cv.stdout, /Skills: JavaScript \(5\), COBOL \(1\) \[hidden\]\n/);
  assert.match(cv.stdout, /11 +2022-02 – now {2}Tech lead @ Shop/);
  assert.match(cv.stdout, /Contacts: linkedin: https:\/\/linkedin.com\/in\/test/);
});

test('cv --json by id', async () => {
  const r = await run('cv', '70', '--json');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).title, 'Developer');
});

test('cv set previews, and saves with --yes', async () => {
  const dry = await run('cv', 'set', 'title', 'Senior', 'utvecklare', '--dry-run');
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(dry.stdout, /~ title: "Utvecklare" → "Senior utvecklare"/);
  assert.equal(api.cvWrites().length, 0);

  const r = await run('cv', 'set', 'title', 'Senior utvecklare', '--yes');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /✔ Saved CV 71/);
  const [w] = api.cvWrites();
  assert.deepEqual(w.variables, { id: '71', input: { title: 'Senior utvecklare' } });
});

test('cv skill adds a skill from the catalog and sends the whole skill list', async () => {
  const r = await run('cv', 'skill', 'kotlin', '4', '--yes', '--json');
  assert.equal(r.code, 0, r.stderr);
  const [w] = api.cvWrites();
  assert.deepEqual(w.variables.input.skills.map((s) => [s.id, s.pivot.level, s.pivot.cvVisible]), [['1', 5, true], ['2', 1, false], ['201', 4, true]]);
  assert.deepEqual(JSON.parse(r.stdout).changes.map((c) => [c.change, c.label]), [['add', 'Kotlin']]);
});

test('cv update applies a JSON file to the CV chosen with --cv', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'developers-bay-')), 'changes.json');
  writeFileSync(file, JSON.stringify({ roles: { add: ['Backendutvecklare'] }, experiences: { add: [{ from: '2026-01', position: 'Architect' }] } }));
  const r = await run('cv', 'update', file, '--cv', '70', '--yes', '--json');
  assert.equal(r.code, 0, r.stderr);
  const cv = api.state.cvs.find((c) => c.id === '70');
  assert.deepEqual(cv.workingRoles.map((x) => x.name), ['Backendutvecklare']);
  assert.equal(cv.experiences[0].position, 'Architect');
  assert.equal(cv.experiences[0].startedAt, '2026-01-01');
  assert.equal(cv.experiences[0].ongoing, true);
});

test('cv writes need --yes or --dry-run with --json', async () => {
  const r = await run('cv', 'skill', 'Java', '--json');
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.stdout).error.code, 'CONFIRMATION_REQUIRED');
  assert.equal(api.cvWrites().length, 0);
});

test('cv skill with an unknown name fails with INVALID_CHANGE', async () => {
  const r = await run('cv', 'skill', 'Kotlinnn', '--yes', '--json');
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.stdout).error.code, 'INVALID_CHANGE');
});

test('cv search, cv new --copy, cv primary and cv intro', async () => {
  const search = await run('cv', 'search', 'roles', 'backend');
  assert.match(search.stdout, /16 +Backendutvecklare/);

  const created = JSON.parse((await run('cv', 'new', 'en', '--copy', '71', '--yes', '--json')).stdout);
  assert.equal(created.saved, true);
  const copy = api.state.cvs.find((c) => c.id === created.cv.id);
  assert.equal(copy.title, 'Utvecklare');
  assert.equal(copy.primary, false);

  await run('cv', 'primary', created.cv.id, '--yes');
  assert.deepEqual(api.state.cvs.filter((c) => c.primary).map((c) => c.id), [created.cv.id]);

  const intro = await run('cv', 'intro', 'short', '--cv', '70');
  assert.equal(intro.code, 0, intro.stderr);
  assert.match(intro.stdout, /Intro \(short\)/);
  assert.match(intro.stdout, /Not saved/);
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
