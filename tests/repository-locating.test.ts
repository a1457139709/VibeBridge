import test from 'node:test';
import assert from 'node:assert/strict';
import type { ListQuery, RepositoryReference } from '../app/shared/forge/forge';
import { createGithubForge } from '../app/main/forge/github/forge';
import type { GhState } from './fixtures/fake-github.cjs';
import { createMemoryGh } from './support/memory-gh';

const github = (path: string, id: string): RepositoryReference => ({ forge: 'github', host: 'github.com', id, path });
const id = '7001';
const tools = github('octo/tools', id);
const listQuery: ListQuery = { filter: { search: '', state: 'open', labels: [] }, cursor: null };
const items = {
  issues: [{ number: 3, title: 'Issue 3', state: 'OPEN' as const, createdAt: '2026-01-04T00:00:00Z', labels: [] }],
  pullRequests: [{ number: 4, title: 'Change 4', state: 'OPEN' as const }],
};
const atToolsPath: GhState = { account: 'octo', ...items, repositories: [{ id: 7001, path: 'octo/tools' }] };
const renamed: GhState = { ...atToolsPath, repositories: [{ id: 7001, path: 'octo/tools-x' }] };
const closeIssue3 = { kind: 'closeIssue', number: 3, reason: 'completed' } as const;

function githubForge(state: GhState) {
  const gh = createMemoryGh(state);
  const forge = createGithubForge(gh.runner);
  const asked = () =>
    gh.takeCalls().map(({ args }) => {
      if (args[1] === 'graphql') {
        const field = (key: string) => {
          const arg = args.find(arg => arg.startsWith(`${key}=`));
          assert.ok(arg, `the query names its ${key}`);
          return arg.slice(key.length + 1);
        };
        return `graphql ${field('owner')}/${field('name')}`;
      }
      if (args[0] === 'api') return `api ${args[1]}`;
      return `${args[0]} ${args[1]} --repo ${args[args.indexOf('--repo') + 1]}`;
    });
  return { forge, asked };
}

test('a read of a repository still at its bound path asks gh once, checking the repository in the same request', async () => {
  const { forge, asked } = githubForge(atToolsPath);
  assert.ok((await forge.fetchIssuePage(tools, listQuery)).ok);
  assert.deepEqual(asked(), ['graphql octo/tools'], 'a list page');
  assert.ok((await forge.fetchIssueDetail(tools, 3)).ok);
  assert.deepEqual(asked(), ['graphql octo/tools'], 'an issue');
  assert.ok((await forge.fetchPullRequestDetail(tools, 4)).ok);
  assert.deepEqual(asked(), ['graphql octo/tools'], 'a pull request');
});

test('a direct action with no current path in memory locates the repository by its ID, then writes at that path', async () => {
  const { forge, asked } = githubForge(renamed);
  assert.ok((await forge.runDirectAction(tools, closeIssue3)).ok);
  assert.deepEqual(asked(), [`api repositories/${id}`, 'issue close --repo octo/tools-x']);
});

test('a direct action after an accepted read writes at that path with one gh call and no locating', async () => {
  const { forge, asked } = githubForge(atToolsPath);
  await forge.fetchIssuePage(tools, listQuery);
  asked();
  assert.ok((await forge.runDirectAction(tools, closeIssue3)).ok);
  assert.deepEqual(asked(), ['issue close --repo octo/tools']);
});

test('a direct action after a read located the renamed repository writes at its current path with one gh call', async () => {
  const { forge, asked } = githubForge(renamed);
  await forge.fetchIssuePage(tools, listQuery);
  asked();
  assert.ok((await forge.runDirectAction(tools, closeIssue3)).ok);
  assert.deepEqual(asked(), ['issue close --repo octo/tools-x']);
});

for (const [move, redirects] of [
  ['renamed while GitHub redirects its former path', { 'octo/tools': 'octo/tools-x' }],
  ['renamed with no redirect left', {}],
] as const) {
  test(`a repository ${move} is located by its ID and its list is searched at the new path`, async () => {
    const { forge, asked } = githubForge({ ...renamed, redirects });
    const page = await forge.fetchIssuePage(tools, listQuery);
    assert.ok(page.ok);
    assert.deepEqual(page.value.counts, { open: 1, closed: 0 }, 'the list is searched at the new path');
    assert.deepEqual(asked(), ['graphql octo/tools', `api repositories/${id}`, 'graphql octo/tools-x']);
    assert.deepEqual(forge.chooseCurrentRepository(tools), github('octo/tools-x', id));
  });
}

test('once a renamed repository is located, later reads ask gh once at its current path', async () => {
  const { forge, asked } = githubForge(renamed);
  await forge.fetchIssuePage(tools, listQuery);
  asked();
  assert.ok((await forge.fetchIssueDetail(tools, 3)).ok);
  assert.deepEqual(asked(), ['graphql octo/tools-x'], 'an issue');
  assert.ok((await forge.fetchPullRequestPage(tools, listQuery)).ok);
  assert.deepEqual(asked(), ['graphql octo/tools-x'], 'a list page');
});

test('a repository moved away from a path another repository took is read by its ID at its new path', async () => {
  const { forge, asked } = githubForge({
    ...atToolsPath,
    repositories: [
      { id: 7002, path: 'octo/tools' },
      { id: 7001, path: 'octo/tools-moved' },
    ],
  });
  const detail = await forge.fetchIssueDetail(tools, 3);
  assert.ok(detail.ok);
  assert.equal(detail.value.url, 'https://github.com/octo/tools-moved/issues/3', 'the detail read at the new path');
  assert.deepEqual(asked(), ['graphql octo/tools', `api repositories/${id}`, 'graphql octo/tools-moved']);
});

test('a deleted repository is inaccessible to reads and writes alike, and a write looks up the account instead of writing', async () => {
  const { forge, asked } = githubForge({ ...atToolsPath, repositories: ['acme/forge'] });
  const page = await forge.fetchIssuePage(tools, listQuery);
  assert.equal(!page.ok && page.error.kind === 'inaccessible' && page.error.account, 'octo');
  const detail = await forge.fetchIssueDetail(tools, 3);
  assert.equal(!detail.ok && detail.error.kind, 'inaccessible');
  asked();
  const written = await forge.runDirectAction(tools, { kind: 'reopenIssue', number: 3 });
  assert.equal(!written.ok && written.error.kind === 'inaccessible' && written.error.account, 'octo');
  assert.deepEqual(asked(), [`api repositories/${id}`, 'api user']);
});

test("a new repository at a deleted repository's path is not the bound one: the read is inaccessible", async () => {
  const { forge } = githubForge({ ...atToolsPath, repositories: [{ id: 7002, path: 'octo/tools' }] });
  const page = await forge.fetchIssuePage(tools, listQuery);
  assert.equal(!page.ok && page.error.kind === 'inaccessible' && page.error.account, 'octo');
  assert.deepEqual(forge.chooseCurrentRepository(tools), tools);
});
