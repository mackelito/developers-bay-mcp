// MCP server over real stdio against the fake API.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { startFakeApi } from '../test-support/fake-api.js';

let api, proc, nextId = 1;
const waiting = new Map();

before(async () => {
  api = await startFakeApi();
  proc = spawn('node', ['cli/developers-bay.js', 'mcp'], {
    env: { ...process.env, DEVELOPERS_BAY_TOKEN: 'secret', DEVELOPERS_BAY_API_URL: api.url, XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'developers-bay-')) },
  });
  createInterface({ input: proc.stdout }).on('line', (line) => {
    const msg = JSON.parse(line);
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
  });
});
after(() => { proc.stdin.end(); api.close(); });
beforeEach(() => api.reset());

function rpc(method, params) {
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
const call = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;

test('initialize + tools/list', async () => {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'developers-bay');
  assert.ok(init.result.instructions.includes('confirm=true'));
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const list = await rpc('tools/list');
  assert.deepEqual(list.result.tools.map((t) => t.name), ['connect', 'connection_status', 'list_time_reports', 'get_time_report', 'set_hours', 'fill_week', 'fill_month', 'list_cvs', 'get_cv']);
});

test('get_time_report returns structured content', async () => {
  const res = await call('get_time_report', { month: '2026-09' });
  assert.equal(res.isError, false);
  assert.equal(res.structuredContent.id, '500');
  assert.equal(res.structuredContent.days.length, 30);
  assert.ok(res.structuredContent.today);
});

test('set_hours previews without confirm, saves with confirm', async () => {
  const preview = await call('set_hours', { entries: [{ date: '2026-09-02', hours: 7.5, comment: 'Workshop' }] });
  assert.equal(preview.structuredContent.saved, false);
  assert.equal(preview.structuredContent.preview, true);
  assert.equal(preview.structuredContent.reports[0].changes[0].to, '07:30');
  assert.equal(api.updates().length, 0);

  const saved = await call('set_hours', { entries: [{ date: '2026-09-02', hours: '7:30', comment: 'Workshop' }], confirm: true });
  assert.equal(saved.structuredContent.saved, true);
  assert.match(saved.structuredContent.notice, /personally responsible.*https:\/\/box\.developersbay\.se/);
  assert.equal(preview.structuredContent.notice, undefined);
  assert.equal(api.updates().length, 1);
  assert.equal(api.state.reports[0].timeReportEntries[1].comment, 'Workshop');
});

test('fill_month with confirm fills empty workdays', async () => {
  const res = await call('fill_month', { month: '2026-09', to_end: true, confirm: true });
  assert.equal(res.structuredContent.saved, true);
  assert.equal(res.structuredContent.reports[0].changes.length, 21); // 22 workdays minus the one already filled
});

test('errors come back as isError with a code', async () => {
  const res = await call('set_hours', { entries: [{ date: '2026-09-02', hours: 'lots' }] });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /Invalid hours/);
  const unknown = await rpc('tools/call', { name: 'nope', arguments: {} });
  assert.equal(unknown.error.code, -32602);
});

test('list_cvs lists the current user\'s CVs', async () => {
  const res = await call('list_cvs', {});
  assert.equal(res.isError, false);
  assert.deepEqual(res.structuredContent.cvs.map((c) => [c.id, c.primary, c.language]), [['70', false, 'en'], ['71', true, 'sv']]);
  assert.equal(api.state.requests.find((r) => r.query.includes('cvs(')).variables.userId, '1');
});

test('get_cv defaults to the primary CV, sorts newest first and flags hidden items', async () => {
  const cv = (await call('get_cv', {})).structuredContent;
  assert.equal(cv.id, '71');
  assert.deepEqual(cv.roles, ['Fullstack developer']);
  assert.deepEqual(cv.skills, [{ name: 'JavaScript', level: 5 }, { name: 'COBOL', level: 1, hidden: true }]);
  assert.deepEqual(cv.experiences.map((e) => [e.customer, e.from, e.to, e.ongoing]), [['Shop', '2022-02-01', null, true], ['Bank', '2019-01-01', '2021-06-30', false]]);
});

test('get_cv by id, and NOT_FOUND for an unknown id', async () => {
  assert.equal((await call('get_cv', { cv_id: '70' })).structuredContent.title, 'Developer');
  const res = await call('get_cv', { cv_id: '999' });
  assert.equal(res.isError, true);
  assert.equal(JSON.parse(res.content[0].text).error.code, 'NOT_FOUND');
});
