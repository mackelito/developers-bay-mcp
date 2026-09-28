// A fake BOX GraphQL API for tests.
import { createServer } from 'node:http';

export function freshReport({ id = '500', month = '2026-09', days = 30 } = {}) {
  const entries = [];
  for (let d = 1; d <= days; d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    entries.push({ id: `${id}-${d}`, timeReportId: id, type: 'common', date, hours: d === 1 ? '08:00' : '00:00', comment: null, usageFee: null });
  }
  return { id, date: `${month}-01`, totalHours: 8, usage: { id: '1', firstName: 'Test', lastName: 'User' }, timeReportEntries: entries };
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
      experiences: [
        { id: '10', startedAt: '2019-01-01', endedAt: '2021-06-30', ongoing: false, customer: 'Bank', position: 'Developer', technologies: 'Java', description: null, cvVisible: true },
        { id: '11', startedAt: '2022-02-01', endedAt: null, ongoing: true, customer: 'Shop', position: 'Tech lead', technologies: 'Node', description: 'Lead', cvVisible: true },
      ],
      qualifications: [{ id: '20', startedAt: '2010-09-01', endedAt: '2013-06-01', ongoing: false, title: 'BSc', description: null, cvVisible: true }],
    },
  ];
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
    } else if (query.includes('cvs(')) {
      data = { cvs: variables.userId === '1' ? state.cvs : [] };
    } else if (query.includes('cv(')) {
      data = { cv: state.cvs.find((c) => c.id === variables.id) || null };
    } else if (query.includes('timeReports(')) {
      data = { timeReports: { totalCount: state.reports.length, edges: state.reports.map((node) => ({ node })), pageInfo: { currentPage: 1, hasNextPage: false, hasPreviousPage: false } } };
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
    close() { server.close(); },
  };
}
