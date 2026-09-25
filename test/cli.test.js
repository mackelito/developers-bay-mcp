// End-to-end: runs the CLI against a fake GraphQL server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let server, url, requests, report;

function freshReport() {
  const entries = [];
  for (let d = 1; d <= 30; d++) {
    const date = `2026-09-${String(d).padStart(2, '0')}`;
    entries.push({ id: String(100 + d), timeReportId: '500', type: 'common', date, hours: d === 1 ? '08:00' : '00:00', comment: null, usageFee: null });
  }
  return { id: '500', date: '2026-09-01', totalHours: 8, usage: { id: '1', firstName: 'Test', lastName: 'User' }, timeReportEntries: entries };
}

before(async () => {
  server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { query, variables } = JSON.parse(body);
    requests.push({ auth: req.headers.authorization, query, variables });
    let data;
    if (query.includes('timeReports(')) {
      data = { timeReports: { totalCount: 1, edges: [{ node: report }], pageInfo: { currentPage: 1, hasNextPage: false, hasPreviousPage: false } } };
    } else if (query.includes('updateTimeReport')) {
      for (const e of variables.input.timeReportEntries) Object.assign(report.timeReportEntries.find((x) => x.id === e.id), e);
      data = { updateTimeReport: report };
    } else {
      data = { timeReport: report };
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ data }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}/graphql`;
});

after(() => server.close());

function run(...args) {
  return new Promise((resolve) => {
    execFile('node', ['bin/devbay.js', ...args], {
      env: { ...process.env, DEVBAY_TOKEN: 'secret', DEVBAY_API_URL: url, XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'devbay-')) },
    }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }));
  });
}

test('set saves one day and sends bearer token', async () => {
  requests = []; report = freshReport();
  const r = await run('set', '2026-09-02', '7.5', 'Planering', '--yes');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Wed 2026-09-02 {2}00:00 → 07:30/);
  const upd = requests.find((q) => q.query.includes('updateTimeReport'));
  assert.equal(upd.auth, 'Bearer secret');
  assert.equal(upd.variables.id, '500');
  assert.equal(upd.variables.input.timeReportEntries.length, 30);
  assert.equal(report.timeReportEntries[1].hours, '07:30');
  assert.equal(report.timeReportEntries[1].comment, 'Planering');
  assert.equal(report.timeReportEntries[0].hours, '08:00');
});

test('dry run does not save', async () => {
  requests = []; report = freshReport();
  const r = await run('set', '2026-09-03', '8', '--dry-run');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /dry run/);
  assert.equal(requests.some((q) => q.query.includes('updateTimeReport')), false);
});

test('fill --to-end fills empty workdays only, skipping weekends', async () => {
  requests = []; report = freshReport();
  const r = await run('fill', '2026-09', '8', '--to-end', '--yes');
  assert.equal(r.code, 0, r.stderr);
  const filled = report.timeReportEntries.filter((e) => e.hours === '08:00').map((e) => e.date);
  assert.equal(filled.length, 22); // 22 weekdays in Sept 2026
  assert.ok(!filled.includes('2026-09-05')); // Saturday
  assert.doesNotMatch(r.stdout, /2026-09-01/); // already had hours
});

test('without --yes and no TTY it refuses to save', async () => {
  requests = []; report = freshReport();
  const r = await run('set', '2026-09-02', '8');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--yes/);
});

test('status prints the month', async () => {
  requests = []; report = freshReport();
  const r = await run('status', '2026-09');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Time report 500 · 2026-09 · Test User/);
  assert.match(r.stdout, /Tue 2026-09-01 {2}08:00/);
  assert.match(r.stdout, /Total: 08:00/);
});
