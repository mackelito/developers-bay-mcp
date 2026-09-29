import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCvDate, planCvUpdate, formatCvDiff } from '../src/cv.js';
import { freshCvs, CATALOG } from '../test-support/fake-api.js';

const client = {
  findSkills: async (search) => CATALOG.skills.filter((s) => (s.label || s.name).toLowerCase().includes(search.toLowerCase())),
  workingRoles: async () => CATALOG.roles,
  industries: async () => CATALOG.industries,
  languages: async () => CATALOG.languages,
  workingTerms: async () => CATALOG.workingTerms,
};
const cv = () => freshCvs()[1];

test('parseCvDate accepts months and days', () => {
  assert.equal(parseCvDate('2024-3'), '2024-03-01');
  assert.equal(parseCvDate('2024-03-15'), '2024-03-15');
  assert.equal(parseCvDate(null), null);
  assert.throws(() => parseCvDate('march 2024'), { code: 'INVALID_CHANGE' });
  assert.throws(() => parseCvDate('2024-13'), { code: 'INVALID_CHANGE' });
});

test('planCvUpdate validates levels, fields and primary', async () => {
  await assert.rejects(planCvUpdate(client, cv(), { skills: { set: [{ name: 'Java', level: 7 }] } }), { code: 'INVALID_CHANGE' });
  await assert.rejects(planCvUpdate(client, cv(), { colour: 'blue' }), { code: 'INVALID_CHANGE' });
  await assert.rejects(planCvUpdate(client, cv(), { primary: false }), { code: 'INVALID_CHANGE' });
  await assert.rejects(planCvUpdate(client, cv(), { skills: { remove: ['Java'] } }), { code: 'INVALID_CHANGE' });
  await assert.rejects(planCvUpdate(client, cv(), { experiences: { add: [{ position: 'No start' }] } }), { code: 'INVALID_CHANGE' });
});

test('planCvUpdate ends an ongoing item when it gets an end date, and can hide it', async () => {
  const { input } = await planCvUpdate(client, cv(), { experiences: { update: [{ id: '11', to: '2026-06', hidden: true }] } });
  const e = input.experiences.find((x) => x.id === '11');
  assert.deepEqual([e.endedAt, e.ongoing, e.cvVisible], ['2026-06-01', false, false]);
  assert.equal(input.experiences.length, 2);
});

test('formatCvDiff prints one line per change', async () => {
  const { diff } = await planCvUpdate(client, cv(), {
    title: 'Arkitekt',
    skills: { set: [{ name: 'Kotlin', level: 3 }], remove: ['COBOL'] },
    contacts: { set: [{ name: 'github', value: 'https://github.com/test' }] },
  });
  assert.equal(formatCvDiff(diff), [
    '  ~ title: "Utvecklare" → "Arkitekt"',
    '  − skill: COBOL',
    '  + skill: Kotlin  (level 3, wantWork false, cvVisible true)',
    '  + contact: github  "https://github.com/test"',
  ].join('\n'));
});
