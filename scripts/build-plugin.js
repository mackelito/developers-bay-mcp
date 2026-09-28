#!/usr/bin/env node
// Builds dist/developers-bay.plugin – a Claude (Cowork / Claude Code) plugin with the MCP server bundled.
// The repo root itself is the plugin; this just zips the files the plugin needs.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const stage = join(root, 'dist', 'plugin');
const out = join(root, 'dist', 'developers-bay.plugin');

function copy(src, dest) {
  if (statSync(src).isDirectory()) {
    mkdirSync(dest, { recursive: true });
    for (const name of readdirSync(src)) copy(join(src, name), join(dest, name));
  } else {
    copyFileSync(src, dest);
  }
}

rmSync(stage, { recursive: true, force: true });
rmSync(out, { force: true });
mkdirSync(stage, { recursive: true });
for (const p of ['.mcp.json', 'hooks', 'skills', 'cli', 'src', 'package.json', 'README.md', 'LICENSE']) copy(join(root, p), join(stage, p));
mkdirSync(join(stage, '.claude-plugin'));
const manifest = JSON.parse(readFileSync(join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
manifest.version = pkg.version;
writeFileSync(join(stage, '.claude-plugin', 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');

execFileSync('zip', ['-qr', out, '.', '-x', '*.DS_Store'], { cwd: stage, stdio: 'inherit' });
console.log(`✔ Built ${out}`);
