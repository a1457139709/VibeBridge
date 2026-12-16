import test from 'node:test';
import assert from 'node:assert/strict';
import type { ListQuery, RepositoryReference } from '../app/shared/forge/forge';
import { createForges } from '../app/main/forge/forges';
import { ghDouble } from './support/gh-double';

const github = (path: string, id: string): RepositoryReference => ({ forge: 'github', host: 'github.com', id, path });
const listQuery: ListQuery = { filter: { search: '', state: 'open', labels: [] }, cursor: null };
const listed = {
  account: 'octo',
  repositories: [
    { id: 7001, path: 'octo/tools' },
    { id: 7002, path: 'Octo/VibeBridge' },
  ],
};

test('the repositories to bind carry the account, every listed repository, and the one origin points at in its listed spelling', async context => {
  await ghDouble(context, listed);
  const { github: forge } = createForges();
  assert.deepEqual(await forge.repositoryChoices('github.com', 'git@github.com:octo/vibebridge.git'), {
    account: 'octo',
    repositories: [github('octo/tools', '7001'), github('Octo/VibeBridge', '7002')],
    origin: github('Octo/VibeBridge', '7002'),
  });
});

for (const [where, originUrl] of [
  ['there is no origin', null],
  ['origin points at another host', 'git@gitlab.com:octo/tools.git'],
  ['origin points at a repository the list does not show', 'https://github.com/acme/forge.git'],
] as const) {
  test(`the repositories to bind offer no origin when ${where}`, async context => {
    await ghDouble(context, listed);
    const choices = await createForges().github.repositoryChoices('github.com', originUrl);
    assert.equal(choices.origin, null);
  });
}

test('a listed repository is found by its ID at its listed path, and an unlisted one is null', async context => {
  await ghDouble(context, listed);
  const { github: forge } = createForges();
  assert.deepEqual(await forge.listedRepository(github('someone/else', '7001')), github('octo/tools', '7001'));
  assert.equal(await forge.listedRepository(github('octo/tools', '9999')), null);
});

test("a repository's current path in memory is known once a read located it, asking gh nothing more", async context => {
  const moved = github('octo/moved', '8001');
  const double = await ghDouble(context, { account: 'octo', repositories: [{ id: 8001, path: 'octo/moved-x' }] });
  const { github: forge } = createForges();
  assert.deepEqual(forge.currentRepository(moved), moved, 'the bound path stands before a read');
  await forge.issues(moved, listQuery);
  await double.calls();
  assert.deepEqual(forge.currentRepository(moved), { ...moved, path: 'octo/moved-x' });
  assert.deepEqual(await double.calls(), []);
});

test('a current path one Forges table located is unknown to another, which reads at the bound path', async context => {
  const moved = github('octo/moved', '8001');
  await ghDouble(context, { account: 'octo', repositories: [{ id: 8001, path: 'octo/moved-x' }] });
  await createForges().github.issues(moved, listQuery);
  assert.deepEqual(createForges().github.currentRepository(moved), moved);
});

test("a forge's description names it and declares its capabilities", () => {
  assert.deepEqual(createForges().github.description, {
    forge: { name: 'GitHub', cli: 'gh', installUrl: 'https://cli.github.com', loginCommand: 'gh auth login' },
    capabilities: {
      subIssues: true,
      blocking: true,
      requiredChecks: true,
      mergeQueue: true,
      mergeMethods: ['merge', 'squash', 'rebase'],
    },
  });
});
