#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline';
import { createClient } from '../src/api.js';
import { readFileSync } from 'node:fs';
import { readConfig, writeConfig, clearConfig, resolveSettings } from '../src/config.js';
import { parseHours, parseDate, parseMonth } from '../src/lib.js';
import {
  DevbayError, errorToJSON, resolveReportId, summarizeReport, summarizeReportListItem,
  weekChanges, monthChanges, planChanges, savePlans, describePlans, DISCLAIMER,
} from '../src/core.js';
import {
  summarizeCv, summarizeCvListItem, resolveCv, catalog, planCvUpdate, formatCvDiff, createCv, generateIntro, listWarnings,
} from '../src/cv.js';

const HELP = `developers-bay – report time to Developers Bay (BOX) from the terminal

Usage:
  developers-bay setup                         Save your token and add developers-bay to Claude, Cursor & co (start here)
  developers-bay login                         Save your API token (create one in BOX: My Profile → Access tokens)
  developers-bay logout                        Remove the saved token
  developers-bay reports                       List your time reports
  developers-bay status [YYYY-MM]              Show a month's reported hours (default: this month)
  developers-bay set <date> <hours> [comment]  Set hours for a day, e.g. "developers-bay set today 8"
  developers-bay week [hours]                  Fill empty workdays Mon–Fri this week (default 8h)
  developers-bay fill [YYYY-MM] [hours]        Fill empty workdays in a month up to today (default 8h)
  developers-bay cvs                           List your CVs
  developers-bay cv [id]                       Show a CV (default: your primary CV)
  developers-bay cv set <field> <value>        Set name, title or description, e.g. cv set title "Senior developer"
  developers-bay cv skill <name> [level]       Add a skill or change its level (1–5)
  developers-bay cv update <file.json | ->     Apply changes from JSON (same format as the MCP update_cv tool)
  developers-bay cv search <catalog> [text]    Look up skills, roles, industries, languages or working_terms
  developers-bay cv primary <id>               Make a CV your primary one
  developers-bay cv new <lang> [--copy <id>]   Create a CV (empty, or a copy of another CV)
  developers-bay cv intro [instruction]        Let BOX's AI suggest an intro (doesn't change the CV)
  developers-bay mcp                           Run as an MCP server (stdio) for AI assistants

Dates:  today | yesterday | YYYY-MM-DD | MM-DD | DD
Hours:  8 | 7.5 | 7,5 | 7:30 | 7h30

Options:
  -n, --dry-run        Show what would change, don't save
  -y, --yes            Don't ask for confirmation
  -r, --report <id>    Use a specific time report (if you have several per month)
      --json           Machine-readable output (writes need --yes or --dry-run)
      --overwrite      week/fill: also overwrite days that already have hours
      --last           week: use last week instead of this week
      --to-end         fill: fill the whole month, not just up to today
      --no-holidays    Treat Swedish public holidays as workdays
      --cv <id>        cv subcommands: which CV (default: your primary CV)
  -h, --help           Show this help

Environment:
  DEVELOPERS_BAY_TOKEN         API token (overrides the saved one)
  DEVELOPERS_BAY_API_URL       Override the GraphQL endpoint

Exit codes: 0 ok · 1 error · 2 aborted by user
`;

let opts, positionals;
try {
  ({ values: opts, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean', short: 'n' },
      yes: { type: 'boolean', short: 'y' },
      report: { type: 'string', short: 'r' },
      json: { type: 'boolean' },
      overwrite: { type: 'boolean' },
      last: { type: 'boolean' },
      'to-end': { type: 'boolean' },
      'no-holidays': { type: 'boolean' },
      cv: { type: 'string' },
      copy: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  }));
} catch (err) {
  fail(new DevbayError('USAGE', err.message), process.argv.includes('--json'));
}

const [command, ...args] = positionals;
const json = !!opts.json;
const holidays = !opts['no-holidays'];

try {
  if (opts.help || !command || command === 'help') {
    process.stdout.write(HELP);
  } else if (command === 'hook') {
    await hook(args[0]);
  } else if (command === 'mcp') {
    const { runMcpServer } = await import('../src/mcp.js');
    await runMcpServer();
  } else if (command === 'setup') {
    await setup();
  } else if (command === 'login') {
    await login();
  } else if (command === 'logout') {
    await clearConfig();
    out({ ok: true }, 'Token removed.');
  } else if (command === 'reports') {
    await reports();
  } else if (command === 'status') {
    await status(args[0]);
  } else if (command === 'set') {
    await set(args);
  } else if (command === 'week') {
    await write(weekChanges(parseHours(args[0] ?? 8), { last: opts.last, holidays }), { onlyEmpty: !opts.overwrite });
  } else if (command === 'fill') {
    await fill(args);
  } else if (command === 'cvs') {
    await cvs();
  } else if (command === 'cv') {
    await cv(args);
  } else {
    throw new DevbayError('USAGE', `Unknown command "${command}". Run "developers-bay --help".`);
  }
} catch (err) {
  fail(err, json);
}

// ---------------------------------------------------------------- commands

/** Claude plugin hooks. Must be fast and never fail the session: no network, silent on errors. */
async function hook(event) {
  if (event !== 'session-start') return;
  try {
    const { token } = await resolveSettings();
    if (token) return; // connected (or at least configured) – stay quiet
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext:
          'The developers-bay plugin (Developers Bay / BOX time reporting) is installed but not connected yet. ' +
          'In your first reply, briefly offer once to connect it (run the connect skill / call the connect tool). ' +
          'Keep it to one short sentence, answer the user\'s actual message first, and do not bring it up again if they decline.',
      },
    }) + '\n');
  } catch { /* never block the session */ }
}

async function login() {
  const token = process.stdin.isTTY ? await promptHidden('API token: ') : (await readStdin()).trim();
  const path = await saveToken(token);
  out({ ok: true, configPath: path }, `✔ Token verified and saved to ${path}`);
}

async function saveToken(token) {
  if (!token) throw new DevbayError('USAGE', 'No token given.');
  const { url } = await resolveSettings();
  await createClient({ token, url }).listReports({ max: 1 });
  return writeConfig({ ...(await readConfig()), token });
}

async function setup() {
  const { serverEntry, jsonClients, readServerEntry, writeServerEntry, findClaudeCode, addToClaudeCode } = await import('../src/setup.js');
  const dry = opts['dry-run'];
  const log = (...a) => { if (!json) console.log(...a); };
  const result = { token: null, clients: [] };

  // 1. Token
  const { token, url } = await resolveSettings();
  let tokenOk = false;
  if (token) {
    try {
      await createClient({ token, url }).listReports({ max: 1 });
      tokenOk = true;
    } catch (err) {
      if (err.code !== 'AUTH') throw err;
      log('Your saved token was rejected.');
    }
  }
  if (tokenOk) {
    result.token = 'ok';
    log('✔ API token works');
  } else if (dry) {
    result.token = 'missing';
    log('• Would ask for your API token');
  } else {
    if (!process.stdin.isTTY) throw new DevbayError('NO_TOKEN', 'No working token. Run "developers-bay login" first, or set DEVELOPERS_BAY_TOKEN.');
    log('First, create an API token in BOX: https://box.developersbay.se → My Profile → Access tokens → Create token');
    const path = await saveToken(await promptHidden('Paste your API token: '));
    result.token = 'saved';
    log(`✔ Token verified and saved to ${path}`);
  }

  // 2. Clients
  const entry = serverEntry();
  const ask = async (question) => {
    if (opts.yes || dry) return true;
    if (!process.stdin.isTTY) return false;
    return !/^(n|no|nej)$/i.test((await prompt(`${question} [Y/n] `)).trim());
  };

  for (const c of jsonClients()) {
    if (!c.installed) continue;
    const existing = readServerEntry(c.file);
    const same = existing && JSON.stringify(existing) === JSON.stringify(entry);
    if (same) {
      result.clients.push({ id: c.id, status: 'already-configured' });
      log(`✔ ${c.name}: already set up`);
      continue;
    }
    if (!(await ask(`Add developers-bay to ${c.name}${existing ? ' (replace existing entry)' : ''}?`))) {
      result.clients.push({ id: c.id, status: 'skipped' });
      continue;
    }
    if (dry) {
      result.clients.push({ id: c.id, status: 'would-configure', file: c.file });
      log(`• ${c.name}: would add developers-bay to ${c.file}`);
      continue;
    }
    writeServerEntry(c.file, entry);
    result.clients.push({ id: c.id, status: 'configured', file: c.file, restart: !!c.restart });
    log(`✔ ${c.name}: added${c.restart ? ' – restart the app to load it' : ''}`);
  }

  const claude = findClaudeCode();
  if (claude) {
    if (await ask('Add developers-bay to Claude Code?')) {
      if (dry) {
        result.clients.push({ id: 'claude-code', status: 'would-configure' });
        log('• Claude Code: would run "claude mcp add --scope user developers-bay"');
      } else {
        addToClaudeCode(claude, entry);
        result.clients.push({ id: 'claude-code', status: 'configured' });
        log('✔ Claude Code: added');
      }
    } else {
      result.clients.push({ id: 'claude-code', status: 'skipped' });
    }
  }

  if (!result.clients.length) {
    log('No supported AI clients found (Claude Desktop, Claude Code, Cursor, Windsurf).');
    log('Add this to your client\'s MCP config manually:\n' + JSON.stringify({ mcpServers: { 'developers-bay': entry } }, null, 2));
  } else {
    log('\nDone! Try asking your assistant: "Which days am I missing in my time report this month?"');
  }
  result.serverEntry = entry;
  if (json) out(result);
}

async function reports() {
  const list = (await (await getClient()).listReports()).map(summarizeReportListItem);
  out(
    { reports: list },
    list.length ? list.map((r) => `${r.id.padEnd(8)} ${r.month}  ${(r.status ?? '').padEnd(6)}  ${String(r.totalHours ?? 0).padStart(6)} h  ${r.user}`).join('\n') : 'No time reports found.',
  );
}

async function status(monthArg) {
  const client = await getClient();
  const ym = parseMonth(monthArg);
  const summary = summarizeReport(await client.getReport(await resolveReportId(client, ym, opts.report)), { holidays });
  out(summary, formatSummary(summary));
}

async function set(args) {
  if (args.length < 2) throw new DevbayError('USAGE', 'Usage: developers-bay set <date> <hours> [comment]');
  const date = parseDate(args[0]);
  const minutes = parseHours(args[1]);
  const comment = args.length > 2 ? args.slice(2).join(' ') : undefined;
  await write([{ date, minutes, comment }]);
}

async function fill(args) {
  let monthArg, hoursArg;
  for (const a of args) {
    if (/^\d{4}-\d{1,2}$/.test(a)) monthArg = a;
    else hoursArg = a;
  }
  const changes = monthChanges(parseMonth(monthArg), parseHours(hoursArg ?? 8), { toEnd: opts['to-end'], holidays });
  await write(changes, { onlyEmpty: !opts.overwrite });
}

async function cvs() {
  const list = (await (await getClient()).listCvs()).map(summarizeCvListItem);
  out(
    { cvs: list },
    list.length ? list.map((c) => `${c.id.padEnd(8)} ${(c.language ?? '').padEnd(3)} ${c.title ?? c.name ?? ''}${c.primary ? '  (primary)' : ''}`).join('\n') : 'No CVs found.',
  );
}

async function cv([sub, ...rest]) {
  const commands = { set: cvSet, skill: cvSkill, update: cvUpdate, search: cvSearch, primary: cvPrimary, new: cvNew, intro: cvIntro };
  if (Object.hasOwn(commands, sub)) return commands[sub](rest);
  const summary = summarizeCv(await resolveCv(await getClient(), sub));
  out(summary, formatCv(summary));
}

async function cvSet([field, ...value]) {
  if (!['name', 'title', 'description'].includes(field) || !value.length) throw new DevbayError('USAGE', 'Usage: developers-bay cv set <name|title|description> <value>');
  await cvChange({ [field]: value.join(' ') });
}

async function cvSkill([name, lvl]) {
  if (!name) throw new DevbayError('USAGE', 'Usage: developers-bay cv skill <name> [level 1–5]');
  await cvChange({ skills: { set: [{ name, ...(lvl ? { level: lvl } : {}) }] } });
}

async function cvUpdate([file]) {
  if (!file) throw new DevbayError('USAGE', 'Usage: developers-bay cv update <changes.json | ->');
  let changes;
  try {
    changes = JSON.parse(file === '-' ? await readStdin() : readFileSync(file, 'utf8'));
  } catch (err) {
    throw new DevbayError('USAGE', `Could not read changes: ${err.message}`);
  }
  await cvChange(changes);
}

async function cvPrimary([id]) {
  if (!id) throw new DevbayError('USAGE', 'Usage: developers-bay cv primary <id>');
  await cvChange({ primary: true }, id);
}

async function cvChange(changes, id = opts.cv) {
  const client = await getClient();
  const current = await resolveCv(client, id);
  const { input, diff } = await planCvUpdate(client, current, changes);
  const target = summarizeCvListItem(current);
  if (!diff.length) return out({ saved: false, cv: target, changes: [] }, '✔ Nothing to change – the CV already looks like that.');
  if (!(await confirm({ cv: target, changes: diff }, `CV ${target.id} (${target.title ?? target.name ?? ''}):\n${formatCvDiff(diff)}`))) return;
  const updated = await client.updateCv(current.id, input);
  const warn = listWarnings(input, updated);
  out({ saved: true, cv: summarizeCvListItem(updated), changes: diff, ...warn }, `✔ Saved CV ${target.id}${warn.warning ? `\n⚠ ${warn.warning}` : ''}`);
}

async function cvSearch([kind, ...text]) {
  if (!kind) throw new DevbayError('USAGE', 'Usage: developers-bay cv search <skills|roles|industries|languages|working_terms> [text]');
  const results = await catalog(await getClient(), kind, { search: text.join(' ') || undefined });
  out({ catalog: kind, results }, results.length ? results.map((r) => `${String(r.id ?? r.code).padEnd(8)} ${r.name}`).join('\n') : 'No matches.');
}

async function cvNew([language]) {
  if (!language) throw new DevbayError('USAGE', 'Usage: developers-bay cv new <language code, e.g. sv or en> [--copy <cv id>]');
  const client = await getClient();
  const source = opts.copy ? summarizeCvListItem(await client.getCv(opts.copy)) : null;
  const plan = { language, copyOf: source };
  if (!(await confirm({ create: plan }, `Create a new ${language} CV${source ? ` as a copy of CV ${source.id} (${source.title ?? source.name ?? ''})` : ''}`))) return;
  const created = summarizeCvListItem(await createCv(client, { language, copyFrom: source?.id }));
  out({ saved: true, cv: created }, `✔ Created CV ${created.id}`);
}

async function cvIntro(instruction) {
  const client = await getClient();
  const target = await resolveCv(client, opts.cv);
  if (!json) console.log('Generating intro…');
  const res = await generateIntro(client, target.id, { instruction: instruction.join(' ') || undefined });
  out({ cv: summarizeCvListItem(target), ...res }, res.suggestion
    ? `${res.suggestion}\n\n(Not saved. To use it: developers-bay cv set description "…")`
    : res.status === 'failed' ? '✖ BOX could not generate an intro.' : 'Still generating – check again later with "developers-bay cv".');
}

// ---------------------------------------------------------------- writes

async function write(changes, { onlyEmpty = false } = {}) {
  const client = await getClient();
  const plans = changes.length ? await planChanges(client, changes, { onlyEmpty, reportId: opts.report }) : [];
  const described = describePlans(plans);

  if (!plans.length) return out({ saved: false, reports: [] }, '✔ Nothing to change – already reported.');

  if (opts['dry-run']) return out({ saved: false, dryRun: true, reports: described }, formatPlans(described) + '\n(dry run – nothing saved)');

  if (!opts.yes) {
    if (json || !process.stdin.isTTY) {
      throw new DevbayError('CONFIRMATION_REQUIRED', 'Not interactive – pass --yes to save or --dry-run to preview.', { reports: described });
    }
    console.log(formatPlans(described));
    const answer = await prompt('Save? [y/N] ');
    if (!/^(y|yes|j|ja)$/i.test(answer.trim())) {
      console.log('Aborted.');
      process.exitCode = 2;
      return;
    }
  } else if (!json) {
    console.log(formatPlans(described));
  }

  const saved = await savePlans(client, plans);
  const summaries = saved.map((r) => summarizeReport(r, { holidays }));
  out(
    { saved: true, notice: DISCLAIMER, reports: described, totals: summaries.map((s) => ({ reportId: s.id, month: s.month, totalHours: s.totalHours })) },
    summaries.map((s) => `✔ Saved report ${s.id} – total ${s.totalHours}`).join('\n') + `\n\n⚠ ${DISCLAIMER}`,
  );
}

/** Preview → confirm step for CV writes. Returns true when it's OK to save. */
async function confirm(preview, text, question = 'Save?') {
  if (opts['dry-run']) {
    out({ saved: false, dryRun: true, ...preview }, `${text}\n(dry run – nothing saved)`);
    return false;
  }
  if (!opts.yes) {
    if (json || !process.stdin.isTTY) throw new DevbayError('CONFIRMATION_REQUIRED', 'Not interactive – pass --yes to save or --dry-run to preview.', preview);
    console.log(text);
    if (!/^(y|yes|j|ja)$/i.test((await prompt(`${question} [y/N] `)).trim())) {
      console.log('Aborted.');
      process.exitCode = 2;
      return false;
    }
  } else if (!json) {
    console.log(text);
  }
  return true;
}

async function getClient() {
  const { token, url } = await resolveSettings();
  return createClient({ token, url });
}

// ---------------------------------------------------------------- output

function out(data, text) {
  if (json) process.stdout.write(JSON.stringify(data, null, 2) + '\n');
  else if (text) console.log(text);
}

function fail(err, asJson) {
  if (asJson) process.stdout.write(JSON.stringify(errorToJSON(err), null, 2) + '\n');
  else {
    console.error(`✖ ${err.message}`);
    for (const r of err.details?.reports || []) {
      if (r.changes) continue;
      console.error(`  ${r.id}  ${r.date}  ${r.user}`);
    }
  }
  process.exit(1);
}

function formatSummary(s) {
  const lines = [`Time report ${s.id} · ${s.month} · ${s.user}${s.status ? ` · ${s.status}` : ''}`, ''];
  for (const d of s.days) {
    if (d.weekend && d.hours === '00:00') continue;
    const hours = d.hours === '00:00' ? '    –' : d.hours;
    const note = d.holiday ? `  [${d.holiday}]` : d.weekend ? '  [weekend]' : s.missingWorkdays.includes(d.date) ? '  ← missing' : '';
    lines.push(`  ${d.weekday} ${d.date}  ${hours}${d.comment ? `  ${d.comment}` : ''}${note}`);
  }
  for (const e of s.otherEntries) {
    lines.push(`  ${e.type.padEnd(14)}  ${e.hours}${e.usageFee ? ` @ ${e.usageFee}` : ''}${e.comment ? `  ${e.comment}` : ''}`);
  }
  lines.push('', `  Total: ${s.totalHours}`);
  if (s.status === 'open') lines.push('', `  Close the month in BOX when it's final: ${s.url}`);
  return lines.join('\n');
}

function formatCv(c) {
  const when = (x) => `${x.from?.slice(0, 7) ?? '?'} – ${x.ongoing ? 'now' : x.to?.slice(0, 7) ?? '?'}`;
  const lines = [`CV ${c.id} · ${[c.language, c.name, c.title].filter(Boolean).join(' · ')}${c.primary ? ' · primary' : ''}`];
  if (c.description) lines.push('', c.description);
  lines.push('');
  if (c.workingTerm) lines.push(`Years of experience: ${c.workingTerm}`);
  if (c.roles.length) lines.push(`Roles: ${c.roles.join(', ')}`);
  if (c.industries.length) lines.push(`Industries: ${c.industries.join(', ')}`);
  if (c.skills.length) lines.push(`Skills: ${c.skills.map((s) => `${s.name}${s.level ? ` (${s.level})` : ''}${s.wantWork ? ' ♥' : ''}${s.hidden ? ' [hidden]' : ''}`).join(', ')}`);
  if (c.languages.length) lines.push(`Languages: ${c.languages.map((l) => `${l.name ?? l.code}${l.level ? ` (${l.level})` : ''}`).join(', ')}`);
  if (c.contacts.length) lines.push(`Contacts: ${c.contacts.map((x) => `${x.name}: ${x.value}`).join(', ')}`);
  if (c.experiences.length) {
    lines.push('', 'Experience:');
    for (const e of c.experiences) lines.push(`  ${e.id.padEnd(7)} ${when(e)}  ${[e.position, e.customer].filter(Boolean).join(' @ ')}${e.hidden ? '  [hidden]' : ''}`);
  }
  if (c.qualifications.length) {
    lines.push('', 'Qualifications:');
    for (const q of c.qualifications) lines.push(`  ${q.id.padEnd(7)} ${when(q)}  ${q.title ?? ''}${q.hidden ? '  [hidden]' : ''}`);
  }
  if (c.sharedLinks.length) {
    lines.push('', 'Share links:');
    for (const l of c.sharedLinks) lines.push(`  ${l.id.padEnd(7)} ${l.url}  ${l.expiresAt ? `expires ${l.expiresAt}` : 'no expiry'}`);
  }
  if (c.reviews.length) lines.push('', `Reviews: ${c.reviews.length}`);
  if (c.aiIntro?.suggestion) lines.push('', `AI intro suggestion (not saved):\n${c.aiIntro.suggestion}`);
  return lines.join('\n');
}

function formatPlans(described) {
  const lines = [];
  for (const r of described) {
    lines.push(`Time report ${r.reportId} (${r.month}):`);
    for (const c of r.changes) {
      const note = c.holiday ? `  [${c.holiday}]` : c.weekend ? '  [weekend]' : '';
      lines.push(`  ${c.weekday} ${c.date}  ${c.from} → ${c.to}${c.comment ? `  "${c.comment}"` : ''}${note}`);
    }
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------- io

function prompt(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (a) => { rl.close(); resolve(a); });
  });
}

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.startsWith(question)) process.stdout.write(question); };
    rl.question(question, (a) => { rl.close(); process.stdout.write('\n'); resolve(a.trim()); });
  });
}

async function readStdin() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data;
}
