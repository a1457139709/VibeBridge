import test from 'node:test';
import assert from 'node:assert/strict';
import { fromPartial } from '@total-typescript/shoehorn';
import { ForgeAccess } from '../app/main/forge/forge-access';
import { ForgeError, type Forge } from '../app/main/forge/forge';
import type { ListQuery, RepositoryReference } from '../app/shared/forge/forge';
import { createForges } from '../app/main/forge/forges';
import { ghDouble } from './support/gh-double';

const repository: RepositoryReference = {
  forge: 'github',
  host: 'github.com',
  id: '1',
  path: 'octo/tools',
};
const presentation = {
  name: 'GitHub',
  cli: 'gh',
  installUrl: 'https://cli.github.com',
  loginCommand: 'gh auth login',
};
const unexpected = () => Promise.reject(new Error('Unexpected token < in JSON'));
const broken = (methods: Partial<Forge>) =>
  new ForgeAccess({ github: fromPartial<Forge>({ presentation, ...methods }) });
const transient = {
  kind: 'transient',
  detail: 'Unexpected token < in JSON',
  forge: presentation,
};

test('a direct action the forge fails with an error it does not name returns a transient failure carrying its text', async () => {
  const access = broken({ act: unexpected });
  assert.deepEqual(await access.directAction(repository, { kind: 'reopenIssue', number: 3 }), {
    ok: false,
    failure: transient,
  });
});

const listQuery: ListQuery = { filter: { search: '', state: 'open', labels: [] }, cursor: null };
for (const [read, methods, ask, more] of [
  [
    'an issue page',
    { issues: unexpected },
    (access: ForgeAccess) => access.issuePage(repository, listQuery),
    { account: null },
  ],
  [
    'a pull request page',
    { pullRequests: unexpected },
    (access: ForgeAccess) => access.pullRequestPage(repository, listQuery),
    { account: null },
  ],
  [
    'issues by number',
    { issuesByNumber: unexpected },
    (access: ForgeAccess) => access.issuesByNumber(repository, [3]),
    { account: null },
  ],
  [
    'pull requests by number',
    { pullRequestsByNumber: unexpected },
    (access: ForgeAccess) => access.pullRequestsByNumber(repository, [4]),
    { account: null },
  ],
  ['an issue', { issue: unexpected }, (access: ForgeAccess) => access.issueDetail(repository, 3), {}],
  ['a pull request', { pullRequest: unexpected }, (access: ForgeAccess) => access.pullRequestDetail(repository, 4), {}],
  [
    'the repositories to bind',
    {
      defaultHost: 'github.com',
      account: unexpected,
      repositories: unexpected,
    },
    (access: ForgeAccess) => access.repositoryChoices(repository, '/nowhere'),
    {},
  ],
] as const) {
  test(`a read of ${read} the forge fails with an error it does not name comes back as a transient failure carrying its text`, async () => {
    assert.deepEqual(await ask(broken(methods)), {
      ok: false,
      failure: transient,
      ...more,
    });
  });
}

test('an inaccessible repository whose account lookup fails with an error the forge does not name comes back as a transient failure', async () => {
  const access = broken({
    issues: () => Promise.reject(new ForgeError('inaccessible', 'HTTP 404')),
    account: unexpected,
  });
  assert.deepEqual(await access.issuePage(repository, listQuery), { ok: false, failure: transient, account: null });
});

test('an inaccessible repository whose account the forge cannot name comes back without an account', async () => {
  const access = broken({
    issues: () => Promise.reject(new ForgeError('inaccessible', 'HTTP 404')),
    account: () => Promise.reject(new ForgeError('loggedOut', 'HTTP 401')),
  });
  assert.deepEqual(await access.issuePage(repository, listQuery), {
    ok: false,
    failure: { kind: 'inaccessible', detail: 'HTTP 404', forge: presentation },
    account: null,
  });
});

test('the check before binding still throws an error the forge does not name, for the bind panel to show', async () => {
  const access = broken({ repositories: unexpected });
  await assert.rejects(access.listedRepository(repository), /Unexpected token < in JSON/);
});

test("a repository's current path in memory is known once a read located it, asking gh nothing more", async context => {
  const moved: RepositoryReference = { forge: 'github', host: 'github.com', id: '8001', path: 'octo/moved' };
  const double = await ghDouble(context, { account: 'octo', repositories: [{ id: 8001, path: 'octo/moved-x' }] });
  const access = new ForgeAccess(createForges());
  assert.deepEqual(access.currentRepository(moved), moved, 'the bound path stands before a read');
  assert.ok((await access.issuePage(moved, listQuery)).ok);
  await double.calls();
  assert.deepEqual(access.currentRepository(moved), { ...moved, path: 'octo/moved-x' });
  assert.deepEqual(await double.calls(), []);
});

test("a forge's presentation and capabilities are read by its ID", () => {
  const access = new ForgeAccess(createForges());
  assert.deepEqual(access.presentation('github'), {
    forge: presentation,
    capabilities: {
      subIssues: true,
      blocking: true,
      requiredChecks: true,
      mergeQueue: true,
      mergeMethods: ['merge', 'squash', 'rebase'],
    },
  });
});

test('a current path one registry located is unknown to another registry, which reads at the bound path', async context => {
  const moved: RepositoryReference = { forge: 'github', host: 'github.com', id: '8001', path: 'octo/moved' };
  await ghDouble(context, { account: 'octo', repositories: [{ id: 8001, path: 'octo/moved-x' }] });
  const located = new ForgeAccess(createForges());
  assert.ok((await located.issuePage(moved, listQuery)).ok);
  assert.deepEqual(new ForgeAccess(createForges()).currentRepository(moved), moved);
});
