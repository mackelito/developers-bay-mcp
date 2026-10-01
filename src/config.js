import { mkdir, readFile, writeFile, rm, chmod, rename } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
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

/** Writes to a temp file and renames it into place, so a reader never sees a half-written config. */
export async function writeConfig(config) {
  const path = configPath();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
    await chmod(tmp, 0o600);
    await renameWithRetry(tmp, path);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  return path;
}

/** On Windows a file can't be replaced while someone has it open, so retry for up to about two seconds. */
async function renameWithRetry(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (err) {
      if (attempt >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
      await new Promise((r) => setTimeout(r, Math.min(10 * (attempt + 1), 100)));
    }
  }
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
