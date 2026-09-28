import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeApi } from '../test-support/fake-api.js';

let api, xdg;
before(async () => {
  api = await startFakeApi();
  xdg = mkdtempSync(join(tmpdir(), 'devbay-connect-'));
  process.env.XDG_CONFIG_HOME = xdg;
  process.env.DEVBAY_API_URL = api.url;
  delete process.env.DEVBAY_TOKEN;
});
after(() => api.close());

test('connect page saves a verified token locally and status reports it', async () => {
  const { startConnect, connectionStatus, stopConnect } = await import('../src/connect.js');
  assert.deepEqual(await connectionStatus(), { connected: false, reason: 'NO_TOKEN' });

  const { url } = await startConnect({ openBrowser: false });
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/connect\/[\w-]{20,}$/);

  const html = await (await fetch(url)).text();
  assert.match(html, /Create token/);
  assert.equal((await fetch(new URL('/connect/wrong', url))).status, 404);

  const nullOrigin = await (await fetch(url, { method: 'POST', headers: { origin: 'null' }, body: new URLSearchParams({ token: '' }) })).text();
  assert.match(nullOrigin, /Klistra in din token/);
  const sameOrigin = await (await fetch(url, { method: 'POST', headers: { origin: new URL(url).origin }, body: new URLSearchParams({ token: '' }) })).text();
  assert.match(sameOrigin, /Klistra in din token/);

  const empty = await (await fetch(url, { method: 'POST', body: new URLSearchParams({ token: '' }) })).text();
  assert.match(empty, /Klistra in din token/);

  const done = await (await fetch(url, { method: 'POST', body: new URLSearchParams({ token: 'secret-token' }) })).text();
  assert.match(done, /Klart/);
  assert.match(done, /Test User/);

  const file = join(xdg, 'devbay', 'config.json');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).token, 'secret-token');
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(api.state.requests.at(-1).auth, 'Bearer secret-token');

  const status = await connectionStatus();
  assert.equal(status.connected, true);
  assert.equal(status.user, 'Test User');
  assert.ok(!JSON.stringify(status).includes('secret-token'));

  // page is single-use: server stops after success
  await assert.rejects(fetch(url));
  stopConnect();
});

test('connect rejects cross-origin posts', async () => {
  const { startConnect, stopConnect } = await import('../src/connect.js');
  const { url } = await startConnect({ openBrowser: false });
  const res = await fetch(url, { method: 'POST', headers: { origin: 'https://evil.example' }, body: new URLSearchParams({ token: 'x' }) });
  assert.equal(res.status, 403);
  stopConnect();
});

test('waitForConnection returns as soon as a token is saved, and times out otherwise', async () => {
  const { waitForConnection } = await import('../src/connect.js');
  const { writeConfig, readConfig } = await import('../src/config.js');
  await writeConfig({});

  const timedOut = await waitForConnection({ timeoutMs: 300, intervalMs: 50 });
  assert.equal(timedOut.connected, false);
  assert.equal(timedOut.timedOut, true);

  const started = Date.now();
  const waiting = waitForConnection({ timeoutMs: 5000, intervalMs: 50 });
  setTimeout(async () => writeConfig({ ...(await readConfig()), token: 'late-token' }), 150);
  const status = await waiting;
  assert.equal(status.connected, true);
  assert.equal(status.user, 'Test User');
  assert.ok(!status.timedOut);
  assert.ok(Date.now() - started < 2000);

  // already connected: returns immediately
  const again = await waitForConnection({ timeoutMs: 5000 });
  assert.equal(again.connected, true);
  assert.equal(again.waitedSeconds, undefined);
});
