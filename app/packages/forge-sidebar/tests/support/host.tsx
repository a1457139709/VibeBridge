import { useEffect, useState } from 'react';
import { render } from '@testing-library/react';
import { fromPartial } from '@total-typescript/shoehorn';
import { Localization } from '../../../localization/renderer';
import { Language } from '../../../localization/localization';
import { Notices, useNotices } from '../../../ui/notices';
import { buildDefaultShortcuts, type Shortcuts } from '../../../shortcuts/contract';
import {
  buildDefaultCoexistenceSettings,
  type CoexistenceSettings,
  type SidebarPreferences,
  type SidebarsClient,
} from '../../../sidebars/contract';
import {
  buildDefaultSettingsByWorkflow,
  type DispatchClient,
  type SettingsByWorkflow,
} from '../../../dispatch/contract';
import type { ForgeSidebarClient, SidebarProject } from '../../contract';
import { useForgeSidebar } from '../../renderer';

export type HostSettings = CoexistenceSettings & { shortcuts: Shortcuts; workflows: SettingsByWorkflow };
export interface HostSnapshot {
  forgeSidebar: SidebarPreferences;
  navigation: SidebarPreferences;
  activeProjectId: string | null;
  settings: HostSettings;
  projects: SidebarProject[];
}
export type HostEvent = { kind: 'snapshot'; snapshot: HostSnapshot } | { kind: string };
export type HostClient = ForgeSidebarClient & SidebarsClient & DispatchClient;

export const buildHostSettings = (): HostSettings => ({
  ...buildDefaultCoexistenceSettings(),
  shortcuts: buildDefaultShortcuts(),
  workflows: buildDefaultSettingsByWorkflow(),
});

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

export function provideWorkbench(methods: Partial<HostClient>) {
  window.workbench = fromPartial(
    new Proxy(methods, {
      get(target, key) {
        if (key in target) return Reflect.get(target, key);
        throw new Error(`Unexpected workbench call: ${String(key)}`);
      },
    }),
  );
}

export function workbenchEvents() {
  const listeners = new Set<(event: HostEvent) => void>();
  return {
    subscribe(listener: (event: HostEvent) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(event: HostEvent) {
      for (const listener of listeners) listener(event);
    },
  };
}

const isSnapshotEvent = (event: HostEvent): event is { kind: 'snapshot'; snapshot: HostSnapshot } =>
  event.kind === 'snapshot';

function ForgeSidebarHost({ initial, located }: { initial: HostSnapshot; located: string[] }) {
  const [snapshot, setSnapshot] = useState(() => structuredClone(initial));
  const { notices, report, dismiss } = useNotices();
  useEffect(() => {
    const workbench: { subscribe(listener: (event: HostEvent) => void): () => void } = window.workbench;
    return workbench.subscribe(event => {
      if (isSnapshotEvent(event)) setSnapshot(event.snapshot);
    });
  }, []);
  const forgeSidebar = useForgeSidebar({
    snapshot,
    project: snapshot.projects.find(project => project.id === snapshot.activeProjectId),
    locatePanel: (projectId, panelId) => void located.push(`${projectId} ${panelId}`),
    widestOnResize: () => 10_000,
    report,
  });
  return (
    <>
      <div className="system-bar">{forgeSidebar.button}</div>
      {forgeSidebar.sidebar}
      <Notices notices={notices} dismiss={dismiss} />
    </>
  );
}

export function renderForgeSidebar(snapshot: HostSnapshot) {
  const located: string[] = [];
  render(
    <Localization language={Language.en}>
      <ForgeSidebarHost initial={snapshot} located={located} />
    </Localization>,
  );
  return { located };
}
