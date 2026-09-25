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

export async function startFakeApi() {
  const state = { reports: [freshReport()], requests: [] };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { query, variables } = JSON.parse(body);
    state.requests.push({ auth: req.headers.authorization, query, variables });
    let data;
    if (query.includes('timeReports(')) {
      data = { timeReports: { totalCount: state.reports.length, edges: state.reports.map((node) => ({ node })), pageInfo: { currentPage: 1, hasNextPage: false, hasPreviousPage: false } } };
    } else if (query.includes('updateTimeReport')) {
      const report = state.reports.find((r) => r.id === variables.id);
      for (const e of variables.input.timeReportEntries) Object.assign(report.timeReportEntries.find((x) => x.id === e.id), e);
      data = { updateTimeReport: report };
    } else {
      data = { timeReport: state.reports.find((r) => r.id === variables.id) || null };
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ data }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    state,
    url: `http://127.0.0.1:${server.address().port}/graphql`,
    reset() { state.reports = [freshReport()]; state.requests = []; },
    updates() { return state.requests.filter((q) => q.query.includes('updateTimeReport')); },
    close() { server.close(); },
  };
}
