import test from 'node:test';
import assert from 'node:assert/strict';
import { presentSubIssueRows, toSubIssueKey } from '../app/renderer/forge-sidebar/sub-issue-rows';
import type { RelatedPrerequisite, SubIssue } from '../app/packages/forge/domain';

const prerequisite = (number: number, extra: Partial<RelatedPrerequisite> = {}): RelatedPrerequisite => ({
  path: null,
  number,
  title: `Issue ${number}`,
  state: 'open',
  ...extra,
});
const sub = (number: number, extra: Partial<SubIssue> = {}): SubIssue => ({
  number,
  title: `Issue ${number}`,
  state: 'open',
  closedAs: null,
  url: `https://forge.test/ada/alpha/issues/${number}`,
  path: null,
  prerequisites: [],
  unlistedOpenPrerequisiteCount: 0,
  ...extra,
});
const subIssues = [
  sub(1),
  sub(2, { prerequisites: [prerequisite(1), prerequisite(3, { state: 'closed' })] }),
  sub(3, { state: 'closed', closedAs: 'completed' }),
  sub(4, { prerequisites: [prerequisite(2)] }),
  sub(5, { prerequisites: [prerequisite(2, { path: 'ada/other' })] }),
];
const relations = (highlighted: number | null, withPrerequisites = true) =>
  presentSubIssueRows(subIssues, {
    highlightedKey: highlighted === null ? null : toSubIssueKey(sub(highlighted)),
    withPrerequisites,
  }).map(row => [row.issue.number, row.relation]);

test('with no row highlighted, no row carries a relation', () => {
  assert.deepEqual(relations(null), [
    [1, null],
    [2, null],
    [3, null],
    [4, null],
    [5, null],
  ]);
});

test("a highlighted row's direct blockers in the list block it, the rows it blocks are blocked by it, and the rest are unrelated", () => {
  assert.deepEqual(relations(2), [
    [1, 'prerequisiteOfHighlighted'],
    [2, 'highlighted'],
    [3, 'prerequisiteOfHighlighted'],
    [4, 'followUpOfHighlighted'],
    [5, 'unrelated'],
  ]);
});

test('only direct relations are highlighted, and a blocker in another repository with the same number highlights nothing', () => {
  assert.deepEqual(relations(1), [
    [1, 'highlighted'],
    [2, 'followUpOfHighlighted'],
    [3, 'unrelated'],
    [4, 'unrelated'],
    [5, 'unrelated'],
  ]);
});

test('an open row blocked by an open issue carries its open blockers, and a closed row carries none', () => {
  const rows = presentSubIssueRows(
    [
      sub(1, {
        prerequisites: [prerequisite(7), prerequisite(8, { state: 'closed' })],
        unlistedOpenPrerequisiteCount: 2,
      }),
      sub(2, { state: 'closed', closedAs: 'completed', prerequisites: [prerequisite(7)] }),
      sub(3, { prerequisites: [prerequisite(8, { state: 'closed' })] }),
    ],
    { highlightedKey: null, withPrerequisites: true },
  );
  assert.deepEqual(
    rows.map(row => [
      row.issue.number,
      row.openPrerequisites.map(open => open.number),
      row.unlistedOpenPrerequisiteCount,
    ]),
    [
      [1, [7], 2],
      [2, [], 0],
      [3, [], 0],
    ],
  );
});

test('a forge without blocking highlights no relation and marks no row blocked', () => {
  assert.deepEqual(relations(2, false), [
    [1, null],
    [2, null],
    [3, null],
    [4, null],
    [5, null],
  ]);
  const [blocked] = presentSubIssueRows(
    [sub(1, { prerequisites: [prerequisite(7)], unlistedOpenPrerequisiteCount: 1 })],
    {
      highlightedKey: null,
      withPrerequisites: false,
    },
  );
  assert.deepEqual([blocked.openPrerequisites, blocked.unlistedOpenPrerequisiteCount], [[], 0]);
});

test('only open rows of this repository can be dispatched, the highlighted row included', () => {
  const rows = presentSubIssueRows(subIssues, { highlightedKey: toSubIssueKey(sub(4)), withPrerequisites: true });
  assert.deepEqual(
    rows.map(row => [row.issue.number, row.dispatchable]),
    [
      [1, true],
      [2, true],
      [3, false],
      [4, true],
      [5, true],
    ],
  );
  const [outside] = presentSubIssueRows([sub(6, { path: 'ada/other' })], {
    highlightedKey: null,
    withPrerequisites: true,
  });
  assert.equal(outside.dispatchable, false);
});
