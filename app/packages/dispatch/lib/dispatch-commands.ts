import type { MessageReference } from '#packages/localization/messages';
import { dispatchableTypes, type DispatchableType } from './dispatch-declarations';
import { buildEnabledCommandAvailability, listEnabledCommands } from './dispatch-instruction';
import { dispatchMethodLabels, type DispatchMethod } from './dispatch-method';
import type { DispatchPanel, DispatchRequest } from './dispatch-protocol';
import { canReceiveDispatch, type ProjectPanel } from './dispatchable-panel';
import type { SettingsByWorkflow } from './workflow-settings';
import type { workflows } from './workflows';

type DispatchOption<P> = {
  key: string;
  panelType: DispatchableType;
  panel?: P;
} & (
  | { kind: 'available'; request: DispatchRequest; preview: string }
  | { kind: 'unavailable'; reason: MessageReference }
);

interface DispatchCommand<P> {
  key: string;
  workflowName: (typeof workflows)[number]['name'];
  skill: string;
  separatorBefore: boolean;
  method: DispatchMethod;
  methodLabel: (typeof dispatchMethodLabels)[DispatchMethod];
  options: DispatchOption<P>[];
}

const listDispatchPanels = <P extends ProjectPanel>(
  panels: readonly P[],
): { key: string; dispatchPanel: DispatchPanel; panelType: DispatchableType; panel?: P }[] => [
  ...dispatchableTypes.map(panelType => ({
    key: `new ${panelType}`,
    dispatchPanel: { kind: 'new', panelType } as const,
    panelType,
  })),
  ...panels.filter(canReceiveDispatch).map(panel => ({
    key: `existing ${panel.id}`,
    dispatchPanel: { kind: 'existing', panelId: panel.id } as const,
    panelType: panel.type,
    panel,
  })),
];

export function listDispatchCommands<P extends ProjectPanel>({
  settingsByWorkflow,
  panels,
  issueNumber,
  invertMethod,
}: {
  settingsByWorkflow: SettingsByWorkflow;
  panels: readonly P[];
  issueNumber: number;
  invertMethod: boolean;
}): DispatchCommand<P>[] {
  const dispatchPanels = listDispatchPanels(panels);
  return listEnabledCommands(settingsByWorkflow, invertMethod).map(enabledCommand => {
    const { workflow, command, method } = enabledCommand;
    return {
      key: `${workflow.id}/${command.id}`,
      workflowName: workflow.name,
      skill: command.skill,
      separatorBefore: !!command.separatorBefore,
      method,
      methodLabel: dispatchMethodLabels[method],
      options: dispatchPanels.map(({ dispatchPanel, ...optionPanel }): DispatchOption<P> => {
        const availability = buildEnabledCommandAvailability(
          enabledCommand,
          { panelType: optionPanel.panelType, panelKind: dispatchPanel.kind },
          { url: `…#${issueNumber}` },
        );
        if (availability.kind === 'unavailable') return { ...optionPanel, ...availability };
        return {
          ...optionPanel,
          kind: 'available',
          preview: availability.instruction.text,
          request: {
            issue: { number: issueNumber },
            workflowId: workflow.id,
            commandId: command.id,
            dispatchPanel,
            invertMethod,
          },
        };
      }),
    };
  });
}
