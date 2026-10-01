import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeApi } from '../test-support/fake-api.js';

let api, xdg;
before(async () => {
  api = await startFakeApi();
  xdg = mkdtempSync(join(tmpdir(), 'developers-bay-connect-'));
  process.env.XDG_CONFIG_HOME = xdg;
  process.env.DEVELOPERS_BAY_API_URL = api.url;
  delete process.env.DEVELOPERS_BAY_TOKEN;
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

  const file = join(xdg, 'developers-bay', 'config.json');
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
  const saving = new Promise((r) => setTimeout(r, 150)).then(async () => writeConfig({ ...(await readConfig()), token: 'late-token' }));
  const [status] = await Promise.all([waiting, saving]);
  assert.equal(status.connected, true);
  assert.equal(status.user, 'Test User');
  assert.ok(!status.timedOut);
  assert.ok(Date.now() - started < 2000);

  // already connected: returns immediately
  const again = await waitForConnection({ timeoutMs: 5000 });
  assert.equal(again.connected, true);
  assert.equal(again.waitedSeconds, undefined);
});

test('readers never see a half-written config', async () => {
  const { writeConfig, readConfig, configPath } = await import('../src/config.js');
  const { readdirSync } = await import('node:fs');
  const { dirname } = await import('node:path');
  const big = { token: 'x'.repeat(200_000) };
  await writeConfig({ token: 'a' });
  let reading = true;
  const reader = (async () => {
    const seen = new Set();
    while (reading) {
      seen.add(await readConfig().then((c) => c.token, (err) => err.message));
      // Windows can't replace a file while it's open, so a reader that never lets go would starve the writer.
      await new Promise((r) => setTimeout(r, process.platform === 'win32' ? 15 : 1));
    }
    return seen;
  })();
  try {
    for (let i = 0; i < 30; i++) await writeConfig(i % 2 ? { token: 'a' } : big);
  } finally {
    reading = false; // never leave the reader spinning, even if a write fails
  }
  // Windows may briefly refuse to open a file that is being replaced; that's not a half-written file.
  const sharingError = (t) => /EPERM|EBUSY|EACCES/.test(t);
  assert.deepEqual([...await reader].filter((t) => t !== 'a' && t !== big.token && !sharingError(t)), []);
  assert.deepEqual(readdirSync(dirname(configPath())).filter((f) => f.endsWith('.tmp')), []);
});

test('config from before the rename (~/.config/devbay) and DEVBAY_TOKEN still work', async () => {
  const { readConfig, writeConfig, legacyConfigPath, configPath, envToken } = await import('../src/config.js');
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { dirname } = await import('node:path');
  rmSync(configPath(), { force: true });
  mkdirSync(dirname(legacyConfigPath()), { recursive: true });
  writeFileSync(legacyConfigPath(), JSON.stringify({ token: 'old-token' }));
  assert.equal((await readConfig()).token, 'old-token');
  await writeConfig({ token: 'new-token' });
  assert.equal((await readConfig()).token, 'new-token');

  process.env.DEVBAY_TOKEN = 'legacy-env';
  assert.equal(envToken(), 'legacy-env');
  process.env.DEVELOPERS_BAY_TOKEN = 'new-env';
  assert.equal(envToken(), 'new-env');
  delete process.env.DEVBAY_TOKEN;
  delete process.env.DEVELOPERS_BAY_TOKEN;
});
