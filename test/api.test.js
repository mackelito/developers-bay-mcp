import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '../src/api.js';
import { resolveReportId } from '../src/core.js';
import { startFakeApi, freshReport } from '../test-support/fake-api.js';

let api;
before(async () => { api = await startFakeApi(); });
after(() => api.close());
beforeEach(() => api.reset());

// 120 monthly reports, 2017-01 .. 2026-12, newest first on the API side.
function manyReports() {
  const reports = [];
  for (let i = 0; i < 120; i++) {
    const y = 2017 + Math.floor(i / 12);
    const m = String((i % 12) + 1).padStart(2, '0');
    reports.push(freshReport({ id: String(1000 + i), month: `${y}-${m}`, days: 1 }));
  }
  return reports;
}

const listRequests = () => api.state.requests.filter((r) => r.query.includes('timeReports('));

test('listReports({ max: 1 }) asks for a single report', async () => {
  api.state.reports = manyReports();
  const client = createClient({ token: 't', url: api.url });
  const reports = await client.listReports({ max: 1 });
  assert.equal(reports.length, 1);
  assert.equal(reports[0].date, '2026-12-01');
  assert.equal(listRequests().length, 1);
  assert.equal(listRequests()[0].variables.first, 1);
});

test('listReports without since still pages up to max', async () => {
  api.state.reports = manyReports();
  const client = createClient({ token: 't', url: api.url });
  const reports = await client.listReports({ max: 120 });
  assert.equal(reports.length, 120);
  assert.equal(listRequests().length, 3);
});

test('resolveReportId stops paging once reports are older than the month', async () => {
  api.state.reports = manyReports();
  const client = createClient({ token: 't', url: api.url });
  assert.equal(await resolveReportId(client, '2026-09'), String(1000 + 9 * 12 + 8));
  assert.equal(listRequests().length, 1);
});

test('resolveReportId keeps paging for an older month', async () => {
  api.state.reports = manyReports();
  const client = createClient({ token: 't', url: api.url });
  assert.equal(await resolveReportId(client, '2020-03'), String(1000 + 3 * 12 + 2));
  assert.equal(listRequests().length, 2);
});

test('resolveReportId still finds several reports for the same month across a page break', async () => {
  const reports = manyReports().slice(-50); // 2022-11 .. 2026-12
  reports.push(freshReport({ id: '9999', month: '2022-11', days: 1 })); // 51st report, lands on page 2
  api.state.reports = reports;
  const client = createClient({ token: 't', url: api.url });
  await assert.rejects(resolveReportId(client, '2022-11'), (err) => {
    assert.equal(err.code, 'MULTIPLE_REPORTS');
    assert.equal(err.details.reports.length, 2);
    return true;
  });
});
