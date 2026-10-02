// "developers-bay setup": find installed AI clients and add the developers-bay MCP server to them.
import { existsSync, readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const SERVER_NAME = 'developers-bay';
const PACKAGE_NAME = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).name;
const LEGACY_SERVER_NAME = 'devbay'; // name before the rename; removed when we add the new one

/**
 * How AI clients should start the server.
 * If we're running from an npx cache, point at npx (so updates come automatically);
 * otherwise at this checkout / global install. Absolute paths, because GUI apps
 * like Claude Desktop don't get your shell's PATH (nvm, volta, …).
 */
export function serverEntry({ execPath = process.execPath, script = fileURLToPath(new URL('../cli/developers-bay.js', import.meta.url)) } = {}) {
  const viaNpx = /[\\/]_npx[\\/]/.test(script);
  if (viaNpx) {
    const npx = join(dirname(execPath), process.platform === 'win32' ? 'npx.cmd' : 'npx');
    return { command: existsSync(npx) ? npx : 'npx', args: ['-y', PACKAGE_NAME, 'mcp'] };
  }
  return { command: execPath, args: [script, 'mcp'] };
}

/** JSON-config based clients we know about, with their config file paths. */
export function jsonClients({ home = homedir(), platform = process.platform, env = process.env } = {}) {
  const appData = env.APPDATA || join(home, 'AppData', 'Roaming');
  const claudeDesktopDir =
    platform === 'darwin' ? join(home, 'Library', 'Application Support', 'Claude')
      : platform === 'win32' ? join(appData, 'Claude')
        : join(env.XDG_CONFIG_HOME || join(home, '.config'), 'Claude');
  return [
    { id: 'claude-desktop', name: 'Claude Desktop', dir: claudeDesktopDir, file: join(claudeDesktopDir, 'claude_desktop_config.json'), restart: true },
    { id: 'cursor', name: 'Cursor', dir: join(home, '.cursor'), file: join(home, '.cursor', 'mcp.json') },
    { id: 'windsurf', name: 'Windsurf', dir: join(home, '.codeium', 'windsurf'), file: join(home, '.codeium', 'windsurf', 'mcp_config.json') },
  ].map((c) => ({ ...c, installed: existsSync(c.dir) }));
}

/** Read a JSON config, returning the current developers-bay entry (if any). */
export function readServerEntry(file) {
  if (!existsSync(file)) return null;
  const config = JSON.parse(readFileSync(file, 'utf8') || '{}');
  return config.mcpServers?.[SERVER_NAME] ?? null;
}

/** Add/replace the developers-bay server in a JSON config. Keeps a .bak of the previous file. */
export function writeServerEntry(file, entry) {
  let config = {};
  if (existsSync(file)) {
    const raw = readFileSync(file, 'utf8');
    try {
      config = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      throw new Error(`${file} is not valid JSON – fix it or add the server manually.`);
    }
    copyFileSync(file, `${file}.bak`);
  } else {
    mkdirSync(dirname(file), { recursive: true });
  }
  const { [LEGACY_SERVER_NAME]: _legacy, ...servers } = config.mcpServers || {};
  config.mcpServers = { ...servers, [SERVER_NAME]: entry };
  writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
}

/** Path to the Claude Code CLI, if installed. */
export function findClaudeCode({ env = process.env } = {}) {
  const names = process.platform === 'win32' ? ['claude.cmd', 'claude.exe'] : ['claude'];
  for (const dir of (env.PATH || '').split(delimiter)) {
    for (const n of names) if (dir && existsSync(join(dir, n))) return join(dir, n);
  }
  return null;
}

export function addToClaudeCode(claudePath, entry) {
  for (const name of [SERVER_NAME, LEGACY_SERVER_NAME]) {
    try {
      execFileSync(claudePath, ['mcp', 'remove', '--scope', 'user', name], { stdio: 'ignore' });
    } catch { /* not there */ }
  }
  execFileSync(claudePath, ['mcp', 'add', '--scope', 'user', SERVER_NAME, '--', entry.command, ...entry.args], { stdio: 'ignore' });
}
