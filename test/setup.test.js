import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { serverEntry, jsonClients, writeServerEntry, readServerEntry } from '../src/setup.js';
import { startFakeApi } from '../test-support/fake-api.js';

test('serverEntry uses npx when run from the npx cache, else absolute paths', () => {
  const npx = serverEntry({ execPath: '/opt/node/bin/node', script: '/Users/x/.npm/_npx/abc/node_modules/@mackelito/developers-bay/cli/developers-bay.js' });
  assert.deepEqual(npx.args, ['-y', '@mackelito/developers-bay', 'mcp']);
  const local = serverEntry({ execPath: '/opt/node/bin/node', script: '/Users/x/Projects/developers-bay/bin/developers-bay.js' });
  assert.deepEqual(local, { command: '/opt/node/bin/node', args: ['/Users/x/Projects/developers-bay/bin/developers-bay.js', 'mcp'] });
});

test('jsonClients knows where Claude Desktop lives per platform', () => {
  const mac = jsonClients({ home: '/Users/x', platform: 'darwin', env: {} }).find((c) => c.id === 'claude-desktop');
  assert.match(mac.file, /^[\\/]Users[\\/]x[\\/]Library[\\/]Application Support[\\/]Claude[\\/]claude_desktop_config\.json$/);
  const win = jsonClients({ home: 'C:/Users/x', platform: 'win32', env: { APPDATA: 'C:/Users/x/AppData/Roaming' } }).find((c) => c.id === 'claude-desktop');
  assert.match(win.file, /AppData[\\/]Roaming[\\/]Claude[\\/]claude_desktop_config\.json$/);
});

test('writeServerEntry keeps other servers and makes a backup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'developers-bay-setup-'));
  const file = join(dir, 'config.json');
  writeFileSync(file, JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } }));
  writeServerEntry(file, { command: 'node', args: ['a', 'mcp'] });
  const config = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(config.theme, 'dark');
  assert.deepEqual(config.mcpServers.other, { command: 'x' });
  assert.deepEqual(readServerEntry(file), { command: 'node', args: ['a', 'mcp'] });
  assert.ok(existsSync(`${file}.bak`));
});

test('writeServerEntry refuses to touch broken JSON', () => {
  const dir = mkdtempSync(join(tmpdir(), 'developers-bay-setup-'));
  const file = join(dir, 'config.json');
  writeFileSync(file, '{ nope');
  assert.throws(() => writeServerEntry(file, { command: 'x', args: [] }), /not valid JSON/);
  assert.equal(readFileSync(file, 'utf8'), '{ nope');
});

let api;
before(async () => { api = await startFakeApi(); });
after(() => api.close());

test('developers-bay setup --yes configures installed clients only', async () => {
  const home = mkdtempSync(join(tmpdir(), 'developers-bay-home-'));
  const xdg = join(home, '.config');
  mkdirSync(join(home, '.cursor'), { recursive: true });
  // Claude Desktop "installed" in the location for this platform
  const desktop = jsonClients({ home, env: { XDG_CONFIG_HOME: xdg, APPDATA: join(home, 'AppData', 'Roaming') } }).find((c) => c.id === 'claude-desktop');
  mkdirSync(desktop.dir, { recursive: true });

  const r = await new Promise((resolve) => {
    execFile('node', ['cli/developers-bay.js', 'setup', '--yes', '--json'], {
      env: { PATH: dirname(process.execPath), HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: xdg, APPDATA: join(home, 'AppData', 'Roaming'), DEVELOPERS_BAY_TOKEN: 'secret', DEVELOPERS_BAY_API_URL: api.url },
    }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }));
  });
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const data = JSON.parse(r.stdout);
  assert.equal(data.token, 'ok');
  const byId = Object.fromEntries(data.clients.map((c) => [c.id, c.status]));
  assert.equal(byId['cursor'], 'configured');
  assert.equal(byId['claude-desktop'], 'configured');
  assert.equal(byId['windsurf'], undefined);
  const cursor = JSON.parse(readFileSync(join(home, '.cursor', 'mcp.json'), 'utf8'));
  assert.deepEqual(cursor.mcpServers['developers-bay'].args.slice(-1), ['mcp']);
});
