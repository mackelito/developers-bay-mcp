import { mkdir, readFile, writeFile, rm, chmod } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';

const configBase = () => process.env.XDG_CONFIG_HOME || join(homedir(), '.config');

export function configPath() {
  return join(configBase(), 'developers-bay', 'config.json');
}

/** Where versions before the rename (when the tool was called "devbay") kept the config. */
export function legacyConfigPath() {
  return join(configBase(), 'devbay', 'config.json');
}

export async function readConfig() {
  for (const path of [configPath(), legacyConfigPath()]) {
    try {
      return JSON.parse(await readFile(path, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') continue;
      throw new Error(`Could not read ${path}: ${err.message}`);
    }
  }
  return {};
}

/** Token from the environment. DEVBAY_TOKEN is the pre-rename name and still works. */
export function envToken() {
  return process.env.DEVELOPERS_BAY_TOKEN || process.env.DEVBAY_TOKEN || undefined;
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
  await rm(legacyConfigPath(), { force: true });
}

/** Token from env (DEVELOPERS_BAY_TOKEN) wins over the config file. */
export async function resolveSettings() {
  const config = await readConfig();
  return {
    token: envToken() || config.token,
    url: process.env.DEVELOPERS_BAY_API_URL || process.env.DEVBAY_API_URL || config.url,
    defaultReport: config.defaultReport,
  };
}
