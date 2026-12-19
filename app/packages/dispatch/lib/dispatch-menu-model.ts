import { dispatchableTypes, type DispatchableType } from '../../panel-types/contract';
import type { IssueSummary } from '../../forge/contract';
import type { DispatchPanel } from '../contract';
import { canReceiveDispatch, listProjectPanels, type DispatchProject, type ProjectPanel } from './dispatchable-panel';
import {
  buildDispatchInstruction,
  listDispatchCommands,
  type DispatchAvailability,
  type DispatchCommand,
} from './dispatch-instruction';
import { workflowsById, type SettingsByWorkflow, type WorkflowId } from './workflows';

export interface DispatchMenuState {
  project: Pick<DispatchProject, 'residentPanels' | 'ephemeralPanels'>;
  settingsByWorkflow: SettingsByWorkflow;
  lastDispatchPanels: ReadonlyMap<string, DispatchPanel>;
  expandedCommandKey: string | undefined;
  panelCursor: number | undefined;
  invertMethod: boolean;
  issue: Pick<IssueSummary, 'number'>;
}

export interface MenuDispatchPanel {
  key: string;
  dispatchPanel: DispatchPanel;
  panelType: DispatchableType;
  panel: ProjectPanel | undefined;
  resident: boolean;
  availability: DispatchAvailability;
}

export interface MenuCommand extends DispatchCommand {
  key: string;
  workflowHeading: (typeof workflowsById)[WorkflowId]['name'] | undefined;
}

export interface DispatchMenuModel {
  commands: MenuCommand[];
  expandedCommand: MenuCommand | undefined;
  dispatchPanels: MenuDispatchPanel[];
  lastDispatchPanelIndex: number | undefined;
  panelCursor: number;
  preview: DispatchAvailability | undefined;
}

const buildCommandKey = ({ workflowId, command }: Pick<DispatchCommand, 'workflowId' | 'command'>) =>
  `${workflowId}/${command.id}`;
const buildDispatchPanelKey = (dispatchPanel: DispatchPanel) =>
  dispatchPanel.kind === 'new' ? `new ${dispatchPanel.panelType}` : `existing ${dispatchPanel.panelId}`;

const listDispatchPanels = (
  project: DispatchMenuState['project'],
): Pick<MenuDispatchPanel, 'dispatchPanel' | 'panelType' | 'panel' | 'resident'>[] => [
  ...dispatchableTypes.map(panelType => ({
    dispatchPanel: { kind: 'new', panelType } as const,
    panelType,
    panel: undefined,
    resident: false,
  })),
  ...listProjectPanels(project)
    .filter(canReceiveDispatch)
    .map(panel => ({
      dispatchPanel: { kind: 'existing', panelId: panel.id } as const,
      panelType: panel.type,
      panel,
      resident: project.residentPanels.includes(panel),
    })),
];

const listMenuCommands = (settings: SettingsByWorkflow, invertMethod: boolean): MenuCommand[] => {
  const commands = listDispatchCommands(settings, invertMethod);
  const headed = new Set(commands.map(item => item.workflowId)).size > 1;
  return commands.map((item, index) => ({
    ...item,
    key: buildCommandKey(item),
    workflowHeading:
      headed && commands.findIndex(other => other.workflowId === item.workflowId) === index
        ? workflowsById[item.workflowId].name
        : undefined,
  }));
};

export function presentDispatchMenu(state: DispatchMenuState): DispatchMenuModel {
  const commands = listMenuCommands(state.settingsByWorkflow, state.invertMethod);
  const expandedCommand = commands.find(item => item.key === state.expandedCommandKey);
  if (!expandedCommand)
    return {
      commands,
      expandedCommand,
      dispatchPanels: [],
      lastDispatchPanelIndex: undefined,
      panelCursor: 0,
      preview: undefined,
    };
  const previewedIssue = { url: `…#${state.issue.number}` };
  const dispatchPanels = listDispatchPanels(state.project).map(entry => ({
    ...entry,
    key: buildDispatchPanelKey(entry.dispatchPanel),
    availability: buildDispatchInstruction(
      state.settingsByWorkflow,
      {
        workflowId: expandedCommand.workflowId,
        commandId: expandedCommand.command.id,
        panelType: entry.panelType,
        panelKind: entry.dispatchPanel.kind,
        invertMethod: state.invertMethod,
      },
      previewedIssue,
    ),
  }));
  const lastDispatchPanel = state.lastDispatchPanels.get(expandedCommand.key);
  const lastIndex = lastDispatchPanel
    ? dispatchPanels.findIndex(entry => entry.key === buildDispatchPanelKey(lastDispatchPanel))
    : -1;
  const lastDispatchPanelIndex = lastIndex === -1 ? undefined : lastIndex;
  const panelCursor = state.panelCursor ?? lastDispatchPanelIndex ?? 0;
  return {
    commands,
    expandedCommand,
    dispatchPanels,
    lastDispatchPanelIndex,
    panelCursor,
    preview: dispatchPanels[panelCursor]?.availability,
  };
}
