import test from 'node:test';
import assert from 'node:assert/strict';
import type { DispatchRequest } from '../domain';
import { encodeMessage, toNestedMessage } from '#packages/localization/messages';
import { panelTypeDefinitions } from '#packages/panel-types/index';
import { createDispatchesFixture } from './support/dispatches';

type DispatchesFixture = Awaited<ReturnType<typeof createDispatchesFixture>>;

async function assertRefusedWithoutEffect(f: DispatchesFixture, request: DispatchRequest, message: string) {
  const originalPanels = [...f.project.panels];
  await assert.rejects(f.dispatches.dispatchIssue(f.project.id, request), { message });
  assert.deepEqual(f.project.panels, originalPanels, 'no panel is created');
  for (const { run } of originalPanels) assert.equal(f.runs.readInput(run.id), '', 'no text is delivered');
  assert.deepEqual(f.dispatches.buildDispatchRecordViews(f.project.id), []);
  assert.deepEqual((await f.reopenDispatches()).buildDispatchRecordViews(f.project.id), []);
}

for (const panelType of ['copilot', 'antigravity'] as const)
  test(`filling a new ${panelTypeDefinitions[panelType].name} panel, which supports only submitting, is refused without creating a panel or a record`, async context => {
    const f = await createDispatchesFixture(context);
    await assertRefusedWithoutEffect(
      f,
      { ...f.buildFillNewPanelRequest(), dispatchPanel: { kind: 'new', panelType } },
      encodeMessage('dispatchMethodUnsupported', {
        panelType: panelTypeDefinitions[panelType].name,
        method: toNestedMessage(encodeMessage('methodFill')),
        target: toNestedMessage(encodeMessage('dispatchToNewPanel')),
      }),
    );
  });

const unavailableCommandCases: {
  commandDescription: string;
  requestChange?: Partial<DispatchRequest>;
  arrange?: (f: DispatchesFixture) => void;
}[] = [
  { commandDescription: 'an unknown workflow', requestChange: { workflowId: 'unknown' } },
  { commandDescription: 'an unknown command', requestChange: { commandId: 'unknown' } },
  { commandDescription: 'a disabled workflow', arrange: f => f.disableWorkflow() },
];

const requestCases: { panelDescription: string; buildRequest: (f: DispatchesFixture) => DispatchRequest }[] = [
  { panelDescription: 'an existing panel', buildRequest: f => f.buildRequest(f.openPanel(f.project).id) },
  { panelDescription: 'a new panel', buildRequest: f => f.buildNewPanelRequest() },
];

for (const { commandDescription, requestChange, arrange } of unavailableCommandCases)
  for (const { panelDescription, buildRequest } of requestCases)
    test(`a dispatch of ${commandDescription} to ${panelDescription} is refused without creating a panel, delivering text or leaving a record`, async context => {
      const f = await createDispatchesFixture(context);
      arrange?.(f);
      await assertRefusedWithoutEffect(
        f,
        { ...buildRequest(f), ...requestChange },
        encodeMessage('dispatchCommandUnavailable'),
      );
    });
