// Minimal client for the Developers Bay (BOX) GraphQL API.
// Docs: https://box.developersbay.se/help/api-update-time-report (requires login)

export const DEFAULT_API_URL = 'https://api.box.developersbay.se/api/v1/graphql';

const REPORT_FIELDS = `
  id
  date
  status
  totalHours
  usage { ... on User { id firstName lastName } }
  timeReportEntries { id timeReportId usageFee type date hours comment }
`;

export const GET_TIME_REPORTS = `query GetTimeReports($first: Int!, $page: Int, $orderBy: [GetTimeReportsOrderByClause], $filters: GetTimeReportFilters) {
  timeReports(first: $first, page: $page, orderBy: $orderBy, filters: $filters) {
    totalCount
    edges { node { id date status totalHours usage { ... on User { id firstName lastName } } } }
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
  id name title description primary useProfileImage avatarPreview
  aiIntroStatus aiIntroSuggestion
  searchScore { value }
  language { code name }
  workingTerm { id name category }
  skills { id name label type custom pivot { level cvVisible wantWork } }
  languages { code name nameSv pivot { level } }
  workingRoles { id name custom }
  industries { id name custom }
  contacts { id name value }
  experiences { id startedAt startedAtFormat endedAt endedAtFormat ongoing customer position technologies description cvVisible }
  qualifications { id startedAt startedAtFormat endedAt endedAtFormat ongoing title description cvVisible files { id title url } }
  sharedPages { id url token expiredAt params createdAt }
  reviews { id rate comment publish visibility creatorName context createdAt }
`;

export const GET_CURRENT_USER = `query GetCurrentUser { currentUser { id firstName lastName } }`;

export const GET_CVS = `query GetCvs($userId: ID!) {
  cvs(userId: $userId) { ${CV_FIELDS} }
}`;

export const GET_CV = `query GetCv($id: ID) {
  cv(id: $id) { ${CV_FIELDS} }
}`;

export const CREATE_CV = `mutation CreateCv($input: UpdateCvInput!) {
  createCv(input: $input) { ${CV_FIELDS} }
}`;

export const UPDATE_CV = `mutation UpdateCv($id: ID!, $input: UpdateCvInput!) {
  updateCv(id: $id, input: $input) { ${CV_FIELDS} }
}`;

export const GENERATE_CV_INTRO = `mutation GenerateCvIntro($id: ID!, $instruction: String, $language: String) {
  generateCvIntro(id: $id, instruction: $instruction, language: $language) { id aiIntroStatus aiIntroSuggestion }
}`;

export const GET_CV_INTRO = `query GetCvIntro($id: ID) {
  cv(id: $id) { id aiIntroStatus aiIntroSuggestion }
}`;

// Catalogs to pick CV items from. Leave out language (don't send null) to get every language.
export const FIND_SKILLS = `query FindSkills($search: String!, $limit: Int) {
  findCompetenceSkills(search: $search, limit: $limit) { id name label type custom }
}`;
export const ALL_WORKING_ROLES = `query AllWorkingRoles($language: String) { allWorkingRoles(language: $language) { id name } }`;
export const ALL_INDUSTRIES = `query AllIndustries($language: String) { industries(language: $language) { id name } }`;
export const ALL_LANGUAGES = `query AllLanguages { languages { code name nameSv } }`;
export const WORKING_TERMS = `query WorkingTerms { preferences(category: "working_term") { id name category } }`;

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

    /**
     * Time reports, newest first. Fetches at most `max` reports. With `since` ("YYYY-MM-DD"),
     * stops paging once a page reaches reports older than that date, since nothing after it can match.
     */
    async listReports({ max = 200, since } = {}) {
      const out = [];
      const first = Math.min(50, max);
      for (let page = 1; out.length < max; page++) {
        const data = await gql(GET_TIME_REPORTS, {
          first,
          page,
          orderBy: [{ column: 'DATE', order: 'DESC' }],
        });
        const conn = data.timeReports;
        const nodes = conn.edges.map((e) => e.node);
        out.push(...nodes);
        if (!conn.pageInfo?.hasNextPage) break;
        if (since && nodes.length && String(nodes[nodes.length - 1].date) < since) break;
      }
      return out.slice(0, max);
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

    /** Only the fields in input are changed. A list field replaces the whole list, so always send it complete. */
    async updateCv(id, input) {
      return (await gql(UPDATE_CV, { id: String(id), input })).updateCv;
    },

    async createCv(input) {
      return (await gql(CREATE_CV, { input })).createCv;
    },

    /** Starts generating an intro suggestion (async). Poll getCvIntro until aiIntroStatus is DONE or FAILED. */
    async generateCvIntro(id, { instruction, language } = {}) {
      return (await gql(GENERATE_CV_INTRO, { id: String(id), instruction: instruction ?? null, language: language ?? null })).generateCvIntro;
    },

    async getCvIntro(id) {
      return (await gql(GET_CV_INTRO, { id: String(id) })).cv;
    },

    async findSkills(search, limit = 20) {
      return (await gql(FIND_SKILLS, { search, limit })).findCompetenceSkills || [];
    },

    async workingRoles(language) {
      return (await gql(ALL_WORKING_ROLES, language ? { language } : {})).allWorkingRoles || [];
    },

    async industries(language) {
      return (await gql(ALL_INDUSTRIES, language ? { language } : {})).industries || [];
    },

    async languages() {
      return (await gql(ALL_LANGUAGES)).languages || [];
    },

    async workingTerms() {
      return (await gql(WORKING_TERMS)).preferences || [];
    },
  };
}
