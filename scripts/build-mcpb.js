#!/usr/bin/env node
// Builds dist/developers-bay-<version>.mcpb – a one-click Claude Desktop Extension.
// Usage: npm run build:mcpb
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { TOOLS } from '../src/mcp.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const stage = join(root, 'dist', 'mcpb');
const out = join(root, 'dist', `developers-bay-${pkg.version}.mcpb`);

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

function copy(src, dest) {
  if (statSync(src).isDirectory()) {
    mkdirSync(dest, { recursive: true });
    for (const name of readdirSync(src)) copy(join(src, name), join(dest, name));
  } else {
    copyFileSync(src, dest);
  }
}

for (const p of ['cli', 'src', 'package.json', 'LICENSE', 'README.md']) copy(join(root, p), join(stage, p));
copy(join(root, 'mcpb', 'icon.png'), join(stage, 'icon.png'));

const manifest = JSON.parse(readFileSync(join(root, 'mcpb', 'manifest.json'), 'utf8'));
manifest.version = pkg.version;
manifest.tools = TOOLS.map((t) => ({ name: t.name, description: t.description }));
if (pkg.repository?.url) {
  manifest.repository = { type: 'git', url: pkg.repository.url };
  manifest.homepage = pkg.homepage;
}
writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const mcpb = ['-y', '@anthropic-ai/mcpb@2'];
execFileSync('npx', [...mcpb, 'validate', join(stage, 'manifest.json')], { stdio: 'inherit' });
execFileSync('npx', [...mcpb, 'pack', stage, out], { stdio: 'inherit' });
console.log(`\n✔ Built ${out}`);
