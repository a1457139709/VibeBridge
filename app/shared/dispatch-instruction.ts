import { encodeMessage, toNestedMessage, type MessageId, type MessageReference } from './messages';
import { panelTypeDefinitions, type DispatchableType } from './panel-types';
import { DispatchMethod, defaultDispatchMethod, dispatchMethodLabels } from './dispatch-method';
import type { DispatchPanelKind } from './dispatch';
import { workflows, type WorkflowCommand, type WorkflowId, type WorkflowSettings } from './settings/workflows';

export type SettingsByWorkflow = Record<WorkflowId, WorkflowSettings>;

export interface DispatchTarget {
  workflowId: string;
  commandId: string;
  panelType: DispatchableType;
  panelKind: DispatchPanelKind;
  invertMethod: boolean;
}

export interface DispatchedIssue {
  number: number;
  title: string;
  url: string;
}

export type InstructionDelivery = 'launchArgument' | 'pasteOnFirstReady' | 'paste' | 'pasteThenEnter';

export interface DispatchInstruction {
  skill: string;
  text: string;
  method: DispatchMethod;
  delivery: InstructionDelivery;
}

export type DispatchAvailability =
  | { kind: 'available'; instruction: DispatchInstruction }
  | { kind: 'unavailable'; reason: MessageReference };

export interface DispatchCommand {
  workflowId: WorkflowId;
  command: WorkflowCommand;
  method: DispatchMethod;
}

const deliveries = {
  new: { submit: 'launchArgument', fill: 'pasteOnFirstReady' },
  existing: { submit: 'pasteThenEnter', fill: 'paste' },
} as const satisfies Record<DispatchPanelKind, Record<DispatchMethod, InstructionDelivery>>;

const panelKindLabels = {
  new: 'dispatchToNewPanel',
  existing: 'dispatchToExistingPanel',
} as const satisfies Record<DispatchPanelKind, MessageId>;

const invertDispatchMethod = (method: DispatchMethod): DispatchMethod =>
  method === DispatchMethod.submit ? DispatchMethod.fill : DispatchMethod.submit;

const chooseDispatchMethod = (settings: WorkflowSettings, commandId: string, invertMethod: boolean): DispatchMethod => {
  const configured = settings.commands[commandId]?.method ?? defaultDispatchMethod;
  return invertMethod ? invertDispatchMethod(configured) : configured;
};

const buildInstructionText = (panelType: DispatchableType, command: WorkflowCommand, issue: DispatchedIssue) => {
  const args = command.args.replace(/\{(url|number|title)\}/g, (_, key: keyof DispatchedIssue) => String(issue[key]));
  return panelTypeDefinitions[panelType].dispatch.buildSkillInvocation(command.skill, args);
};

const buildMethodUnsupportedReason = (
  panelType: DispatchableType,
  panelKind: DispatchPanelKind,
  method: DispatchMethod,
): MessageReference => ({
  id: 'dispatchMethodUnsupported',
  values: {
    panelType: panelTypeDefinitions[panelType].name,
    method: toNestedMessage(encodeMessage(dispatchMethodLabels[method])),
    target: toNestedMessage(encodeMessage(panelKindLabels[panelKind])),
  },
});

export function listDispatchCommands(settings: SettingsByWorkflow, invertMethod = false): DispatchCommand[] {
  return workflows
    .filter(workflow => settings[workflow.id].enabled)
    .flatMap(workflow =>
      workflow.commands.map(command => ({
        workflowId: workflow.id,
        command,
        method: chooseDispatchMethod(settings[workflow.id], command.id, invertMethod),
      })),
    );
}

export function buildDispatchInstruction(
  settings: SettingsByWorkflow,
  { workflowId, commandId, panelType, panelKind, invertMethod }: DispatchTarget,
  issue: DispatchedIssue,
): DispatchAvailability {
  const listed = listDispatchCommands(settings, invertMethod).find(
    item => item.workflowId === workflowId && item.command.id === commandId,
  );
  if (!listed) return { kind: 'unavailable', reason: { id: 'dispatchCommandUnavailable' } };
  const { command, method } = listed;
  const declared: readonly DispatchMethod[] = panelTypeDefinitions[panelType].dispatch.methods[panelKind];
  if (!declared.includes(method))
    return { kind: 'unavailable', reason: buildMethodUnsupportedReason(panelType, panelKind, method) };
  return {
    kind: 'available',
    instruction: {
      skill: command.skill,
      text: buildInstructionText(panelType, command, issue),
      method,
      delivery: deliveries[panelKind][method],
    },
  };
}
