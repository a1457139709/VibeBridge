import assert from 'node:assert/strict';
import test, { afterEach, mock } from 'node:test';
import { useState } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { Setup } from '../renderer';
import type { DirectoryInspection } from '../contract';
import { DefaultLayout } from '../../layout/contract';
import { deferred, provideWorkbench } from './support/workbench';
import { t } from './support/localization';
import { panelCounts } from './support/panel-counts';

afterEach(cleanup);

function renderChecks(paths: readonly string[]) {
  const checks = new Map(paths.map(path => [path, deferred<DirectoryInspection>()]));
  const inspectDirectory = mock.fn(
    (path: string) => checks.get(path)?.promise ?? Promise.reject(new Error(`Unexpected check of ${path}`)),
  );
  provideWorkbench({ inspectDirectory });
  const report = mock.fn();
  function Form() {
    const [draft, change] = useState({
      name: 'Project',
      directory: paths[0],
      total: 1,
      counts: panelCounts({ codex: 1 }),
    });
    return (
      <Setup
        draft={draft}
        changeDraft={change}
        cancel={() => {}}
        onSetupFinished={() => {}}
        openProject={() => {}}
        report={report}
        openLaunchCommands={() => {}}
        defaultLayout={DefaultLayout.auto}
      />
    );
  }
  const view = render(<Form />);
  const user = userEvent.setup();
  return {
    inspectDirectory,
    report,
    view,
    show: async (path: string) => {
      await user.clear(screen.getByRole('textbox', { name: t('localDirectory') }));
      if (path) await user.type(screen.getByRole('textbox', { name: t('localDirectory') }), path);
    },
    settle: (path: string, inspection: DirectoryInspection) => act(async () => checks.get(path)?.resolve(inspection)),
    fail: (path: string, failure: Error) => act(async () => checks.get(path)?.reject(failure)),
    requested: (count: number) => waitFor(() => assert.equal(inspectDirectory.mock.callCount(), count)),
    shows: (message: string) =>
      screen.queryByRole('textbox', { name: t('localDirectory'), description: shown => shown.startsWith(message) }),
  };
}

const missing: DirectoryInspection = { ok: false, problem: { kind: 'missing' } };
const duplicate: DirectoryInspection = {
  ok: false,
  problem: { kind: 'duplicate', projectId: 'other', projectName: 'Other' },
};
const duplicateMessage = t('duplicateCreate', { name: 'Other' });

test('a directory check result shows once its check settles', async () => {
  const checks = renderChecks(['/A']);
  await checks.requested(1);
  assert.ok(checks.shows(t('checkingDirectory')));
  await checks.settle('/A', missing);
  assert.ok(checks.shows(t('directoryInvalid')));
});

test("after the directory changes, the earlier directory's check result is no longer shown", async () => {
  const checks = renderChecks(['/A', '/B']);
  await checks.requested(1);
  await checks.settle('/A', missing);
  await checks.show('/B');
  assert.equal(checks.shows(t('directoryInvalid')), null);
  assert.ok(checks.shows(t('checkingDirectory')));
  await checks.requested(2);
  await checks.settle('/B', duplicate);
  assert.ok(checks.shows(duplicateMessage));
});

test('a check that settles after its directory changed is dropped', async () => {
  const checks = renderChecks(['/A', '/B']);
  await checks.requested(1);
  await checks.show('/B');
  await checks.settle('/A', missing);
  assert.equal(checks.shows(t('directoryInvalid')), null);
  await checks.requested(2);
  await checks.show('');
  await checks.settle('/B', duplicate);
  assert.equal(checks.shows(duplicateMessage), null);
  assert.equal(checks.shows(t('checkingDirectory')), null);
});

test('a failed check is reported and shown only while its directory is current', async () => {
  const checks = renderChecks(['/A', '/B']);
  await checks.requested(1);
  await checks.show('/B');
  await checks.requested(2);
  await checks.fail('/A', new Error('failed A'));
  assert.equal(checks.report.mock.callCount(), 0);
  assert.ok(checks.shows(t('checkingDirectory')));
  await checks.fail('/B', new Error('failed B'));
  assert.deepEqual(
    checks.report.mock.calls.map(call => call.arguments),
    [['failed B']],
  );
  assert.ok(checks.shows(t('directoryInvalid')));
});

test('a check is cancelled once its directory changes or the view leaves, and a failure it then gives is dropped', async () => {
  const checks = renderChecks(['/A', '/B']);
  await checks.show('/B');
  await checks.requested(1);
  assert.deepEqual(checks.inspectDirectory.mock.calls[0].arguments, ['/B']);
  checks.view.unmount();
  await checks.fail('/B', new Error('failed B'));
  assert.equal(checks.report.mock.callCount(), 0);
});
