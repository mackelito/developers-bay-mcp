// The npm package and the MCP Registry entry (server.json) must agree, or publishing fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const pkg = read('package.json');
const server = read('server.json');

test('server.json matches package.json', () => {
  assert.equal(server.name, pkg.mcpName);
  assert.equal(server.version, pkg.version);
  assert.equal(server.description.length <= 100, true, 'the registry allows at most 100 characters');
  assert.match(server.description, /unofficial/i);
  const [npm] = server.packages;
  assert.equal(npm.registryType, 'npm');
  assert.equal(npm.identifier, pkg.name);
  assert.equal(npm.version, pkg.version);
  assert.deepEqual(npm.packageArguments, [{ type: 'positional', value: 'mcp' }]);
});
