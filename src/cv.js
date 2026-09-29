// CVs: summaries, catalog lookups and planning edits for updateCv.
import { DevbayError } from './core.js';

// ---------------------------------------------------------------- read

export function summarizeCvListItem(cv) {
  return { id: String(cv.id), name: cv.name ?? null, title: cv.title ?? null, primary: !!cv.primary, language: cv.language?.code ?? null };
}

const period = (x) => ({ from: x.startedAt ?? null, to: x.ongoing ? null : x.endedAt ?? null, ongoing: !!x.ongoing });
const byStart = (a, b) => String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? ''));
const hidden = (x) => (x.cvVisible === false ? { hidden: true } : {});

export const AI_INTRO_STATUS = { 0: 'processing', 1: 'done', 2: 'failed' };

/** Structured view of a CV. Items hidden from the CV (cvVisible false) are flagged, not dropped. */
export function summarizeCv(cv) {
  return {
    ...summarizeCvListItem(cv),
    description: cv.description ?? null,
    workingTerm: cv.workingTerm?.name ?? null,
    searchScore: cv.searchScore?.value ?? null,
    useProfileImage: !!cv.useProfileImage,
    roles: (cv.workingRoles || []).map((r) => r.name),
    industries: (cv.industries || []).map((i) => i.name),
    skills: (cv.skills || []).map((s) => ({
      name: s.label || s.name, level: s.pivot?.level ?? null, wantWork: !!s.pivot?.wantWork, ...hidden(s.pivot || {}),
    })),
    languages: (cv.languages || []).map((l) => ({ code: l.code, name: l.name, level: l.pivot?.level ?? null })),
    contacts: (cv.contacts || []).map((c) => ({ name: c.name, value: c.value })),
    experiences: [...(cv.experiences || [])].sort(byStart).map((e) => ({
      id: String(e.id), ...period(e), customer: e.customer ?? null, position: e.position ?? null, technologies: e.technologies ?? null, description: e.description ?? null, ...hidden(e),
    })),
    qualifications: [...(cv.qualifications || [])].sort(byStart).map((q) => ({
      id: String(q.id), ...period(q), title: q.title ?? null, description: q.description ?? null, files: (q.files || []).map((f) => f.title), ...hidden(q),
    })),
    sharedLinks: (cv.sharedPages || []).map((p) => ({ id: String(p.id), url: p.url, expiresAt: p.expiredAt ?? null, createdAt: p.createdAt ?? null })),
    reviews: (cv.reviews || []).map((r) => ({ rate: r.rate ?? null, comment: r.comment ?? null, by: r.creatorName ?? null, published: !!r.publish, createdAt: r.createdAt ?? null })),
    aiIntro: cv.aiIntroStatus == null ? null : { status: AI_INTRO_STATUS[cv.aiIntroStatus] ?? String(cv.aiIntroStatus), suggestion: cv.aiIntroSuggestion ?? null },
  };
}

/** A CV by id, or the user's primary CV (the first one if none is marked primary). */
export async function resolveCv(client, cvId) {
  if (cvId) return client.getCv(cvId);
  const cvs = await client.listCvs();
  if (!cvs.length) throw new DevbayError('NO_CV', 'You have no CV in BOX yet.');
  return cvs.find((c) => c.primary) || cvs[0];
}

// ---------------------------------------------------------------- catalogs

export const CATALOGS = ['skills', 'roles', 'industries', 'languages', 'working_terms'];

/** Options to pick CV items from. Skills need a search term, the rest are short lists. */
export async function catalog(client, kind, { search, language } = {}) {
  const matches = (...names) => !search || names.some((n) => n && n.toLowerCase().includes(search.toLowerCase()));
  switch (kind) {
    case 'skills':
      if (!search) throw new DevbayError('INVALID_INPUT', 'Searching skills needs a search term.');
      return (await client.findSkills(search)).map((s) => ({ id: String(s.id), name: s.label || s.name }));
    case 'roles':
      return (await client.workingRoles(language)).filter((r) => matches(r.name)).map((r) => ({ id: String(r.id), name: r.name }));
    case 'industries':
      return (await client.industries(language)).filter((i) => matches(i.name)).map((i) => ({ id: String(i.id), name: i.name }));
    case 'languages':
      return (await client.languages()).filter((l) => matches(l.code, l.name, l.nameSv)).map((l) => ({ code: l.code, name: l.name, nameSv: l.nameSv }));
    case 'working_terms':
      return (await client.workingTerms()).map((p) => ({ id: String(p.id), name: p.name }));
    default:
      throw new DevbayError('INVALID_INPUT', `Unknown catalog "${kind}". Use one of: ${CATALOGS.join(', ')}.`);
  }
}

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const refOf = (x) => (typeof x === 'object' && x !== null ? x.id ?? x.code ?? x.name : x);

/** Pick one catalog entry by id or exact name, or fail with suggestions. */
function pick(options, ref, what) {
  const hit = options.find((o) => String(o.id ?? o.code) === String(ref)) || options.find((o) => [o.name, o.label, o.nameSv, o.code].some((n) => same(n, ref)));
  if (hit) return hit;
  const close = options.filter((o) => [o.name, o.label, o.nameSv].some((n) => n && n.toLowerCase().includes(String(ref).toLowerCase()))).slice(0, 10);
  throw new DevbayError('INVALID_CHANGE', `Unknown ${what} "${ref}".${close.length ? ' Did you mean one of the suggestions?' : ''}`, {
    suggestions: close.map((o) => o.name ?? o.label),
  });
}

// ---------------------------------------------------------------- edits

/** "2024-03" or "2024-03-15" → "2024-03-15" (month-only dates become the 1st). */
export function parseCvDate(input) {
  if (input === null || input === undefined || input === '') return null;
  const m = String(input).trim().match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/);
  if (!m) throw new DevbayError('INVALID_CHANGE', `Invalid date "${input}". Use YYYY-MM or YYYY-MM-DD.`);
  const [, y, mo, d = '1'] = m;
  if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31) throw new DevbayError('INVALID_CHANGE', `Invalid date "${input}".`);
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

function level(v, what) {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new DevbayError('INVALID_CHANGE', `${what} level must be 1–5, got "${v}".`);
  return n;
}

// Inputs for UpdateCvInput. Only the fields BOX accepts, so fetched data is sent back unchanged.
const skillIn = (s) => ({ id: String(s.id), name: s.name, pivot: { level: s.pivot?.level ?? null, cvVisible: s.pivot?.cvVisible ?? true, wantWork: s.pivot?.wantWork ?? false } });
const languageIn = (l) => ({ code: l.code, pivot: { level: l.pivot?.level ?? null } });
const pickIn = (x) => ({ id: String(x.id), name: x.name });
const contactIn = (c) => ({ ...(c.id ? { id: String(c.id) } : {}), name: c.name, value: c.value });
const PERIOD_KEYS = ['startedAt', 'startedAtFormat', 'endedAt', 'endedAtFormat', 'ongoing', 'description', 'cvVisible'];
const EXPERIENCE_KEYS = [...PERIOD_KEYS, 'customer', 'position', 'technologies'];
const QUALIFICATION_KEYS = [...PERIOD_KEYS, 'title'];
const itemIn = (keys) => (x) => ({ ...(x.id ? { id: String(x.id) } : {}), ...Object.fromEntries(keys.filter((k) => x[k] !== undefined).map((k) => [k, x[k]])) });

const skillLabel = (s) => s.label || s.name;
const periodLabel = (x) => `${String(x.startedAt ?? '?').slice(0, 7)} – ${x.ongoing ? 'now' : String(x.endedAt ?? '?').slice(0, 7)}`;
const experienceLabel = (e) => `${periodLabel(e)} ${[e.position, e.customer].filter(Boolean).join(' @ ')}`.trim();
const qualificationLabel = (q) => `${periodLabel(q)} ${q.title ?? ''}`.trim();

/** Map friendly experience/qualification fields (from, to, hidden) onto BOX fields. */
function periodFields(x, textKeys) {
  const out = {};
  if (x.from !== undefined) out.startedAt = parseCvDate(x.from);
  if (x.to !== undefined) out.endedAt = parseCvDate(x.to);
  if (x.ongoing !== undefined) out.ongoing = !!x.ongoing;
  if (x.to === null && x.ongoing === undefined) out.ongoing = true;
  if (x.to && x.ongoing === undefined) out.ongoing = false;
  if (x.hidden !== undefined) out.cvVisible = !x.hidden;
  for (const k of [...textKeys, 'description']) if (x[k] !== undefined) out[k] = x[k];
  return out;
}

const CHANGE_KEYS = ['name', 'title', 'description', 'primary', 'use_profile_image', 'language', 'working_term', 'skills', 'languages', 'roles', 'industries', 'contacts', 'experiences', 'qualifications'];

/**
 * Turn friendly changes into an UpdateCvInput plus a readable diff.
 * Only touched fields go into the input; a touched list is sent complete (BOX replaces lists).
 */
export async function planCvUpdate(client, cv, changes = {}) {
  const unknown = Object.keys(changes).filter((k) => !CHANGE_KEYS.includes(k));
  if (unknown.length) throw new DevbayError('INVALID_CHANGE', `Unknown CV field(s): ${unknown.join(', ')}. Allowed: ${CHANGE_KEYS.join(', ')}.`);

  const input = {};
  const diff = [];
  const note = (field, change, label, extra = {}) => diff.push({ field, change, label, ...extra });

  for (const [key, field] of [['name', 'name'], ['title', 'title'], ['description', 'description']]) {
    if (changes[key] === undefined || changes[key] === cv[field]) continue;
    input[field] = changes[key];
    note(field, 'set', field, { from: cv[field] ?? null, to: changes[key] });
  }
  if (changes.primary !== undefined) {
    if (changes.primary !== true) throw new DevbayError('INVALID_CHANGE', 'primary can only be set to true. Make another CV primary instead.');
    if (!cv.primary) { input.primary = true; note('primary', 'set', 'primary CV', { from: false, to: true }); }
  }
  if (changes.use_profile_image !== undefined && !!changes.use_profile_image !== !!cv.useProfileImage) {
    input.useProfileImage = !!changes.use_profile_image;
    note('useProfileImage', 'set', 'use profile image', { from: !!cv.useProfileImage, to: input.useProfileImage });
  }
  if (changes.language !== undefined) {
    const lang = pick(await client.languages(), changes.language, 'language');
    if (lang.code !== cv.language?.code) {
      input.language = { code: lang.code };
      note('language', 'set', 'CV language', { from: cv.language?.code ?? null, to: lang.code });
    }
  }
  if (changes.working_term !== undefined) {
    const term = changes.working_term === null ? null : pick(await client.workingTerms(), changes.working_term, 'years-of-experience option');
    if (String(term?.id ?? '') !== String(cv.workingTerm?.id ?? '')) {
      input.workingTerm = term ? { id: String(term.id), name: term.name, category: term.category } : null;
      note('workingTerm', 'set', 'years of experience', { from: cv.workingTerm?.name ?? null, to: term?.name ?? null });
    }
  }

  if (changes.skills) await planSkills(client, cv, changes.skills, input, note);
  if (changes.languages) await planLanguages(client, cv, changes.languages, input, note);
  if (changes.roles) await planPicks(cv.workingRoles || [], changes.roles, await client.workingRoles(), 'role', 'workingRoles', input, note);
  if (changes.industries) await planPicks(cv.industries || [], changes.industries, await client.industries(), 'industry', 'industries', input, note);
  if (changes.contacts) planContacts(cv, changes.contacts, input, note);
  if (changes.experiences) planItems(cv.experiences || [], changes.experiences, { field: 'experiences', what: 'experience', textKeys: ['customer', 'position', 'technologies'], keys: EXPERIENCE_KEYS, label: experienceLabel }, input, note);
  if (changes.qualifications) planItems(cv.qualifications || [], changes.qualifications, { field: 'qualifications', what: 'qualification', textKeys: ['title'], keys: QUALIFICATION_KEYS, label: qualificationLabel }, input, note);

  return { input, diff };
}

async function planSkills(client, cv, { set = [], remove = [] }, input, note) {
  const list = (cv.skills || []).map((s) => ({ ...s, pivot: { ...s.pivot } }));
  const find = (ref) => list.findIndex((s) => String(s.id) === String(refOf(ref)) || same(skillLabel(s), refOf(ref)) || same(s.name, refOf(ref)));
  let changed = false;
  for (const r of remove) {
    const i = find(r);
    if (i < 0) throw new DevbayError('INVALID_CHANGE', `The CV has no skill "${refOf(r)}".`);
    note('skills', 'remove', skillLabel(list[i]));
    list.splice(i, 1);
    changed = true;
  }
  for (const s of set) {
    const ref = s.id ?? s.name;
    if (!ref) throw new DevbayError('INVALID_CHANGE', 'Each skill needs a name or id.');
    const lvl = level(s.level, `Skill "${ref}"`);
    const i = find(ref);
    if (i >= 0) {
      const cur = list[i];
      const next = {
        level: lvl !== undefined ? lvl : cur.pivot.level ?? null,
        wantWork: s.want_work !== undefined ? !!s.want_work : !!cur.pivot.wantWork,
        cvVisible: s.hidden !== undefined ? !s.hidden : cur.pivot.cvVisible !== false,
      };
      const from = { level: cur.pivot.level ?? null, wantWork: !!cur.pivot.wantWork, cvVisible: cur.pivot.cvVisible !== false };
      if (JSON.stringify(from) === JSON.stringify(next)) continue;
      cur.pivot = { ...cur.pivot, ...next };
      note('skills', 'update', skillLabel(cur), { from, to: next });
      changed = true;
    } else {
      const found = s.id ? { id: s.id, name: s.name ?? String(s.id) } : pick(await client.findSkills(s.name, 50), s.name, 'skill');
      const pivot = { level: lvl ?? null, wantWork: !!s.want_work, cvVisible: !s.hidden };
      list.push({ id: found.id, name: found.name, label: found.label, pivot });
      note('skills', 'add', skillLabel(found), { to: pivot });
      changed = true;
    }
  }
  if (changed) input.skills = list.map(skillIn);
}

async function planLanguages(client, cv, { set = [], remove = [] }, input, note) {
  const list = (cv.languages || []).map((l) => ({ ...l, pivot: { ...l.pivot } }));
  let catalogLangs;
  const resolve = async (ref) => {
    const inCv = list.find((l) => [l.code, l.name, l.nameSv].some((n) => same(n, ref)));
    if (inCv) return inCv;
    catalogLangs ??= await client.languages();
    return pick(catalogLangs, ref, 'language');
  };
  let changed = false;
  for (const r of remove) {
    const lang = await resolve(refOf(r));
    const i = list.findIndex((l) => l.code === lang.code);
    if (i < 0) throw new DevbayError('INVALID_CHANGE', `The CV has no language "${refOf(r)}".`);
    note('languages', 'remove', list[i].name ?? list[i].code);
    list.splice(i, 1);
    changed = true;
  }
  for (const l of set) {
    const ref = l.code ?? l.name;
    if (!ref) throw new DevbayError('INVALID_CHANGE', 'Each language needs a code or name.');
    const lang = await resolve(ref);
    const lvl = level(l.level, `Language "${ref}"`) ?? null;
    const cur = list.find((x) => x.code === lang.code);
    if (cur) {
      if ((cur.pivot.level ?? null) === lvl) continue;
      note('languages', 'update', cur.name ?? cur.code, { from: { level: cur.pivot.level ?? null }, to: { level: lvl } });
      cur.pivot.level = lvl;
    } else {
      list.push({ code: lang.code, name: lang.name, pivot: { level: lvl } });
      note('languages', 'add', lang.name ?? lang.code, { to: { level: lvl } });
    }
    changed = true;
  }
  if (changed) input.languages = list.map(languageIn);
}

async function planPicks(current, { add = [], remove = [] }, options, what, field, input, note) {
  const list = [...current];
  let changed = false;
  for (const r of remove) {
    const i = list.findIndex((x) => String(x.id) === String(refOf(r)) || same(x.name, refOf(r)));
    if (i < 0) throw new DevbayError('INVALID_CHANGE', `The CV has no ${what} "${refOf(r)}".`);
    note(field, 'remove', list[i].name);
    list.splice(i, 1);
    changed = true;
  }
  for (const a of add) {
    const hit = pick(options, refOf(a), what);
    if (list.some((x) => String(x.id) === String(hit.id))) continue;
    list.push(hit);
    note(field, 'add', hit.name);
    changed = true;
  }
  if (changed) input[field] = list.map(pickIn);
}

function planContacts(cv, { set = [], remove = [] }, input, note) {
  const list = (cv.contacts || []).map((c) => ({ ...c }));
  let changed = false;
  for (const r of remove) {
    const i = list.findIndex((c) => same(c.name, refOf(r)) || String(c.id) === String(refOf(r)));
    if (i < 0) throw new DevbayError('INVALID_CHANGE', `The CV has no contact "${refOf(r)}".`);
    note('contacts', 'remove', list[i].name);
    list.splice(i, 1);
    changed = true;
  }
  for (const c of set) {
    if (!c.name || c.value === undefined) throw new DevbayError('INVALID_CHANGE', 'Each contact needs a name (e.g. "linkedin") and a value.');
    const cur = list.find((x) => same(x.name, c.name));
    if (cur) {
      if (cur.value === c.value) continue;
      note('contacts', 'update', cur.name, { from: cur.value, to: c.value });
      cur.value = c.value;
    } else {
      list.push({ name: c.name, value: c.value });
      note('contacts', 'add', c.name, { to: c.value });
    }
    changed = true;
  }
  if (changed) input.contacts = list.map(contactIn);
}

function planItems(current, { add = [], update = [], remove = [] }, { field, what, textKeys, keys, label }, input, note) {
  const list = current.map((x) => ({ ...x }));
  const find = (id) => {
    const i = list.findIndex((x) => String(x.id) === String(id));
    if (i < 0) throw new DevbayError('INVALID_CHANGE', `The CV has no ${what} with id ${id}. Check the ids with get_cv.`);
    return i;
  };
  let changed = false;
  for (const id of remove) {
    const i = find(refOf(id));
    note(field, 'remove', label(list[i]), { id: String(list[i].id) });
    list.splice(i, 1);
    changed = true;
  }
  for (const u of update) {
    if (!u.id) throw new DevbayError('INVALID_CHANGE', `Each ${what} to update needs its id.`);
    const i = find(u.id);
    const cur = list[i];
    const patch = periodFields(u, textKeys);
    const from = {};
    const to = {};
    for (const [k, v] of Object.entries(patch)) if ((cur[k] ?? null) !== (v ?? null)) { from[k] = cur[k] ?? null; to[k] = v; }
    if (!Object.keys(to).length) continue;
    list[i] = { ...cur, ...patch };
    note(field, 'update', label(cur), { id: String(cur.id), from, to });
    changed = true;
  }
  for (const a of add) {
    const item = { startedAtFormat: 'MMM YYYY', endedAtFormat: 'MMM YYYY', ongoing: false, cvVisible: true, ...periodFields(a, textKeys) };
    if (!item.startedAt) throw new DevbayError('INVALID_CHANGE', `A new ${what} needs a start date (from: "YYYY-MM").`);
    if (!item.ongoing && !item.endedAt) item.ongoing = true;
    list.push(item);
    note(field, 'add', label(item), { to: Object.fromEntries(Object.entries(item).filter(([k]) => !k.endsWith('Format'))) });
    changed = true;
  }
  if (changed) input[field] = list.map(itemIn(keys));
}

const FIELD_LABELS = { workingRoles: 'role', industries: 'industry', skills: 'skill', languages: 'language', contacts: 'contact', experiences: 'experience', qualifications: 'qualification' };

/** One line per change, for previews. */
export function formatCvDiff(diff) {
  const show = (v) => {
    if (v === null || v === undefined) return '–';
    if (typeof v !== 'string') return String(v);
    return v.length > 60 ? `"${v.slice(0, 57).replace(/\s+/g, ' ')}…"` : `"${v}"`;
  };
  const fields = (o) => Object.entries(o).map(([k, v]) => `${k} ${show(v)}`).join(', ');
  return diff.map((d) => {
    const what = FIELD_LABELS[d.field] ?? d.field;
    if (d.change === 'set') return `  ~ ${d.label}: ${show(d.from)} → ${show(d.to)}`;
    if (d.change === 'remove') return `  − ${what}: ${d.label}`;
    if (d.change === 'add') {
      const extra = typeof d.to === 'object' && !['experiences', 'qualifications'].includes(d.field) ? `  (${fields(d.to)})` : typeof d.to === 'string' ? `  ${show(d.to)}` : '';
      return `  + ${what}: ${d.label}${extra}`;
    }
    const changes = typeof d.to === 'object' ? Object.keys(d.to).map((k) => `${k} ${show(d.from[k])} → ${show(d.to[k])}`).join(', ') : `${show(d.from)} → ${show(d.to)}`;
    return `  ~ ${what}: ${d.label}  (${changes})`;
  }).join('\n');
}

// ---------------------------------------------------------------- writes shared by the CLI and MCP
export async function createCv(client, { language, copyFrom }) {
  return client.createCv({
    language: { code: language },
    userId: await client.currentUserId(),
    makeCopy: !!copyFrom,
    ...(copyFrom ? { cvId: String(copyFrom) } : {}),
  });
}

/** Start an AI intro and wait (up to waitMs) for BOX to finish it. */
export async function generateIntro(client, cvId, { instruction, language, waitMs = 60000, pollMs = 3000 } = {}) {
  let state = await client.generateCvIntro(cvId, { instruction, language });
  const deadline = Date.now() + waitMs;
  while (state?.aiIntroStatus === 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, pollMs));
    state = await client.getCvIntro(cvId);
  }
  const status = AI_INTRO_STATUS[state?.aiIntroStatus] ?? 'processing';
  return { status, suggestion: status === 'done' ? state.aiIntroSuggestion ?? null : null };
}

/** Sanity check after updateCv: every list we sent should come back with the same number of items. */
export function listWarnings(input, updated) {
  const lists = ['skills', 'languages', 'workingRoles', 'industries', 'contacts', 'experiences', 'qualifications'];
  const off = lists.filter((k) => Array.isArray(input[k]) && Array.isArray(updated?.[k]) && updated[k].length !== input[k].length);
  return off.length ? { warning: `BOX returned a different number of items than sent for: ${off.join(', ')}. Check the CV.` } : {};
}
