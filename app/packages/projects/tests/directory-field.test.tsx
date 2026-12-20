import assert from 'node:assert/strict';
import test, { afterEach, mock } from 'node:test';
import { useState } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { Setup, type NavigationProject } from '../renderer';
import { type DirectoryInspection, type DirectoryProblem } from '../contract';
import { DefaultLayout } from '../../layout/contract';
import { deferred, provideWorkbench } from './support/workbench';
import { buildNavigationSnapshot, renderNavigation, testForge } from './support/navigation';
import { t } from './support/localization';
import { panelCounts } from './support/panel-counts';

afterEach(cleanup);

const resolved: DirectoryInspection = { ok: true, directory: '/real/moved', name: 'moved' };

function renderSetup(directory: string) {
  function Form() {
    const [draft, change] = useState({ name: 'Project', directory, total: 1, counts: panelCounts({ codex: 1 }) });
    return (
      <Setup
        draft={draft}
        changeDraft={change}
        cancel={() => {}}
        onSetupFinished={() => {}}
        openProject={() => {}}
        report={() => {}}
        openLaunchCommands={() => {}}
        defaultLayout={DefaultLayout.auto}
      />
    );
  }
  render(<Form />);
  return userEvent.setup();
}

const directoryField = () => screen.getByRole('textbox', { name: t('localDirectory') });
const describedDirectory = (message: string) =>
  screen.queryByRole('textbox', { name: t('localDirectory'), description: shown => shown.startsWith(message) });
const create = () => screen.getByRole<HTMLButtonElement>('button', { name: t('createAndStart') });

test('an empty directory cannot be saved and shows that it is required once touched', async () => {
  provideWorkbench({});
  const user = renderSetup('');
  assert.equal(describedDirectory(t('directoryRequired')), null);
  assert.equal(create().disabled, true);
  await user.click(directoryField());
  await user.tab();
  assert.ok(describedDirectory(t('directoryRequired')));
  assert.equal(create().disabled, true);
});

test('a directory is checking until a check of that same input settles', async () => {
  const earlier = deferred<DirectoryInspection>();
  const typed = deferred<DirectoryInspection>();
  const checks = new Map([
    ['/earlier', earlier.promise],
    ['/typed', typed.promise],
  ]);
  provideWorkbench({
    inspectDirectory: path => checks.get(path) ?? Promise.reject(new Error(`Unexpected check of ${path}`)),
  });
  const user = renderSetup('/earlier');
  assert.ok(describedDirectory(t('checkingDirectory')));
  await user.clear(directoryField());
  await user.type(directoryField(), '/typed');
  await act(async () => earlier.resolve(resolved));
  assert.ok(describedDirectory(t('checkingDirectory')));
  assert.equal(create().disabled, true);
});

const problems: [DirectoryProblem, string][] = [
  [{ kind: 'missing' }, t('directoryInvalid')],
  [{ kind: 'notDirectory' }, t('directoryInvalid')],
  [{ kind: 'duplicate', projectId: 'other', projectName: 'Other' }, t('duplicateCreate', { name: 'Other' })],
];
for (const [problem, message] of problems)
  test(`a settled ${problem.kind} problem blocks saving and is shown`, async () => {
    provideWorkbench({ inspectDirectory: async () => ({ ok: false, problem }) });
    renderSetup('/typed');
    await waitFor(() => assert.ok(describedDirectory(message)));
    assert.equal(create().disabled, true);
  });

test('a failed check blocks saving and is shown', async () => {
  provideWorkbench({
    inspectDirectory: async () => {
      throw new Error('check failed');
    },
  });
  renderSetup('/typed');
  await waitFor(() => assert.ok(describedDirectory(t('directoryInvalid'))));
  assert.equal(create().disabled, true);
});

test('a usable directory for a new project can be saved, sending the directory as typed', async () => {
  const createProject = mock.fn(() => new Promise<never>(() => {}));
  provideWorkbench({ inspectDirectory: async () => resolved, createProject });
  const user = renderSetup('/link');
  await waitFor(() => assert.equal(create().disabled, false));
  assert.equal(describedDirectory(t('checkingDirectory')), null);
  await user.click(create());
  await waitFor(() => assert.equal(createProject.mock.callCount(), 1));
  assert.deepEqual(createProject.mock.calls[0].arguments, [
    { name: 'Project', directory: '/link', total: 1, counts: panelCounts({ codex: 1 }) },
  ]);
});

const edited: NavigationProject = {
  id: 'edited',
  name: 'Edited',
  directory: '/real/original',
  residentPanels: [],
  ephemeralPanels: [],
  repository: null,
  forge: testForge,
};

async function openEditor(inspectDirectory: (path: string) => Promise<DirectoryInspection>) {
  provideWorkbench({ inspectDirectory });
  const { user } = renderNavigation(buildNavigationSnapshot([edited]));
  await user.click(screen.getByRole('button', { name: t('projectMenu', { name: edited.name }) }));
  await user.click(screen.getByRole('menuitem', { name: t('editProject') }));
  return user;
}

test("an edited project's own directory is unchanged, whether unchecked or found as its own duplicate", async () => {
  const user = await openEditor(async () => ({
    ok: false,
    problem: { kind: 'duplicate', projectId: 'edited', projectName: 'Edited' },
  }));
  assert.equal(screen.queryByRole('region', { name: t('afterSave') }), null);
  assert.equal(directoryField().getAttribute('aria-invalid'), 'false');
  await user.clear(directoryField());
  await user.type(directoryField(), '/alias');
  await waitFor(() =>
    assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: t('saveChanges') }).disabled, false),
  );
  assert.equal(screen.queryByRole('region', { name: t('afterSave') }), null);
  assert.equal(directoryField().getAttribute('aria-invalid'), 'false');
});

test('an edited project moved to another usable directory is changed', async () => {
  const user = await openEditor(async () => resolved);
  await user.clear(directoryField());
  await user.type(directoryField(), '/moved');
  const impact = await screen.findByRole('region', { name: t('afterSave') });
  assert.ok(impact.textContent?.includes('/real/original → /real/moved'));
});
