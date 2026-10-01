// Minimal, dependency-free MCP server over stdio (newline-delimited JSON-RPC 2.0).
// Spec: https://modelcontextprotocol.io/specification
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { createClient } from './api.js';
import { startConnect, waitForConnection } from './connect.js';
import { resolveSettings } from './config.js';
import { parseHours, parseDate, parseMonth, toISODate } from './lib.js';
import {
  DevbayError, errorToJSON, resolveReportId, summarizeReport, summarizeReportListItem,
  weekChanges, monthChanges, planChanges, savePlans, describePlans, DISCLAIMER,
} from './core.js';
import {
  summarizeCv, summarizeCvListItem, resolveCv, catalog, CATALOGS, planCvUpdate, createCv, generateIntro, listWarnings,
} from './cv.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = `Tools for reporting worked hours to Developers Bay (BOX), a Swedish IT consulting broker.
There is one time report per month (and assignment); each day has hours in "HH:MM" plus an optional comment.
Workflow: call get_time_report first to see what is already reported. Write tools (set_hours, fill_week, fill_month)
only preview changes unless confirm=true – show the preview to the user and get their OK before calling again with confirm=true.
Weekends and Swedish public holidays are skipped by fill tools. Never report hours the user hasn't asked for.
The user is always personally responsible for their time report. These tools only save hours; they never submit the report.
After saving, remind the user to review the report and submit the final version manually in BOX, with a link to https://box.developersbay.se (see the notice field).
Each report has a status: "open" or "closed" (submitted, locked). You can read it, but these tools can't close a month on purpose –
a month closed by mistake has to be reopened by Developers Bay. If the user asks to close/submit a month, give them the report's url (BOX page)
so they can do it themselves. A closed report can't be changed (error REPORT_CLOSED, with the url in details).
CVs: list_cvs and get_cv read the user's CV(s) in BOX. update_cv and create_cv follow the same preview → confirm=true flow – never
confirm without the user's OK. BOX API tokens can't delete CVs or create share links; send the user to https://box.developersbay.se/cvs
for that. Only put things in a CV that
the user told you or that are already in it; never invent experience, skills or levels. Use search_cv_catalog to find the exact
skill/role/industry/language names BOX accepts. generate_cv_intro asks BOX's AI for an intro suggestion; it does not change the CV –
show the suggestion and only save it as the description with update_cv if the user wants it.
Setup: if a tool returns NO_TOKEN or AUTH (or the user wants to get started), call connect. It opens a small page on the user's
computer where they create and paste their BOX token – the token never goes through the chat, so never ask for it in chat.
Guide them briefly, then call connection_status with wait_seconds (e.g. 90) right away – it returns as soon as the token is saved,
so the user doesn't have to come back and say they're done. If it returns timedOut, ask whether they need help, then wait again.`;

const MAX_WAIT_SECONDS = 110; // stay below common MCP client request timeouts
const confirmProp = {
  type: 'boolean',
  description: 'false/omitted = preview only (nothing saved). true = save. Only set true after the user approved the preview.',
  default: false,
};
const reportIdProp = { type: 'string', description: 'Time report id. Only needed if a month has several reports (error MULTIPLE_REPORTS).' };
const hoursDesc = 'Hours, e.g. 8, 7.5 or "7:30". Max 23:59 per day.';
const cvIdProp = { type: 'string', description: 'CV id from list_cvs. Omit for the primary CV.' };
const levelProp = { type: 'integer', minimum: 1, maximum: 5, description: '1 (basic) – 5 (expert).' };
const hiddenProp = { type: 'boolean', description: 'Keep it in BOX but hide it from the CV.' };
const namesProp = { type: 'array', items: { type: 'string' }, description: 'Names (or ids) to remove.' };
const addRemoveProp = {
  type: 'object',
  properties: { add: { type: 'array', items: { type: 'string' }, description: 'Names or ids from search_cv_catalog.' }, remove: namesProp },
  additionalProperties: false,
};
const itemsProp = (fields) => {
  const item = {
    from: { type: 'string', description: 'Start, YYYY-MM or YYYY-MM-DD.' },
    to: { type: ['string', 'null'], description: 'End, YYYY-MM or YYYY-MM-DD. null = ongoing.' },
    ongoing: { type: 'boolean' },
    description: { type: 'string' },
    hidden: hiddenProp,
    ...fields,
  };
  return {
    type: 'object',
    properties: {
      add: { type: 'array', items: { type: 'object', properties: item, required: ['from'], additionalProperties: false } },
      update: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, ...item }, required: ['id'], additionalProperties: false }, description: 'Only the given fields change.' },
      remove: { type: 'array', items: { type: 'string' }, description: 'Ids to remove.' },
    },
    additionalProperties: false,
  };
};

export const TOOLS = [
  {
    name: 'connect',
    title: 'Connect Developers Bay account',
    description: 'Start the guided setup: opens a page on the user\'s computer (in their browser) where they create a BOX API token and paste it. The token is saved locally and never passes through the chat. Returns the page URL – share it with the user in case the browser did not open.',
    inputSchema: {
      type: 'object',
      properties: { open_browser: { type: 'boolean', description: 'Open the page automatically. Default true.', default: true } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'connection_status',
    title: 'Check connection',
    description: 'Check whether a working BOX token is set up. Returns connected true/false and the user\'s name. Never returns the token. With wait_seconds, waits until the user has saved a token on the connect page (returns immediately when it happens) – call it right after connect.',
    inputSchema: {
      type: 'object',
      properties: {
        wait_seconds: { type: 'integer', minimum: 0, maximum: MAX_WAIT_SECONDS, default: 0, description: `If not connected yet, wait up to this many seconds for a token to be saved. 0 = check once. Max ${MAX_WAIT_SECONDS}. On timeout the result has timedOut: true.` },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'list_time_reports',
    title: 'List time reports',
    description: 'List the user\'s Developers Bay time reports (one per month and assignment), newest first, with status "open" or "closed" and the url of each report in BOX.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'get_time_report',
    title: 'Get time report',
    description: 'Get a month\'s time report: status ("open" or "closed"), url in BOX, hours and comment for every day, weekend/holiday flags, total, and workdays up to today that have no hours (missingWorkdays). To close (submit) a month, give the user the url – these tools can\'t close it.',
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'Month as YYYY-MM. Defaults to the current month.', pattern: '^\\d{4}-\\d{1,2}$' },
        report_id: reportIdProp,
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'set_hours',
    title: 'Set hours',
    description: 'Set hours (and optionally a comment) for one or more specific days. Overwrites existing hours for those days. Returns a preview unless confirm=true.',
    inputSchema: {
      type: 'object',
      properties: {
        entries: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              date: { type: 'string', description: 'YYYY-MM-DD (also accepts "today" / "yesterday").' },
              hours: { type: ['number', 'string'], description: hoursDesc },
              comment: { type: 'string', description: 'Optional comment for the day. Omit to keep the existing comment.' },
            },
            required: ['date', 'hours'],
            additionalProperties: false,
          },
        },
        report_id: reportIdProp,
        confirm: confirmProp,
      },
      required: ['entries'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'fill_week',
    title: 'Fill week',
    description: 'Fill Mon–Fri workdays of this or last week with the same hours. By default only days with no hours are changed. Returns a preview unless confirm=true.',
    inputSchema: {
      type: 'object',
      properties: {
        hours: { type: ['number', 'string'], description: `${hoursDesc} Default 8.`, default: 8 },
        week: { type: 'string', enum: ['this', 'last'], default: 'this' },
        overwrite: { type: 'boolean', description: 'Also change days that already have hours.', default: false },
        include_holidays: { type: 'boolean', description: 'Treat Swedish public holidays as workdays.', default: false },
        confirm: confirmProp,
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'fill_month',
    title: 'Fill month',
    description: 'Fill workdays in a month with the same hours, up to today (or the whole month with to_end). By default only days with no hours are changed. Returns a preview unless confirm=true.',
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'YYYY-MM. Defaults to the current month.', pattern: '^\\d{4}-\\d{1,2}$' },
        hours: { type: ['number', 'string'], description: `${hoursDesc} Default 8.`, default: 8 },
        to_end: { type: 'boolean', description: 'Fill the whole month, not just up to today.', default: false },
        overwrite: { type: 'boolean', description: 'Also change days that already have hours.', default: false },
        include_holidays: { type: 'boolean', description: 'Treat Swedish public holidays as workdays.', default: false },
        report_id: reportIdProp,
        confirm: confirmProp,
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'list_cvs',
    title: 'List CVs',
    description: 'List the user\'s CVs in Developers Bay (a user can have several, e.g. one per language). The primary one is flagged.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'get_cv',
    title: 'Get CV',
    description: 'Get a CV: title, description, working term (years of experience), roles, industries, skills (level 1–5, wantWork), languages (level 1–5), contacts, experiences and qualifications (newest first, with ids for update_cv), shared links, reviews and the latest AI intro suggestion. Items hidden from the CV are flagged hidden: true. Defaults to the primary CV.',
    inputSchema: {
      type: 'object',
      properties: { cv_id: cvIdProp },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'search_cv_catalog',
    title: 'Search CV catalog',
    description: 'Look up the names BOX accepts for CV items: skills (needs search), roles, industries, languages or working_terms. Use it before update_cv when unsure of the exact name.',
    inputSchema: {
      type: 'object',
      properties: {
        catalog: { type: 'string', enum: CATALOGS },
        search: { type: 'string', description: 'Text to search for. Required for skills.' },
        language: { type: 'string', enum: ['sv', 'en'], description: 'roles/industries: only names in this language.' },
      },
      required: ['catalog'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'update_cv',
    title: 'Update CV',
    description: 'Change a CV. Only the fields in changes are touched; everything else stays as it is. Items are matched by name (skills, languages, roles, industries, contacts) or id (experiences, qualifications – ids from get_cv). Returns a preview unless confirm=true.',
    inputSchema: {
      type: 'object',
      properties: {
        cv_id: cvIdProp,
        changes: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Name shown on the CV.' },
            title: { type: 'string' },
            description: { type: 'string', description: 'The intro/summary text.' },
            primary: { type: 'boolean', enum: [true], description: 'Make this the primary CV.' },
            use_profile_image: { type: 'boolean' },
            language: { type: 'string', description: 'CV language code, e.g. "sv" or "en".' },
            working_term: { type: ['string', 'null'], description: 'Years of experience bracket, e.g. "9-15" (search_cv_catalog working_terms), or null to clear.' },
            skills: {
              type: 'object',
              properties: {
                set: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, id: { type: 'string' }, level: levelProp, want_work: { type: 'boolean', description: 'Wants to work with this.' }, hidden: hiddenProp }, additionalProperties: false }, description: 'Add skills or change level/want_work/hidden of existing ones.' },
                remove: namesProp,
              },
              additionalProperties: false,
            },
            languages: {
              type: 'object',
              properties: {
                set: { type: 'array', items: { type: 'object', properties: { code: { type: 'string' }, name: { type: 'string' }, level: levelProp }, additionalProperties: false } },
                remove: namesProp,
              },
              additionalProperties: false,
            },
            roles: addRemoveProp,
            industries: addRemoveProp,
            contacts: {
              type: 'object',
              properties: {
                set: { type: 'array', items: { type: 'object', properties: { name: { type: 'string', description: 'e.g. linkedin, website, github' }, value: { type: 'string' } }, required: ['name', 'value'], additionalProperties: false } },
                remove: namesProp,
              },
              additionalProperties: false,
            },
            experiences: itemsProp({ customer: { type: 'string' }, position: { type: 'string' }, technologies: { type: 'string' } }),
            qualifications: itemsProp({ title: { type: 'string' } }),
          },
          additionalProperties: false,
        },
        confirm: confirmProp,
      },
      required: ['changes'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'create_cv',
    title: 'Create CV',
    description: 'Create a new CV, empty or as a copy of an existing one (e.g. to make an English version). Returns a preview unless confirm=true.',
    inputSchema: {
      type: 'object',
      properties: {
        language: { type: 'string', description: 'Language code of the new CV, e.g. "sv" or "en".' },
        copy_from_cv_id: { type: 'string', description: 'Copy the content of this CV (id from list_cvs).' },
        confirm: confirmProp,
      },
      required: ['language'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'generate_cv_intro',
    title: 'Generate CV intro',
    description: 'Ask BOX\'s AI to write an intro suggestion from the CV content. Does not change the CV. Waits up to wait_seconds for the result.',
    inputSchema: {
      type: 'object',
      properties: {
        cv_id: cvIdProp,
        instruction: { type: 'string', description: 'Optional wishes, e.g. "short, focus on backend".' },
        language: { type: 'string', description: 'Language to write in, e.g. "Swedish". Defaults to the CV language.' },
        wait_seconds: { type: 'integer', minimum: 0, maximum: MAX_WAIT_SECONDS, default: 60 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
];

async function getClient() {
  const { token, url } = await resolveSettings();
  return createClient({ token, url });
}

const PREVIEW_MESSAGE = 'Preview only – nothing saved. Show this to the user and call again with confirm=true to save.';
async function write(client, changes, { onlyEmpty = false, reportId, confirm = false }) {
  const plans = changes.length ? await planChanges(client, changes, { onlyEmpty, reportId }) : [];
  const described = describePlans(plans);
  if (!plans.length) return { saved: false, message: 'Nothing to change – already reported.', reports: [] };
  if (!confirm) {
    return { saved: false, preview: true, message: 'Preview only – nothing saved. Show this to the user and call again with confirm=true to save.', reports: described };
  }
  const saved = await savePlans(client, plans);
  return {
    saved: true,
    notice: DISCLAIMER,
    reports: described,
    totals: saved.map((r) => summarizeReport(r)).map((s) => ({ reportId: s.id, month: s.month, totalHours: s.totalHours, url: s.url })),
  };
}

export async function callTool(name, args = {}, { client } = {}) {
  if (name === 'connect') {
    const { url, reused } = await startConnect({ openBrowser: args.open_browser !== false });
    return {
      url,
      opened: args.open_browser !== false,
      reused,
      steps: [
        'A page opened in the browser (if not, open the url).',
        'In BOX: My Profile → scroll to "Access tokens" at the bottom → Create token → copy it (it is only shown once; it is valid for a year).',
        'Paste it on the page and click Save, then come back here.',
      ],
      message: 'Guide the user through the steps, then immediately call connection_status with wait_seconds: 90 – it returns as soon as the token is saved. On timedOut, ask if they need help and wait again. Do not ask for the token in chat.',
    };
  }
  if (name === 'connection_status') {
    const secs = Math.max(0, Math.min(MAX_WAIT_SECONDS, Math.floor(Number(args.wait_seconds) || 0)));
    return waitForConnection({ timeoutMs: secs * 1000 });
  }

  client ??= await getClient();
  const today = toISODate(new Date());
  switch (name) {
    case 'list_time_reports':
      return { today, reports: (await client.listReports()).map(summarizeReportListItem) };

    case 'get_time_report': {
      const ym = parseMonth(args.month);
      const report = await client.getReport(await resolveReportId(client, ym, args.report_id));
      return { today, ...summarizeReport(report) };
    }

    case 'set_hours': {
      if (!Array.isArray(args.entries) || !args.entries.length) throw new DevbayError('INVALID_INPUT', 'entries must be a non-empty array');
      const changes = args.entries.map((e) => ({
        date: parseDate(e.date),
        minutes: parseHours(e.hours),
        ...(e.comment !== undefined ? { comment: e.comment } : {}),
      }));
      return write(client, changes, { reportId: args.report_id, confirm: args.confirm === true });
    }

    case 'fill_week': {
      const changes = weekChanges(parseHours(args.hours ?? 8), { last: args.week === 'last', holidays: !args.include_holidays });
      return write(client, changes, { onlyEmpty: !args.overwrite, confirm: args.confirm === true });
    }

    case 'fill_month': {
      const changes = monthChanges(parseMonth(args.month), parseHours(args.hours ?? 8), { toEnd: !!args.to_end, holidays: !args.include_holidays });
      return write(client, changes, { onlyEmpty: !args.overwrite, reportId: args.report_id, confirm: args.confirm === true });
    }

    case 'list_cvs':
      return { cvs: (await client.listCvs()).map(summarizeCvListItem) };

    case 'get_cv':
      return summarizeCv(await resolveCv(client, args.cv_id));

    case 'search_cv_catalog':
      return { catalog: args.catalog, results: await catalog(client, args.catalog, { search: args.search, language: args.language }) };

    case 'update_cv': {
      const cv = await resolveCv(client, args.cv_id);
      const { input, diff } = await planCvUpdate(client, cv, args.changes || {});
      const target = summarizeCvListItem(cv);
      if (!diff.length) return { saved: false, message: 'Nothing to change – the CV already looks like that.', cv: target, changes: [] };
      if (args.confirm !== true) return { saved: false, preview: true, message: PREVIEW_MESSAGE, cv: target, changes: diff };
      const updated = await client.updateCv(cv.id, input);
      return { saved: true, cv: summarizeCvListItem(updated), changes: diff, ...listWarnings(input, updated) };
    }

    case 'create_cv': {
      const source = args.copy_from_cv_id ? summarizeCvListItem(await client.getCv(args.copy_from_cv_id)) : null;
      const plan = { language: args.language, copyOf: source };
      if (args.confirm !== true) return { saved: false, preview: true, message: PREVIEW_MESSAGE, create: plan };
      const created = await createCv(client, { language: args.language, copyFrom: source?.id });
      return { saved: true, cv: summarizeCvListItem(created) };
    }

    case 'generate_cv_intro': {
      const cv = await resolveCv(client, args.cv_id);
      const waitSeconds = Math.max(0, Math.min(MAX_WAIT_SECONDS, Number(args.wait_seconds ?? 60)));
      const { status, suggestion } = await generateIntro(client, cv.id, { instruction: args.instruction, language: args.language, waitMs: waitSeconds * 1000 });
      return {
        cv: summarizeCvListItem(cv),
        status,
        suggestion,
        message: status === 'done'
          ? 'Show the suggestion. It is not saved – use update_cv with changes.description if the user wants it.'
          : status === 'failed' ? 'BOX could not generate an intro.' : 'Still generating – call get_cv later and look at aiIntro.',
      };
    }

    default:
      throw new DevbayError('UNKNOWN_TOOL', `Unknown tool: ${name}`);
  }
}

/** Handle one JSON-RPC message. Returns a response object, or null for notifications. */
export async function handleMessage(msg, ctx = {}) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  const reply = (result) => (isRequest ? { jsonrpc: '2.0', id, result } : null);
  const error = (code, message) => (isRequest ? { jsonrpc: '2.0', id, error: { code, message } } : null);

  switch (method) {
    case 'initialize': {
      const requested = params?.protocolVersion;
      return reply({
        protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'developers-bay', title: 'Developers Bay (unofficial)', version: pkg.version },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const name = params?.name;
      if (!TOOLS.some((t) => t.name === name)) return error(-32602, `Unknown tool: ${name}`);
      try {
        const result = await callTool(name, params?.arguments || {}, ctx);
        return reply({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: false });
      } catch (err) {
        const body = errorToJSON(err);
        if (err.code === 'NO_TOKEN' || err.code === 'AUTH') body.error.next_step = 'Call the connect tool to guide the user through setting up their token.';
        return reply({ content: [{ type: 'text', text: JSON.stringify(body, null, 2) }], isError: true });
      }
    }
    default:
      if (method?.startsWith('notifications/')) return null;
      return error(-32601, `Method not found: ${method}`);
  }
}

export async function runMcpServer({ input = process.stdin, output = process.stdout } = {}) {
  const rl = createInterface({ input, crlfDelay: Infinity });
  const pending = new Set();
  const send = (obj) => output.write(JSON.stringify(obj) + '\n');

  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    const p = (async () => {
      const messages = Array.isArray(msg) ? msg : [msg];
      for (const m of messages) {
        try {
          const res = await handleMessage(m);
          if (res) send(res);
        } catch (err) {
          if (m.id != null) send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: err.message } });
        }
      }
    })();
    pending.add(p);
    p.finally(() => pending.delete(p));
  });

  await new Promise((resolve) => rl.on('close', resolve));
  await Promise.all(pending);
}
