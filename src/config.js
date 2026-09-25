import { mkdir, readFile, writeFile, rm, chmod } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';

export function configPath() {
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(base, 'devbay', 'config.json');
}

export async function readConfig() {
  try {
    return JSON.parse(await readFile(configPath(), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw new Error(`Could not read ${configPath()}: ${err.message}`);
  }
}

export async function writeConfig(config) {
  const path = configPath();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  await chmod(path, 0o600);
  return path;
}

export async function clearConfig() {
  await rm(configPath(), { force: true });
}

/** Token from env (DEVBAY_TOKEN) wins over the config file. */
export async function resolveSettings() {
  const config = await readConfig();
  return {
    token: process.env.DEVBAY_TOKEN || config.token,
    url: process.env.DEVBAY_API_URL || config.url,
    defaultReport: config.defaultReport,
  };
}
