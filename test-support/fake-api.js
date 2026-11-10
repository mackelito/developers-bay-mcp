// A fake BOX GraphQL API for tests.
import { createServer } from 'node:http';

export function freshReport({ id = '500', month = '2026-09', days = 30, status = 1 } = {}) {
  const entries = [];
  for (let d = 1; d <= days; d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    entries.push({ id: `${id}-${d}`, timeReportId: id, type: 'common', date, hours: d === 1 ? '08:00' : '00:00', comment: null, usageFee: null });
  }
  return { id, date: `${month}-01`, status, totalHours: 8, usage: { id: '1', firstName: 'Test', lastName: 'User' }, timeReportEntries: entries };
}

export function freshCvs() {
  return [
    {
      id: '70', name: 'Test User', title: 'Developer', description: 'English CV', primary: false, language: { code: 'en', name: 'English' },
      skills: [], languages: [], workingRoles: [], industries: [], experiences: [], qualifications: [],
    },
    {
      id: '71', name: 'Test User', title: 'Utvecklare', description: 'Fullstack', primary: true, language: { code: 'sv', name: 'Swedish' },
      skills: [
        { id: '1', name: 'javascript', label: 'JavaScript', pivot: { level: 5, cvVisible: true } },
        { id: '2', name: 'cobol', label: 'COBOL', pivot: { level: 1, cvVisible: false } },
      ],
      languages: [{ code: 'sv', name: 'Swedish', pivot: { level: 5 } }],
      workingRoles: [{ id: '3', name: 'Fullstack developer' }],
      industries: [{ id: '4', name: 'Fintech' }],
      workingTerm: { id: '10', name: '9-15', category: 'working_term' },
      contacts: [{ id: '30', name: 'linkedin', value: 'https://linkedin.com/in/test' }],
      experiences: [
        { id: '10', startedAt: '2019-01-01', endedAt: '2021-06-30', ongoing: false, customer: 'Bank', position: 'Developer', technologies: 'Java', description: null, cvVisible: true },
        { id: '11', startedAt: '2022-02-01', endedAt: null, ongoing: true, customer: 'Shop', position: 'Tech lead', technologies: 'Node', description: 'Lead', cvVisible: true },
      ],
      qualifications: [{ id: '20', startedAt: '2010-09-01', endedAt: '2013-06-01', ongoing: false, title: 'BSc', description: null, cvVisible: true }],
    },
  ];
}

// Catalogs BOX lets you pick CV items from.
export const CATALOG = {
  skills: [
    { id: '1', name: 'javascript', label: 'JavaScript', type: 'skill', custom: false },
    { id: '2', name: 'cobol', label: 'COBOL', type: 'skill', custom: false },
    { id: '7', name: 'Java', label: null, type: 'skill', custom: false },
    { id: '201', name: 'Kotlin', label: null, type: 'skill', custom: false },
  ],
  roles: [{ id: '3', name: 'Fullstack developer', language: 'en' }, { id: '16', name: 'Backendutvecklare', language: 'sv' }],
  industries: [{ id: '4', name: 'Fintech', language: 'en' }, { id: '78', name: 'Bioteknik', language: 'sv' }],
  languages: [{ code: 'sv', name: 'Swedish', nameSv: 'Svenska' }, { code: 'en', name: 'English', nameSv: 'Engelska' }, { code: 'de', name: 'German', nameSv: 'Tyska' }],
  workingTerms: [{ id: '10', name: '9-15', category: 'working_term' }, { id: '11', name: '15+', category: 'working_term' }],
};

let nextId = 1000;

/** Like BOX: fields in the input replace the CV's fields, lists are replaced as a whole, new items get ids. */
function applyCvInput(cv, input) {
  const withId = (x) => ({ ...x, id: x.id ?? String(nextId++) });
  for (const [k, v] of Object.entries(input)) {
    if (k === 'skills') cv.skills = v.map((s) => ({ ...CATALOG.skills.find((c) => c.id === s.id), ...s, pivot: { ...s.pivot } }));
    else if (k === 'languages') cv.languages = v.map((l) => ({ ...CATALOG.languages.find((c) => c.code === l.code), pivot: { ...l.pivot } }));
    else if (k === 'language') cv.language = CATALOG.languages.find((c) => c.code === v.code);
    else if (['contacts', 'experiences', 'qualifications'].includes(k)) cv[k] = v.map(withId);
    else cv[k] = v;
  }
  return cv;
}

export async function startFakeApi() {
  const state = { reports: [freshReport()], cvs: freshCvs(), requests: [] };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { query, variables } = JSON.parse(body);
    state.requests.push({ auth: req.headers.authorization, query, variables });
    let data;
    res.setHeader('content-type', 'application/json');
    if (state.unauthenticated) return res.end(JSON.stringify({ errors: [{ message: 'Unauthenticated.' }], data: null }));
    if (query.includes('currentUser') && state.noCurrentUser) {
      return res.end(JSON.stringify({ errors: [{ message: 'Cannot query field "currentUser"' }], data: null }));
    } else if (query.includes('currentUser')) {
      data = { currentUser: { id: '1', firstName: 'Test', lastName: 'User' } };
    } else if (query.includes('mutation UpdateCv')) {
      const cv = state.cvs.find((c) => c.id === variables.id);
      if (variables.input.primary) for (const c of state.cvs) c.primary = false;
      data = { updateCv: cv ? applyCvInput(cv, variables.input) : null };
    } else if (query.includes('mutation CreateCv')) {
      const { makeCopy, cvId, language, userId } = variables.input;
      const source = makeCopy ? structuredClone(state.cvs.find((c) => c.id === cvId)) : { skills: [], languages: [], workingRoles: [], industries: [], contacts: [], experiences: [], qualifications: [] };
      const cv = { ...source, id: String(nextId++), primary: false, language: CATALOG.languages.find((c) => c.code === language.code), userId };
      state.cvs.push(cv);
      data = { createCv: cv };
    } else if (query.includes('mutation GenerateCvIntro')) {
      const cv = state.cvs.find((c) => c.id === variables.id);
      Object.assign(cv, { aiIntroStatus: 1, aiIntroSuggestion: `Intro${variables.instruction ? ` (${variables.instruction})` : ''}` });
      data = { generateCvIntro: cv };
    } else if (query.includes('findCompetenceSkills')) {
      data = { findCompetenceSkills: CATALOG.skills.filter((s) => (s.label || s.name).toLowerCase().includes(variables.search.toLowerCase())) };
    } else if (query.includes('allWorkingRoles')) {
      data = { allWorkingRoles: CATALOG.roles.filter((r) => !variables.language || r.language === variables.language) };
    } else if (query.includes('query AllIndustries')) {
      data = { industries: CATALOG.industries.filter((r) => !variables.language || r.language === variables.language) };
    } else if (query.includes('query AllLanguages')) {
      data = { languages: CATALOG.languages };
    } else if (query.includes('query WorkingTerms')) {
      data = { preferences: CATALOG.workingTerms };
    } else if (query.includes('cvs(')) {
      data = { cvs: variables.userId === '1' ? state.cvs : [] };
    } else if (query.includes('cv(')) {
      data = { cv: state.cvs.find((c) => c.id === variables.id) || null };
    } else if (query.includes('timeReports(')) {
      const sorted = [...state.reports].sort((a, b) => b.date.localeCompare(a.date));
      const { first = 50, page = 1 } = variables;
      const nodes = sorted.slice((page - 1) * first, page * first);
      data = { timeReports: { totalCount: sorted.length, edges: nodes.map((node) => ({ node })), pageInfo: { currentPage: page, hasNextPage: page * first < sorted.length, hasPreviousPage: page > 1 } } };
    } else if (query.includes('updateTimeReport')) {
      const report = state.reports.find((r) => r.id === variables.id);
      for (const e of variables.input.timeReportEntries) Object.assign(report.timeReportEntries.find((x) => x.id === e.id), e);
      data = { updateTimeReport: report };
    } else {
      data = { timeReport: state.reports.find((r) => r.id === variables.id) || null };
    }
    res.end(JSON.stringify({ data }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    state,
    url: `http://127.0.0.1:${server.address().port}/graphql`,
    reset() { state.reports = [freshReport()]; state.cvs = freshCvs(); state.requests = []; delete state.unauthenticated; delete state.noCurrentUser; },
    updates() { return state.requests.filter((q) => q.query.includes('updateTimeReport')); },
    cvWrites() { return state.requests.filter((q) => /mutation (UpdateCv|CreateCv)/.test(q.query)); },
    close() { server.close(); },
  };
}
