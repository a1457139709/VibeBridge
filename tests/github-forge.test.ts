import test from 'node:test';
import assert from 'node:assert/strict';
import { GithubFailure, settled } from '../app/main/forge/github/client';
import { createGithub } from '../app/main/forge/github/forge';
import type { ListQuery, RepositoryReference } from '../app/shared/forge/forge';
import { ghDouble } from './support/gh-double';

const listQuery: ListQuery = { filter: { search: '', state: 'open', labels: [] }, cursor: null };
const moved: RepositoryReference = { forge: 'github', host: 'github.com', id: '8001', path: 'octo/moved' };
const notFound = () => Promise.reject(new GithubFailure('inaccessible', 'HTTP 404'));

test('a call that fails with an error the adapter does not recognise rejects instead of returning a failure', async () => {
  const unrecognised = new Error('Unexpected token < in JSON');
  await assert.rejects(
    settled('github.com', () => Promise.reject(unrecognised)),
    unrecognised,
  );
});

test('an inaccessible failure names the account gh is signed in as', async context => {
  await ghDouble(context, { account: 'octo', repositories: [] });
  assert.deepEqual(await settled('github.com', notFound), {
    ok: false,
    error: { kind: 'inaccessible', detail: 'HTTP 404', account: 'octo' },
  });
});

test('an inaccessible failure whose account gh cannot name carries no account', async context => {
  await ghDouble(context, {
    account: 'octo',
    repositories: [],
    failure: { code: 4, stderr: 'To get started with GitHub CLI, please run:  gh auth login\n' },
  });
  assert.deepEqual(await settled('github.com', notFound), {
    ok: false,
    error: { kind: 'inaccessible', detail: 'HTTP 404', account: null },
  });
});

test("a repository's current path in memory is known once a read located it, asking gh nothing more", async context => {
  const double = await ghDouble(context, { account: 'octo', repositories: [{ id: 8001, path: 'octo/moved-x' }] });
  const github = createGithub();
  assert.deepEqual(github.currentRepository(moved), moved, 'the bound path stands before a read');
  assert.ok((await github.issues(moved, listQuery)).ok);
  await double.calls();
  assert.deepEqual(github.currentRepository(moved), { ...moved, path: 'octo/moved-x' });
  assert.deepEqual(await double.calls(), []);
});

test('a current path one adapter located is unknown to another adapter, which reads at the bound path', async context => {
  await ghDouble(context, { account: 'octo', repositories: [{ id: 8001, path: 'octo/moved-x' }] });
  assert.ok((await createGithub().issues(moved, listQuery)).ok);
  assert.deepEqual(createGithub().currentRepository(moved), moved);
});
