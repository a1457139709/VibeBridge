import test from 'node:test';
import assert from 'node:assert/strict';
import { presentOtherRelationRows } from '../app/renderer/forge-sidebar/other-relations';
import type { IssueDetail, RelatedIssue } from '../app/packages/forge/domain';

const issue = (number: number, extra: Partial<RelatedIssue> = {}): RelatedIssue => ({
  number,
  title: `Issue ${number}`,
  state: 'open',
  closedAs: null,
  url: `https://forge.test/ada/alpha/issues/${number}`,
  path: null,
  ...extra,
});
const closed = (number: number) => issue(number, { state: 'closed', closedAs: 'completed' });
const elsewhere = (number: number) =>
  issue(number, { url: `https://forge.test/ada/other/issues/${number}`, path: 'ada/other' });
const relations = (
  prerequisites: RelatedIssue[],
  followUps: RelatedIssue[],
  totals: Partial<Pick<IssueDetail, 'prerequisiteCount' | 'followUpCount'>> = {},
) => ({
  prerequisites,
  prerequisiteCount: prerequisites.length,
  followUps,
  followUpCount: followUps.length,
  ...totals,
});

test('prerequisites list every prerequisite issue, closed ones included, and count the unresolved ones', () => {
  const shown = presentOtherRelationRows(relations([issue(2), closed(3), elsewhere(4)], [closed(8), issue(9)]), {
    siblings: null,
    withPrerequisites: true,
  });
  assert.deepEqual(shown, {
    prerequisites: {
      issues: [issue(2), closed(3), elsewhere(4)],
      unresolvedCount: 2,
      allResolved: false,
      unlistedCount: 0,
    },
    followUps: { issues: [closed(8), issue(9)], unlistedCount: 0 },
  });
});

test('every prerequisite closed leaves no unresolved ones', () => {
  const shown = presentOtherRelationRows(relations([closed(3)], []), { siblings: null, withPrerequisites: true });
  assert.deepEqual(shown.prerequisites, {
    issues: [closed(3)],
    unresolvedCount: 0,
    allResolved: true,
    unlistedCount: 0,
  });
});

test('with no prerequisites or nothing it unlocks, that row is absent', () => {
  assert.deepEqual(presentOtherRelationRows(relations([], []), { siblings: null, withPrerequisites: true }), {
    prerequisites: null,
    followUps: null,
  });
});

test('issues already in the shown sibling list are left out, and a row left empty is absent', () => {
  const shown = presentOtherRelationRows(relations([issue(4), elsewhere(6)], [issue(6)]), {
    siblings: [issue(4), issue(5), issue(6)],
    withPrerequisites: true,
  });
  assert.deepEqual(shown, {
    prerequisites: { issues: [elsewhere(6)], unresolvedCount: 1, allResolved: false, unlistedCount: 0 },
    followUps: null,
  });
});

test('relations past those the forge listed are counted from its totals, even when the sibling list holds every listed one, and prerequisites left unlisted are not called resolved', () => {
  const shown = presentOtherRelationRows(
    relations([issue(4)], [issue(6), issue(7)], { prerequisiteCount: 3, followUpCount: 52 }),
    { siblings: [issue(4), issue(6)], withPrerequisites: true },
  );
  assert.deepEqual(shown, {
    prerequisites: { issues: [], unresolvedCount: 0, allResolved: false, unlistedCount: 2 },
    followUps: { issues: [issue(7)], unlistedCount: 50 },
  });
});

test('a forge without blocking has neither row', () => {
  assert.deepEqual(
    presentOtherRelationRows(relations([issue(2)], [issue(8)]), { siblings: null, withPrerequisites: false }),
    {
      prerequisites: null,
      followUps: null,
    },
  );
});
