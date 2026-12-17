import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { App } from '../../app/renderer/Workbench';
import { t } from './support/localization';
import { buildDefaultSettings } from '../../app/shared/settings/settings';
import type { PanelPlacement, Snapshot } from '../../app/shared/model';
import type { WorkbenchEvent } from '../../app/shared/model';
import { deferred, provideWorkbench } from './support/workbench';
import { testForgeView } from './support/forge';
import { stubLayoutApis } from './support/no-layout';
import { requireValue } from '../../app/renderer/common/required';
import { selectElement } from './support/elements';
import { nameIncluding } from './support/accessible-names';

afterEach(cleanup);

const ephemeralTitle = 'Session ephemeral';
before(() => {
  stubLayoutApis();
  Object.assign(globalThis, { getComputedStyle: window.getComputedStyle.bind(window) });
  const area = new window.DOMRect(0, 0, 800, 600);
  Object.assign(window.HTMLElement.prototype, {
    checkVisibility: () => true,
    getBoundingClientRect: () => area,
    getClientRects: () => [area],
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture: () => false,
  });
});

function renderWorkbench(resident = false) {
  const placed = deferred<void>();
  const requests: [string, PanelPlacement][] = [];
  const moved: [string, string][] = [];
  const listeners = new Set<(event: WorkbenchEvent) => void>();
  const snapshot: Snapshot = {
    navigation: { visible: true, width: 212 },
    forgeSidebar: { visible: false, width: 380 },
    activeProjectId: 'project',
    settings: buildDefaultSettings(),
    settingsConflicts: [],
    startupTheme: 'light',
    resolvedTheme: 'light',
    errors: [],
    projects: [
      {
        id: 'project',
        name: 'Placement',
        directory: '/work/placement',
        layout: resident ? { panel: 'resident' } : null,
        residentPanels: resident
          ? [
              {
                id: 'resident',
                type: 'claude',
                run: {
                  id: 'run-resident',
                  panelId: 'resident',
                  projectId: 'project',
                  state: 'starting',
                  title: 'Session resident',
                },
              },
            ]
          : [],
        ephemeralPanels: [
          {
            id: 'ephemeral',
            type: 'codex',
            run: {
              id: 'run-ephemeral',
              panelId: 'ephemeral',
              projectId: 'project',
              state: 'starting',
              title: ephemeralTitle,
            },
          },
        ],
        repository: null,
        ...testForgeView,
      },
    ],
  };
  provideWorkbench({
    fetchSnapshot: async () => structuredClone(snapshot),
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reportRendererReady: async () => {},
    activateProject: async () => {},
    saveSidebar: async () => {},
    saveLayout: async () => {},
    placeInLayout: (...request) => {
      requests.push(request);
      return placed.promise;
    },
    moveToTray: async (...request) => {
      moved.push(request);
      const [project] = snapshot.projects;
      const panel = requireValue(
        project.residentPanels.find(item => item.id === request[1]),
        'the placed panel',
      );
      Object.assign(project, {
        layout: null,
        residentPanels: project.residentPanels.filter(item => item !== panel),
        ephemeralPanels: [...project.ephemeralPanels, panel],
      });
    },
  });
  render(<App />);
  const publish = () =>
    act(async () => {
      for (const listener of listeners) listener({ kind: 'snapshot', snapshot: structuredClone(snapshot) });
    });
  return { user: userEvent.setup(), placed, requests, moved, publish };
}

function drag(handle: HTMLElement) {
  fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 300, clientY: 300 });
  fireEvent.pointerUp(handle, { pointerId: 1, clientX: 300, clientY: 300 });
}

test('a rejected placement leaves the expanded tray panel expanded', async () => {
  const { user, placed, requests } = renderWorkbench();
  const tray = await screen.findByRole('region', { name: t('panelTray') });
  const card = within(tray).getByRole('button', { name: nameIncluding(ephemeralTitle) });
  await user.click(card);
  assert.ok(screen.getByRole('button', { name: t('collapsePanel') }));

  drag(card);
  assert.deepEqual(requests, [['project', { panelId: 'ephemeral', layout: { panel: 'ephemeral' } }]]);
  await act(async () => {
    placed.reject(new Error('The layout does not match.'));
    await assert.rejects(placed.promise);
  });
  assert.equal(card.getAttribute('aria-pressed'), 'true');
  assert.ok(screen.getByRole('button', { name: t('collapsePanel') }));
});

test("a resident panel's move-to-tray action moves it to the tray without expanding it", async () => {
  const { user, moved } = renderWorkbench(true);
  await screen.findByRole('region', { name: t('panelTray') });
  const header = selectElement('.canvas [data-panel-id="resident"] .panel-actions');
  const actions = within(header).getAllByRole('button');
  assert.deepEqual(
    actions.map(action => action.getAttribute('aria-label')),
    [t('moveToTray'), t('enlargePanel'), t('closePanel')],
  );
  await user.click(actions[0]);
  assert.deepEqual(moved, [['project', 'resident']]);
  assert.equal(screen.queryByRole('button', { name: t('collapsePanel') }), null);
});

test('moving the maximized resident panel to the tray leaves it collapsed in the tray', async () => {
  const { user, moved, publish } = renderWorkbench(true);
  await screen.findByRole('region', { name: t('panelTray') });
  const actions = () => selectElement('.canvas [data-panel-id="resident"] .panel-actions');
  await user.click(within(actions()).getByRole('button', { name: t('enlargePanel') }));
  await user.click(within(actions()).getByRole('button', { name: t('moveToTray') }));
  assert.deepEqual(moved, [['project', 'resident']]);
  await publish();
  const tray = screen.getByRole('region', { name: t('panelTray') });
  assert.deepEqual(
    within(tray)
      .getAllByRole('button')
      .map(card => card.getAttribute('aria-pressed')),
    ['false', 'false'],
  );
  assert.equal(screen.queryByRole('button', { name: t('collapsePanel') }), null);
});

function recordAnimations(reducedMotion: boolean) {
  const started: {
    target: Element;
    keyframes: Keyframe[];
    options: KeyframeAnimationOptions;
    finish(): void;
    abort(): void;
  }[] = [];
  const slot = new window.DOMRect(0, 0, 800, 600),
    card = new window.DOMRect(8, 566, 200, 30);
  Object.assign(window.HTMLElement.prototype, {
    getBoundingClientRect(this: HTMLElement) {
      return this.matches('.tray-card') ? card : slot;
    },
    animate(this: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      const finished = deferred<void>();
      started.push({
        target: this,
        keyframes,
        options,
        finish: () => finished.resolve(),
        abort: () => finished.reject(new window.DOMException('cancelled', 'AbortError')),
      });
      return { finished: finished.promise, cancel() {} };
    },
  });
  const matchMedia = (query: string) => ({
    matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
    addEventListener() {},
    removeEventListener() {},
  });
  Object.assign(globalThis, { matchMedia });
  Object.assign(window, { matchMedia });
  return started;
}
afterEach(() => {
  Reflect.deleteProperty(window.HTMLElement.prototype, 'animate');
  const area = new window.DOMRect(0, 0, 800, 600);
  Object.assign(window.HTMLElement.prototype, { getBoundingClientRect: () => area });
  stubLayoutApis();
});

const toCard = { transform: 'translate(8px, 566px) scale(0.25, 0.05)', opacity: 0.35, transformOrigin: '0 0' },
  inPlace = { transform: 'none', opacity: 1, transformOrigin: '0 0' };

test('an expanded tray panel grows from its card, and collapsing it flies it back into the card, which then flashes', async () => {
  const started = recordAnimations(false);
  const { user } = renderWorkbench();
  const tray = await screen.findByRole('region', { name: t('panelTray') });
  const card = within(tray).getByRole('button', { name: nameIncluding(ephemeralTitle) });
  const slot = () => document.querySelector('.canvas [data-panel-id="ephemeral"]');
  await user.click(card);
  assert.deepEqual(
    started.map(({ target, keyframes, options }) => [target.getAttribute('data-panel-id'), keyframes, options]),
    [['ephemeral', [toCard, inPlace], { duration: 260, easing: 'cubic-bezier(.2,0,.2,1)' }]],
  );

  await user.click(screen.getByRole('button', { name: t('collapsePanel') }));
  assert.equal(started.length, 2);
  assert.deepEqual(
    [started[1].target.getAttribute('data-panel-id'), started[1].keyframes, started[1].options],
    ['ephemeral', [inPlace, toCard], { duration: 260, easing: 'cubic-bezier(.4,0,.7,1)', fill: 'forwards' }],
  );
  assert.equal(card.getAttribute('aria-pressed'), 'true', 'the panel stays expanded while it flies');
  await act(async () => started[1].finish());
  await waitFor(() => assert.equal(card.getAttribute('aria-pressed'), 'false'));
  assert.equal(slot(), null);
  assert.ok(card.classList.contains('landed'), 'the card flashes once the panel lands');
  fireEvent.animationEnd(card);
  assert.ok(!card.classList.contains('landed'));
});

test('a tray panel whose flight into its card is cancelled still collapses into the tray', async () => {
  const started = recordAnimations(false);
  const { user } = renderWorkbench();
  const tray = await screen.findByRole('region', { name: t('panelTray') });
  const card = within(tray).getByRole('button', { name: nameIncluding(ephemeralTitle) });
  await user.click(card);
  await user.click(screen.getByRole('button', { name: t('collapsePanel') }));
  assert.equal(started.length, 2);
  await act(async () => started[1].abort());
  await waitFor(() => assert.equal(card.getAttribute('aria-pressed'), 'false'));
  assert.equal(document.querySelector('.canvas [data-panel-id="ephemeral"]'), null);
});

test('with reduced motion the tray panel expands and collapses at once', async () => {
  recordAnimations(true);
  const { user } = renderWorkbench();
  const tray = await screen.findByRole('region', { name: t('panelTray') });
  const card = within(tray).getByRole('button', { name: nameIncluding(ephemeralTitle) });
  await user.click(card);
  await user.click(screen.getByRole('button', { name: t('collapsePanel') }));
  await waitFor(() => assert.equal(card.getAttribute('aria-pressed'), 'false'));
  assert.equal(document.querySelector('.canvas [data-panel-id="ephemeral"]'), null);
});
