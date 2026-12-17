import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach, before, beforeEach } from 'node:test';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { App } from '../../app/renderer/Workbench';
import { buildDefaultSettings } from '../../app/shared/settings/settings';
import { type Layout, type PanelView, type Snapshot, type WorkbenchEvent } from '../../app/shared/model';
import { panelTypeDefinitions } from '../../app/shared/panel-types';
import { provideWorkbench } from './support/workbench';
import { testForgeView } from './support/forge';
import { t } from './support/localization';
import { expandedCards, tray } from './support/panel-tray';
import { selectElement } from './support/elements';
import { nameIncluding } from './support/accessible-names';
import { requireValue } from '../../app/renderer/common/required';

const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;

afterEach(cleanup);
beforeEach(() => frames.clear());
before(() => {
  for (const name of ['ResizeObserver', 'IntersectionObserver'] as const) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    });
  }
  const matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  const requestAnimationFrame = (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  };
  const cancelAnimationFrame = (id: number) => {
    frames.delete(id);
  };
  for (const target of [globalThis, window])
    Object.assign(target, { matchMedia, requestAnimationFrame, cancelAnimationFrame });
  window.HTMLElement.prototype.checkVisibility = () => true;
  for (const size of ['clientWidth', 'clientHeight']) {
    Object.defineProperty(window.HTMLElement.prototype, size, { configurable: true, get: () => 100 });
  }
});

const settle = async () => {
  for (let round = 0; frames.size; round++) {
    assert.ok(round < 50, 'frames keep requesting frames');
    await act(async () => {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(0);
    });
  }
};

const title = (id: string) => `Session ${id}`;

const panel = (id: string): PanelView => ({
  id,
  type: 'codex',
  run: { id: `run-${id}`, panelId: id, projectId: 'project', state: 'running', title: title(id) },
  status: 'done',
});

const stackedOnTheRight: Layout = {
  axis: 'row',
  ratio: 0.5,
  first: { panel: 'left' },
  second: { axis: 'column', ratio: 0.5, first: { panel: 'upper-right' }, second: { panel: 'lower-right' } },
};

async function renderWorkbench(layout = stackedOnTheRight, residents = ['left', 'upper-right', 'lower-right']) {
  const savedLayouts: (Layout | null)[] = [];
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
        name: 'Expanded project',
        directory: '/work/expanded',
        layout,
        residentPanels: residents.map(panel),
        ephemeralPanels: [panel('ephemeral')],
        repository: null,
        ...testForgeView,
      },
    ],
  };
  const listeners = new Set<(event: WorkbenchEvent) => void>();
  const publish = () =>
    act(() => {
      for (const listener of listeners) listener({ kind: 'snapshot', snapshot: structuredClone(snapshot) });
    });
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
    saveLayout: async (...request) => {
      savedLayouts.push(request[1]);
    },
    closePanel: async (projectId, panelId) => {
      const project = snapshot.projects.find(item => item.id === projectId);
      if (project) project.ephemeralPanels = project.ephemeralPanels.filter(item => item.id !== panelId);
      publish();
    },
  });
  render(<App />);
  await screen.findByRole('region', { name: t('panelTray') });
  await settle();
  return Object.assign(userEvent.setup(), {
    snapshot,
    savedLayouts,
    focused: () =>
      document.activeElement?.classList.contains('xterm-helper-textarea')
        ? document.activeElement.closest<HTMLElement>('[data-panel-id]')?.dataset.panelId
        : undefined,
    publish,
  });
}

const card = (id: string) => within(tray()).getByRole('button', { name: nameIncluding(title(id)) });
const segmentName = (id: string) => t('panelTitle', { panelType: panelTypeDefinitions.codex.name, title: title(id) });
const canvas = () => selectElement('.canvas');
const segment = (id: string) => within(canvas()).getByRole('button', { name: segmentName(id) });
const segments = () =>
  ['left', 'upper-right', 'lower-right', 'only'].filter(
    id => within(canvas()).queryAllByRole('button', { name: segmentName(id) }).length,
  );
const residentHeader = (id: string) => selectElement(`.canvas [data-panel-id="${id}"] .panel-header`);

test('an expanded tray panel reveals one segment for each resident panel in the top row', async () => {
  const user = await renderWorkbench();
  assert.deepEqual(segments(), []);
  await user.click(card('ephemeral'));
  assert.deepEqual(segments(), ['left', 'upper-right']);
});

test('a single resident panel still shows its revealed title bar', async () => {
  const user = await renderWorkbench({ panel: 'only' }, ['only']);
  await user.click(card('ephemeral'));
  assert.deepEqual(segments(), ['only']);
});

test('a temporarily maximized resident panel is the only revealed segment', async () => {
  const user = await renderWorkbench();
  await user.click(
    within(selectElement('.canvas [data-panel-id="lower-right"] .panel-actions')).getByRole('button', {
      name: t('enlargePanel'),
    }),
  );
  await user.click(card('ephemeral'));
  assert.deepEqual(segments(), ['lower-right']);
});

test('clicking a revealed segment collapses the expanded tray panel and focuses that resident panel', async () => {
  const user = await renderWorkbench();
  await user.click(card('ephemeral'));
  await user.click(segment('upper-right'));
  await settle();
  assert.deepEqual(expandedCards(), []);
  assert.deepEqual(segments(), []);
  assert.equal(user.focused(), 'upper-right');
});

test('expanding a tray panel gives it keyboard focus', async () => {
  const user = await renderWorkbench();
  await user.click(residentHeader('lower-right'));
  assert.equal(user.focused(), 'lower-right');
  await user.click(card('ephemeral'));
  await settle();
  assert.equal(user.focused(), 'ephemeral');
});

test('collapsing returns keyboard focus to the resident panel focused before expanding', async () => {
  const user = await renderWorkbench();
  await user.click(residentHeader('lower-right'));
  await user.click(card('ephemeral'));
  await user.click(screen.getByRole('button', { name: t('collapsePanel') }));
  await settle();
  assert.deepEqual(expandedCards(), []);
  assert.equal(user.focused(), 'lower-right');
});

test('an expanded tray panel that leaves the tray collapses and returns focus to the resident panel', async () => {
  const user = await renderWorkbench();
  await user.click(residentHeader('lower-right'));
  await user.click(card('ephemeral'));
  await settle();
  user.snapshot.projects[0].ephemeralPanels = [];
  await user.publish();
  await settle();
  assert.equal(screen.queryByRole('button', { name: t('collapsePanel') }), null);
  assert.deepEqual(segments(), []);
  assert.equal(user.focused(), 'lower-right');
});

test('closing the expanded tray panel returns keyboard focus to the resident panel focused before expanding', async () => {
  const user = await renderWorkbench();
  await user.click(residentHeader('lower-right'));
  await user.click(card('ephemeral'));
  await settle();
  await user.click(
    within(selectElement('.canvas [data-panel-id="ephemeral"] .panel-actions')).getByRole('button', {
      name: t('closePanel'),
    }),
  );
  await settle();
  assert.equal(screen.queryByRole('button', { name: t('collapsePanel') }), null);
  assert.equal(user.focused(), 'lower-right');
});

test("when the expanded tray panel's run exits, keyboard focus returns to the resident panel focused before expanding", async () => {
  const user = await renderWorkbench();
  await user.click(residentHeader('lower-right'));
  await user.click(card('ephemeral'));
  await settle();
  const [project] = user.snapshot.projects;
  const [expanded] = project.ephemeralPanels;
  expanded.run = { ...requireValue(expanded.run, 'the expanded run'), state: 'stopped' };
  await user.publish();
  await settle();
  project.ephemeralPanels = [];
  await user.publish();
  await settle();
  assert.equal(screen.queryByRole('button', { name: t('collapsePanel') }), null);
  assert.equal(user.focused(), 'lower-right');
});

test('the resident layout stays mounted and in place while a tray panel is expanded', async () => {
  const user = await renderWorkbench();
  const slots = ['left', 'upper-right', 'lower-right'].map(id => selectElement(`.canvas [data-panel-id="${id}"]`));
  const boxes = slots.map(slot => slot.getAttribute('style'));
  await user.click(card('ephemeral'));
  for (const [index, id] of ['left', 'upper-right', 'lower-right'].entries()) {
    const slot = selectElement(`.canvas [data-panel-id="${id}"]`);
    assert.equal(slot, slots[index]);
    assert.equal(slot.getAttribute('style'), boxes[index]);
  }
  assert.deepEqual(user.savedLayouts, []);
});
