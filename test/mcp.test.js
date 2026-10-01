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
  assert.deepEqual(list.result.tools.map((t) => t.name), ['connect', 'connection_status', 'list_time_reports', 'get_time_report', 'set_hours', 'fill_week', 'fill_month', 'list_cvs', 'get_cv', 'search_cv_catalog', 'update_cv', 'create_cv', 'generate_cv_intro']);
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

test('time reports have status and url; a closed month can\'t be changed', async () => {
  const got = await call('get_time_report', { month: '2026-09' });
  assert.equal(got.structuredContent.status, 'open');
  assert.equal(got.structuredContent.url, 'https://box.developersbay.se/time-reports/500');

  api.state.reports[0].status = 0;
  const list = await call('list_time_reports', {});
  assert.deepEqual(list.structuredContent.reports.map((r) => [r.id, r.status]), [['500', 'closed']]);
  const res = await call('set_hours', { entries: [{ date: '2026-09-02', hours: 8 }] });
  assert.equal(res.isError, true);
  const { error } = JSON.parse(res.content[0].text);
  assert.equal(error.code, 'REPORT_CLOSED');
  assert.equal(error.details.url, 'https://box.developersbay.se/time-reports/500');
  assert.equal(api.updates().length, 0);
});

test('instructions tell the assistant to link to BOX instead of closing a month', async () => {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.match(init.result.instructions, /can't close a month/);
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
  assert.deepEqual(cv.skills, [{ name: 'JavaScript', level: 5, wantWork: false }, { name: 'COBOL', level: 1, wantWork: false, hidden: true }]);
  assert.equal(cv.workingTerm, '9-15');
  assert.deepEqual(cv.contacts, [{ name: 'linkedin', value: 'https://linkedin.com/in/test' }]);
  assert.deepEqual(cv.experiences.map((e) => [e.customer, e.from, e.to, e.ongoing]), [['Shop', '2022-02-01', null, true], ['Bank', '2019-01-01', '2021-06-30', false]]);
});

test('update_cv previews without confirm, then saves only the touched fields', async () => {
  const changes = {
    description: 'New intro',
    skills: { set: [{ name: 'JavaScript', level: 4, want_work: true }, { name: 'Kotlin', level: 2 }], remove: ['COBOL'] },
    languages: { set: [{ name: 'Tyska', level: 2 }] },
    experiences: { update: [{ id: '10', technologies: 'Java, Kotlin' }], remove: ['11'] },
    working_term: '15+',
  };
  const preview = (await call('update_cv', { changes })).structuredContent;
  assert.equal(preview.preview, true);
  assert.deepEqual(preview.changes.map((c) => `${c.change} ${c.field} ${c.label}`), [
    'set description description', 'set workingTerm years of experience',
    'remove skills COBOL', 'update skills JavaScript', 'add skills Kotlin',
    'add languages German', 'remove experiences 2022-02 – now Tech lead @ Shop', 'update experiences 2019-01 – 2021-06 Developer @ Bank',
  ]);
  assert.equal(api.cvWrites().length, 0);

  const saved = (await call('update_cv', { changes, confirm: true })).structuredContent;
  assert.equal(saved.saved, true);
  assert.equal(saved.warning, undefined);
  const { input } = api.cvWrites()[0].variables;
  assert.deepEqual(Object.keys(input).sort(), ['description', 'experiences', 'languages', 'skills', 'workingTerm']);
  assert.deepEqual(input.skills.map((s) => [s.id, s.pivot.level, s.pivot.wantWork]), [['1', 4, true], ['201', 2, false]]);
  assert.deepEqual(input.languages, [{ code: 'sv', pivot: { level: 5 } }, { code: 'de', pivot: { level: 2 } }]);
  assert.deepEqual(input.experiences.map((e) => [e.id, e.technologies, e.position]), [['10', 'Java, Kotlin', 'Developer']]);
  const cv = api.state.cvs.find((c) => c.id === '71');
  assert.deepEqual(cv.workingRoles.map((r) => r.name), ['Fullstack developer']); // untouched
});

test('update_cv reports nothing to change, and rejects unknown items with suggestions', async () => {
  const same = (await call('update_cv', { changes: { title: 'Utvecklare', skills: { set: [{ name: 'javascript', level: 5 }] } } })).structuredContent;
  assert.equal(same.saved, false);
  assert.deepEqual(same.changes, []);

  const res = await call('update_cv', { changes: { roles: { add: ['Backend'] } } });
  assert.equal(res.isError, true);
  const { error } = JSON.parse(res.content[0].text);
  assert.equal(error.code, 'INVALID_CHANGE');
  assert.deepEqual(error.details.suggestions, ['Backendutvecklare']);

  const missing = await call('update_cv', { changes: { experiences: { update: [{ id: '999', position: 'X' }] } } });
  assert.equal(JSON.parse(missing.content[0].text).error.code, 'INVALID_CHANGE');
});

test('search_cv_catalog finds skills and filters roles by language', async () => {
  const skills = (await call('search_cv_catalog', { catalog: 'skills', search: 'java' })).structuredContent.results;
  assert.deepEqual(skills.map((s) => s.name), ['JavaScript', 'Java']);
  const roles = (await call('search_cv_catalog', { catalog: 'roles', language: 'sv' })).structuredContent.results;
  assert.deepEqual(roles, [{ id: '16', name: 'Backendutvecklare' }]);
  const roleQuery = api.state.requests.find((r) => r.query.includes('allWorkingRoles'));
  assert.deepEqual(roleQuery.variables, { language: 'sv' });
});

test('create_cv copies a CV after confirm', async () => {
  const preview = (await call('create_cv', { language: 'en', copy_from_cv_id: '71' })).structuredContent;
  assert.equal(preview.preview, true);
  assert.equal(preview.create.copyOf.id, '71');
  assert.equal(api.cvWrites().length, 0);

  const saved = (await call('create_cv', { language: 'en', copy_from_cv_id: '71', confirm: true })).structuredContent;
  assert.equal(saved.saved, true);
  assert.equal(saved.cv.language, 'en');
  assert.deepEqual(api.cvWrites()[0].variables.input, { language: { code: 'en' }, userId: '1', makeCopy: true, cvId: '71' });
});

test('generate_cv_intro returns the suggestion without changing the CV', async () => {
  const res = (await call('generate_cv_intro', { instruction: 'kort' })).structuredContent;
  assert.equal(res.status, 'done');
  assert.equal(res.suggestion, 'Intro (kort)');
  assert.equal(api.state.cvs.find((c) => c.id === '71').description, 'Fullstack');
});

test('get_cv by id, and NOT_FOUND for an unknown id', async () => {
  assert.equal((await call('get_cv', { cv_id: '70' })).structuredContent.title, 'Developer');
  const res = await call('get_cv', { cv_id: '999' });
  assert.equal(res.isError, true);
  assert.equal(JSON.parse(res.content[0].text).error.code, 'NOT_FOUND');
});
