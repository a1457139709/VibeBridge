import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { encodeReference } from '#packages/localization/messages';
import { createProjectsFixture, summarizeProjects } from './support/projects';

async function openProjectsWithRecords(context: TestContext) {
  const fixture = await createProjectsFixture(context);
  const first = await fixture.createProject('first');
  const second = await fixture.createProject('second');
  return { ...fixture, first, second };
}
type ProjectsWithRecords = Awaited<ReturnType<typeof openProjectsWithRecords>>;

const invalidNames = ['', '  ', 'line\nbreak', 'bad\u001bname', 'separated\u2028name'];

test('a created project takes the trimmed name and real directory, becomes the active one once applied, and returns after reopening', async context => {
  const f = await createProjectsFixture(context);
  assert.deepEqual(summarizeProjects(f.projects), { records: [], activeProjectId: null });
  const existing = await f.createProject('existing');
  const directory = await f.makeDirectory('added');
  await symlink(directory, join(f.root, 'alias'));
  const creation = await f.projects.prepareCreation({ name: ' Added ', directory: join(f.root, 'alias') });
  assert.deepEqual(summarizeProjects(f.projects), { records: [existing], activeProjectId: existing.id });
  await f.commitWrite(creation);
  const added = { id: creation.projectId, name: 'Added', directory };
  for (const projects of [f.projects, await f.reopenProjects()])
    assert.deepEqual(summarizeProjects(projects), { records: [existing, added], activeProjectId: added.id });
});

test('a creation with an invalid name or an unusable directory is refused with its reason', async context => {
  const f = await createProjectsFixture(context);
  const existing = await f.createProject('existing');
  const directory = await f.makeDirectory('free');
  const file = join(f.root, 'file');
  await writeFile(file, 'not a directory');
  for (const name of invalidNames)
    await assert.rejects(f.projects.prepareCreation({ name, directory }), /nameRequired|nameControls/);
  for (const unusable of ['', file, join(f.root, 'missing')])
    await assert.rejects(f.projects.prepareCreation({ name: 'Invalid', directory: unusable }), {
      message: encodeReference({ id: 'directoryInvalid' }),
    });
  await assert.rejects(f.projects.prepareCreation({ name: 'Duplicate', directory: existing.directory }), {
    message: encodeReference({ id: 'duplicateCreate', values: { name: 'existing' } }),
  });
});

test('directory inspection names the real directory or says why it cannot hold a project', async context => {
  const f = await createProjectsFixture(context);
  const used = await f.createProject('used');
  const free = await f.makeDirectory('free');
  const file = join(f.root, 'file');
  await writeFile(file, 'not a directory');
  await symlink(free, join(f.root, 'alias'));

  assert.deepEqual(await f.projects.inspectDirectory(join(f.root, 'alias')), {
    ok: true,
    directory: free,
    name: 'free',
  });
  assert.deepEqual(await f.projects.inspectDirectory(join(f.root, 'missing')), {
    ok: false,
    problem: { kind: 'missing' },
  });
  assert.deepEqual(await f.projects.inspectDirectory(file), { ok: false, problem: { kind: 'notDirectory' } });
  assert.deepEqual(await f.projects.inspectDirectory(`${used.directory}/.`), {
    ok: false,
    problem: { kind: 'duplicate', projectId: used.id, projectName: 'used' },
  });
});

test('an edit saves the trimmed name and the real directory, and says whether the directory changed', async context => {
  const f = await createProjectsFixture(context);
  const { id, directory } = await f.createProject('original');
  const other = await f.createProject('other');
  const target = await f.makeDirectory('target');
  const alias = join(f.root, 'alias');
  await symlink(target, alias);
  assert.deepEqual(await f.projects.saveEdit(id, { name: ' Renamed ', directory }), {
    saved: true,
    directoryChanged: false,
  });
  assert.deepEqual(f.projects.requireProject(id), { id, name: 'Renamed', directory });
  assert.deepEqual(await f.projects.saveEdit(id, { name: 'Moved', directory: alias }), {
    saved: true,
    directoryChanged: true,
  });
  for (const projects of [f.projects, await f.reopenProjects()])
    assert.deepEqual(summarizeProjects(projects), {
      records: [{ id, name: 'Moved', directory: target }, other],
      activeProjectId: other.id,
    });
});

test('an edit that changes neither the name nor the real directory writes nothing', async context => {
  const f = await createProjectsFixture(context);
  const project = await f.createProject('unchanged');
  const alias = join(f.root, 'alias');
  await symlink(project.directory, alias);
  await f.refuseSaves('projects');
  assert.deepEqual(await f.projects.saveEdit(project.id, { name: ' unchanged ', directory: alias }), {
    saved: false,
    directoryChanged: false,
  });
  assert.deepEqual(f.projects.records, [project]);
});

test('an edit with an invalid name or an unusable directory is refused with its reason and changes nothing', async context => {
  const f = await createProjectsFixture(context);
  const project = await f.createProject('kept');
  const other = await f.createProject('other');
  const file = join(f.root, 'file');
  await writeFile(file, 'not a directory');
  for (const name of invalidNames)
    await assert.rejects(
      f.projects.saveEdit(project.id, { name, directory: project.directory }),
      /nameRequired|nameControls/,
    );
  for (const directory of ['', file, join(f.root, 'missing')])
    await assert.rejects(f.projects.saveEdit(project.id, { name: 'Invalid', directory }), {
      message: encodeReference({ id: 'directoryInvalid' }),
    });
  await assert.rejects(f.projects.saveEdit(project.id, { name: 'Invalid', directory: other.directory }), {
    message: encodeReference({ id: 'duplicateEdit', values: { name: 'other' } }),
  });
  for (const projects of [f.projects, await f.reopenProjects()]) assert.deepEqual(projects.records, [project, other]);
});

test('the saved active project returns after reopening', async context => {
  const f = await createProjectsFixture(context);
  const first = await f.createProject('first');
  await f.createProject('second');
  await f.projects.saveActiveProject(first.id);
  for (const projects of [f.projects, await f.reopenProjects()]) assert.equal(projects.activeProjectId, first.id);
});

test('deleting the active project takes effect once applied and chooses the next project, then the previous one, then none', async context => {
  const f = await createProjectsFixture(context);
  const first = await f.createProject('first');
  const middle = await f.createProject('middle');
  const last = await f.createProject('last');
  await f.projects.saveActiveProject(middle.id);
  const deletion = f.projects.prepareDeletion(middle.id);
  assert.deepEqual(summarizeProjects(f.projects), { records: [first, middle, last], activeProjectId: middle.id });
  await f.commitWrite(deletion);
  assert.throws(() => f.projects.requireProject(middle.id), /projectMissing/);
  for (const projects of [f.projects, await f.reopenProjects()])
    assert.deepEqual(summarizeProjects(projects), { records: [first, last], activeProjectId: last.id });
  await f.commitWrite(f.projects.prepareDeletion(last.id));
  assert.deepEqual(summarizeProjects(f.projects), { records: [first], activeProjectId: first.id });
  await f.commitWrite(f.projects.prepareDeletion(first.id));
  for (const projects of [f.projects, await f.reopenProjects()])
    assert.deepEqual(summarizeProjects(projects), { records: [], activeProjectId: null });
});

test('deleting another project keeps the active one and frees the directory for a new project', async context => {
  const f = await createProjectsFixture(context);
  const deleted = await f.createProject('deleted');
  const active = await f.createProject('active');
  await f.commitWrite(f.projects.prepareDeletion(deleted.id));
  assert.deepEqual(summarizeProjects(f.projects), { records: [active], activeProjectId: active.id });
  const recreation = await f.projects.prepareCreation({ name: 'deleted', directory: deleted.directory });
  assert.notEqual(recreation.projectId, deleted.id);
});

for (const [change, table, attemptChange] of [
  [
    'creating a project',
    'workspace',
    async f =>
      f.commitWrite(await f.projects.prepareCreation({ name: 'Added', directory: await f.makeDirectory('added') })),
  ],
  [
    'editing a project',
    'projects',
    async f => f.projects.saveEdit(f.first.id, { name: 'Unsaved', directory: await f.makeDirectory('target') }),
  ],
  ['activating a project', 'workspace', f => f.projects.saveActiveProject(f.first.id)],
  ['deleting a project', 'workspace', f => f.commitWrite(f.projects.prepareDeletion(f.second.id))],
] satisfies [string, 'projects' | 'workspace', (f: ProjectsWithRecords) => Promise<unknown>][])
  test(`${change} changes no record and no active project when it cannot be written`, async context => {
    const f = await openProjectsWithRecords(context);
    const before = summarizeProjects(f.projects);
    await f.refuseSaves(table);
    await assert.rejects(attemptChange(f), /projectStorageFailed.*save refused/);
    assert.deepEqual(summarizeProjects(f.projects), before);
    assert.deepEqual(summarizeProjects(await f.reopenProjects()), before);
  });
