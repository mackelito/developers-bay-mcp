// Minimal client for the Developers Bay (BOX) GraphQL API.
// Docs: https://box.developersbay.se/help/api-update-time-report (requires login)

export const DEFAULT_API_URL = 'https://api.box.developersbay.se/api/v1/graphql';

const REPORT_FIELDS = `
  id
  date
  totalHours
  usage { ... on User { id firstName lastName } }
  timeReportEntries { id timeReportId usageFee type date hours comment }
`;

export const GET_TIME_REPORTS = `query GetTimeReports($first: Int!, $page: Int, $orderBy: [GetTimeReportsOrderByClause], $filters: GetTimeReportFilters) {
  timeReports(first: $first, page: $page, orderBy: $orderBy, filters: $filters) {
    totalCount
    edges { node { id date totalHours usage { ... on User { id firstName lastName } } } }
    pageInfo { currentPage hasPreviousPage hasNextPage }
  }
}`;

export const GET_TIME_REPORT = `query GetTimeReport($id: ID) {
  timeReport(id: $id) { ${REPORT_FIELDS} }
}`;

export const UPDATE_TIME_REPORT = `mutation UpdateTimeReport($id: ID!, $input: UpdateTimeReportInput!) {
  updateTimeReport(id: $id, input: $input) { ${REPORT_FIELDS} }
}`;

const CV_FIELDS = `
  id name title description primary
  language { code name }
  skills { id name label pivot { level cvVisible } }
  languages { code name pivot { level } }
  workingRoles { id name }
  industries { id name }
  experiences { id startedAt endedAt ongoing customer position technologies description cvVisible }
  qualifications { id startedAt endedAt ongoing title description cvVisible }
`;

export const GET_CURRENT_USER = `query GetCurrentUser { currentUser { id firstName lastName } }`;

export const GET_CVS = `query GetCvs($userId: ID!) {
  cvs(userId: $userId) { ${CV_FIELDS} }
}`;

export const GET_CV = `query GetCv($id: ID) {
  cv(id: $id) { ${CV_FIELDS} }
}`;

import { DevbayError } from './core.js';

export class ApiError extends DevbayError {}

export function createClient({ token, url = DEFAULT_API_URL, fetchImpl = globalThis.fetch }) {
  if (!token) throw new ApiError('NO_TOKEN', 'No API token. Run "developers-bay login" or set DEVELOPERS_BAY_TOKEN.');

  async function gql(query, variables = {}) {
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ query, variables }),
      });
    } catch (err) {
      throw new ApiError('NETWORK', `Could not reach ${url}: ${err.message}`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new ApiError('AUTH', 'The API rejected the token (HTTP ' + res.status + '). Create a new one in BOX under My Profile → Access tokens and run "developers-bay login".');
    }
    let body;
    try {
      body = await res.json();
    } catch {
      throw new ApiError('API', `Unexpected response from API (HTTP ${res.status})`);
    }
    if (body.errors?.some((e) => /unauthenticated|unauthorized/i.test(e.message))) {
      throw new ApiError('AUTH', 'The API rejected the token. Create a new one in BOX under My Profile → Access tokens and run "developers-bay login".');
    }
    if (!res.ok || body.errors) {
      const msg = body.errors ? body.errors.map((e) => e.message).join('; ') : `HTTP ${res.status}`;
      throw new ApiError('API', `API error: ${msg}`);
    }
    return body.data;
  }

  return {
    gql,

    /** All time reports (newest first). */
    async listReports({ max = 200 } = {}) {
      const out = [];
      for (let page = 1; out.length < max; page++) {
        const data = await gql(GET_TIME_REPORTS, {
          first: 50,
          page,
          orderBy: [{ column: 'DATE', order: 'DESC' }],
        });
        const conn = data.timeReports;
        out.push(...conn.edges.map((e) => e.node));
        if (!conn.pageInfo?.hasNextPage) break;
      }
      return out;
    },

    async getReport(id) {
      const data = await gql(GET_TIME_REPORT, { id: String(id) });
      if (!data.timeReport) throw new ApiError('NOT_FOUND', `Time report ${id} not found`);
      return data.timeReport;
    },

    async updateReport(id, input) {
      const data = await gql(UPDATE_TIME_REPORT, { id: String(id), input });
      return data.updateTimeReport;
    },

    /** The token owner's user id. Falls back to the user on the time reports if currentUser isn't available. */
    async currentUserId() {
      try {
        const id = (await gql(GET_CURRENT_USER)).currentUser?.id;
        if (id) return String(id);
      } catch (err) {
        if (err.code !== 'API') throw err;
      }
      const id = (await this.listReports({ max: 1 }))[0]?.usage?.id;
      if (!id) throw new ApiError('NO_USER', 'Could not work out your user id. Pass it explicitly.');
      return String(id);
    },

    /** All CVs of a user (default: the token owner). */
    async listCvs(userId) {
      const data = await gql(GET_CVS, { userId: String(userId ?? (await this.currentUserId())) });
      return data.cvs || [];
    },

    async getCv(id) {
      const data = await gql(GET_CV, { id: String(id) });
      if (!data.cv) throw new ApiError('NOT_FOUND', `CV ${id} not found`);
      return data.cv;
    },
  };
}
