#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline';
import { createClient, ApiError } from '../src/api.js';
import { readConfig, writeConfig, clearConfig, resolveSettings, configPath } from '../src/config.js';
import {
  parseHours, parseDate, parseMonth, formatHours, apiHoursToMinutes, buildUpdate,
  weekDates, monthDates, addDays, toISODate, isWeekend, isWorkday, holidayName, fromISODate, WEEKDAYS,
} from '../src/lib.js';

const HELP = `devbay – report time to Developers Bay (BOX) from the terminal

Usage:
  devbay login                         Save your API token (create one in BOX: API → "API, create token")
  devbay logout                        Remove the saved token
  devbay reports                       List your time reports
  devbay status [YYYY-MM]              Show a month's reported hours (default: this month)
  devbay set <date> <hours> [comment]  Set hours for a day, e.g. "devbay set today 8"
  devbay week [hours]                  Fill empty workdays Mon–Fri this week (default 8h)
  devbay fill [YYYY-MM] [hours]        Fill empty workdays in a month up to today (default 8h)

Dates:  today | yesterday | YYYY-MM-DD | MM-DD | DD
Hours:  8 | 7.5 | 7,5 | 7:30 | 7h30

Options:
  -n, --dry-run        Show what would change, don't save
  -y, --yes            Don't ask for confirmation
  -r, --report <id>    Use a specific time report (if you have several per month)
      --overwrite      week/fill: also overwrite days that already have hours
      --last           week: use last week instead of this week
      --to-end         fill: fill the whole month, not just up to today
      --no-holidays    Treat Swedish public holidays as workdays
  -h, --help           Show this help

Environment:
  DEVBAY_TOKEN         API token (overrides the saved one)
  DEVBAY_API_URL       Override the GraphQL endpoint
`;

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'dry-run': { type: 'boolean', short: 'n' },
    yes: { type: 'boolean', short: 'y' },
    report: { type: 'string', short: 'r' },
    overwrite: { type: 'boolean' },
    last: { type: 'boolean' },
    'to-end': { type: 'boolean' },
    'no-holidays': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});

const [command, ...args] = positionals;
const holidayOpts = { holidays: !opts['no-holidays'] };

try {
  if (opts.help || !command || command === 'help') {
    process.stdout.write(HELP);
  } else if (command === 'login') {
    await login();
  } else if (command === 'logout') {
    await clearConfig();
    console.log('Token removed.');
  } else if (command === 'reports') {
    await reports();
  } else if (command === 'status') {
    await status(args[0]);
  } else if (command === 'set') {
    await set(args);
  } else if (command === 'week') {
    await week(args[0]);
  } else if (command === 'fill') {
    await fill(args);
  } else {
    throw new Error(`Unknown command "${command}". Run "devbay --help".`);
  }
} catch (err) {
  console.error(`✖ ${err.message}`);
  process.exitCode = 1;
}

// ---------------------------------------------------------------- commands

async function login() {
  const token = process.stdin.isTTY ? await promptHidden('API token: ') : (await readStdin()).trim();
  if (!token) throw new Error('No token given.');
  const { url } = await resolveSettings();
  const client = createClient({ token, url });
  await client.listReports({ max: 1 });
  const config = await readConfig();
  const path = await writeConfig({ ...config, token });
  console.log(`✔ Token verified and saved to ${path}`);
}

async function reports() {
  const client = await getClient();
  const list = await client.listReports();
  if (!list.length) return console.log('No time reports found.');
  for (const r of list) {
    console.log(`${String(r.id).padEnd(8)} ${String(r.date).slice(0, 7)}  ${String(r.totalHours ?? 0).padStart(6)} h  ${userName(r)}`);
  }
}

async function status(monthArg) {
  const client = await getClient();
  const ym = parseMonth(monthArg);
  const report = await client.getReport(await resolveReportId(client, ym));
  printReport(report);
}

async function set(args) {
  if (args.length < 2) throw new Error('Usage: devbay set <date> <hours> [comment]');
  const date = parseDate(args[0]);
  const minutes = parseHours(args[1]);
  const comment = args.length > 2 ? args.slice(2).join(' ') : undefined;
  await applyChanges([{ date, minutes, comment }]);
}

async function week(hoursArg) {
  const minutes = parseHours(hoursArg ?? 8);
  const base = opts.last ? addDays(new Date(), -7) : new Date();
  const dates = weekDates(base).filter((d) => isWorkday(d, holidayOpts));
  await applyChanges(dates.map((date) => ({ date, minutes })), { onlyEmpty: !opts.overwrite });
}

async function fill(args) {
  // Accept "fill", "fill 7.5", "fill 2026-09", "fill 2026-09 7.5"
  let monthArg, hoursArg;
  for (const a of args) {
    if (/^\d{4}-\d{1,2}$/.test(a)) monthArg = a;
    else hoursArg = a;
  }
  const ym = parseMonth(monthArg);
  const minutes = parseHours(hoursArg ?? 8);
  const today = toISODate(new Date());
  const dates = monthDates(ym).filter((d) => isWorkday(d, holidayOpts) && (opts['to-end'] || d <= today));
  if (!dates.length) return console.log('No workdays to fill.');
  await applyChanges(dates.map((date) => ({ date, minutes })), { onlyEmpty: !opts.overwrite });
}

// ---------------------------------------------------------------- core

async function applyChanges(changes, { onlyEmpty = false } = {}) {
  const client = await getClient();

  // A change set may span two months (e.g. a week) → one report per month.
  const byMonth = new Map();
  for (const c of changes) {
    const ym = c.date.slice(0, 7);
    if (!byMonth.has(ym)) byMonth.set(ym, []);
    byMonth.get(ym).push(c);
  }

  const plans = [];
  for (const [ym, monthChanges] of byMonth) {
    const report = await client.getReport(await resolveReportId(client, ym));
    let relevant = monthChanges;
    if (onlyEmpty) {
      const current = currentMinutesByDate(report);
      relevant = monthChanges.filter((c) => !current.get(c.date));
    }
    const { input, diff } = buildUpdate(report, relevant);
    if (diff.length) plans.push({ report, input, diff });
  }

  if (!plans.length) return console.log('✔ Nothing to change – already reported.');

  for (const { report, diff } of plans) {
    console.log(`Time report ${report.id} (${report.date.slice(0, 7)}):`);
    for (const d of diff) {
      const comment = d.comment !== d.fromComment ? `  "${d.comment ?? ''}"` : '';
      const note = holidayName(d.date) ? `  [${holidayName(d.date)}]` : isWeekend(d.date) ? '  [weekend]' : '';
      console.log(`  ${dayLabel(d.date)}  ${d.from} → ${d.to}${comment}${note}`);
    }
  }

  if (opts['dry-run']) return console.log('(dry run – nothing saved)');
  if (!opts.yes) {
    if (!process.stdin.isTTY) throw new Error('Not a terminal – pass --yes to save without confirmation.');
    const answer = await prompt('Save? [y/N] ');
    if (!/^(y|yes|j|ja)$/i.test(answer.trim())) return console.log('Aborted.');
  }

  for (const { report, input } of plans) {
    const updated = await client.updateReport(report.id, input);
    console.log(`✔ Saved report ${updated.id} – total ${formatTotal(updated)}`);
  }
}

async function resolveReportId(client, ym) {
  if (opts.report) return opts.report;
  const list = (await client.listReports()).filter((r) => String(r.date).startsWith(ym));
  if (!list.length) throw new Error(`No time report found for ${ym}. Reports are created by Developers Bay when an assignment is active.`);
  if (list.length > 1) {
    const lines = list.map((r) => `  ${r.id}  ${r.date}  ${userName(r)}`).join('\n');
    throw new Error(`Several time reports for ${ym} – pick one with --report <id>:\n${lines}`);
  }
  return list[0].id;
}

async function getClient() {
  const { token, url } = await resolveSettings();
  return createClient({ token, url });
}

// ---------------------------------------------------------------- output

function printReport(report) {
  console.log(`Time report ${report.id} · ${report.date.slice(0, 7)} · ${userName(report)}\n`);
  const entries = report.timeReportEntries || [];
  const common = entries.filter((e) => e.type === 'common' && e.date).sort((a, b) => a.date.localeCompare(b.date));
  const today = toISODate(new Date());

  for (const e of common) {
    const minutes = apiHoursToMinutes(e.hours);
    const weekend = isWeekend(e.date);
    const holiday = holidayName(e.date);
    if (weekend && !minutes) continue;
    const hours = minutes ? formatHours(minutes) : '    –';
    const note = holiday ? `  [${holiday}]` : weekend ? '  [weekend]' : !minutes && e.date <= today ? '  ← missing' : '';
    console.log(`  ${dayLabel(e.date)}  ${hours}${e.comment ? `  ${e.comment}` : ''}${note}`);
  }

  for (const e of entries.filter((e) => e.type !== 'common')) {
    const fee = e.usageFee ? ` @ ${e.usageFee}` : '';
    console.log(`  ${e.type.padEnd(14)}  ${formatHours(apiHoursToMinutes(e.hours))}${fee}${e.comment ? `  ${e.comment}` : ''}`);
  }
  console.log(`\n  Total: ${formatTotal(report)}`);
}

function currentMinutesByDate(report) {
  return new Map(
    (report.timeReportEntries || []).filter((e) => e.type === 'common' && e.date).map((e) => [e.date, apiHoursToMinutes(e.hours)]),
  );
}

function formatTotal(report) {
  const sum = (report.timeReportEntries || []).reduce((s, e) => s + apiHoursToMinutes(e.hours), 0);
  return formatHours(sum);
}

function dayLabel(iso) {
  return `${WEEKDAYS[fromISODate(iso).getDay()]} ${iso}`;
}

function userName(r) {
  return [r.usage?.firstName, r.usage?.lastName].filter(Boolean).join(' ');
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

process.on('unhandledRejection', (err) => {
  console.error(`✖ ${err instanceof ApiError ? err.message : err.stack}`);
  process.exit(1);
});
