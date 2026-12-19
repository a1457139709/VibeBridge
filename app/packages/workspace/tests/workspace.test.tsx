import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { AttentionState } from '../../agent-status/contract';
import { requireValue } from '../../kit/require-value';
import { panelTypeDefinitions, PanelType } from '../../panel-types/contract';
import { ShortcutAction } from '../../shortcuts/contract';
import { RunState } from '../../terminal/contract';
import { renderWorkspace, stubLayoutApis, t, type ShownPanel, type ShownProject } from './support/workspace';
import { nameIncluding, summaryEntryName } from './support/elements';

before(stubLayoutApis);
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window.HTMLElement.prototype, 'animate');
});

const title = (id: string) => `Session ${id}`;
const panel = (id: string): ShownPanel => ({
  id,
  type: PanelType.codex,
  run: { id, panelId: id, projectId: 'project', state: RunState.running, title: title(id) },
  status: AttentionState.done,
});
const project: ShownProject = {
  id: 'project',
  layout: { panel: 'resident' },
  residentPanels: [panel('resident')],
  ephemeralPanels: [panel('first-ephemeral'), panel('second-ephemeral')],
};

const inPlace = { transform: 'none', opacity: 1, transformOrigin: '0 0' };
const fadeFrames = [
  { transform: 'scale(1)', opacity: 1 },
  { transform: 'scale(.96)', opacity: 0.3 },
];

function recordAnimations(finished: (keyframes: Keyframe[]) => Promise<void>) {
  const started: { target: HTMLElement; keyframes: Keyframe[] }[] = [];
  Object.assign(window.HTMLElement.prototype, {
    animate(this: HTMLElement, keyframes: Keyframe[]) {
      started.push({ target: this, keyframes });
      return { finished: finished(keyframes), cancel() {} };
    },
    getAnimations: () => [],
  });
  return started;
}
const unfinished = () => new Promise<void>(() => {});

const card = (id: string) =>
  within(screen.getByRole('region', { name: t('panelTray') })).getByRole('button', {
    name: nameIncluding(title(id)),
  });
const revealedSegment = (id: string) =>
  within(requireValue(document.querySelector<HTMLElement>('.canvas'), 'the layout area')).getByRole('button', {
    name: t('panelTitle', { panelType: panelTypeDefinitions.codex.name, title: title(id) }),
  });
async function locateFromSummary(user: ReturnType<typeof renderWorkspace>['user'], id: string) {
  await user.click(screen.getByRole('button', { name: summaryEntryName(3, AttentionState.done) }));
  await user.click(
    within(screen.getByRole('dialog', { name: t(AttentionState.done) })).getByRole('button', {
      name: nameIncluding(title(id)),
    }),
  );
}

test('with no panels the next-panel and previous-panel shortcuts are not taken', () => {
  const { workspace } = renderWorkspace({
    project: { id: 'empty', layout: null, residentPanels: [], ephemeralPanels: [] },
  });
  const taken = [ShortcutAction.nextPanel, ShortcutAction.previousPanel].map(action =>
    requireValue(workspace.current, 'the workspace').runShortcut(action),
  );
  assert.deepEqual(taken, [false, false]);
});

test('locating a resident panel of the same project sends the expanded tray panel back into its card', async () => {
  const started = recordAnimations(unfinished);
  const { user, located } = renderWorkspace({ project });
  await user.click(card('first-ephemeral'));
  await user.click(revealedSegment('resident'));
  assert.deepEqual(located, ['resident']);
  const flight = started.at(-1);
  assert.equal(flight?.target.dataset.panelId, 'first-ephemeral');
  assert.deepEqual(flight?.keyframes[0], inPlace);
});

test('locating another tray panel fades the expanded tray panel out of the layout area', async () => {
  const started = recordAnimations(unfinished);
  const { user, located } = renderWorkspace({ project });
  await user.click(card('first-ephemeral'));
  await locateFromSummary(user, 'second-ephemeral');
  assert.deepEqual(located, ['second-ephemeral']);
  const fade = started.at(-1);
  assert.ok(fade?.target.classList.contains('canvas'));
  assert.deepEqual(fade?.keyframes, fadeFrames);
});

test('locating a panel while no panel fills the layout area starts no animation', async () => {
  const started = recordAnimations(unfinished);
  const { user, located } = renderWorkspace({ project });
  await locateFromSummary(user, 'resident');
  assert.deepEqual(located, ['resident']);
  assert.deepEqual(started, []);
});

test('a tray panel whose flight into its card fails for another reason than cancelling reports the failure', async () => {
  const failure = 'keyframes are invalid';
  recordAnimations(keyframes =>
    keyframes[0].transform === inPlace.transform ? Promise.reject(new TypeError(failure)) : unfinished(),
  );
  const { user, reported } = renderWorkspace({ project });
  await user.click(card('first-ephemeral'));
  await user.click(screen.getByRole('button', { name: t('collapsePanel') }));
  await waitFor(() => assert.deepEqual(reported, [failure]));
});
