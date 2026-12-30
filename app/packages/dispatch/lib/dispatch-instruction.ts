import { encodeMessage, toNestedMessage, type MessageId, type MessageReference } from '#shared/messages';
import { panelTypeDefinitions } from '#shared/panel-types';
import { dispatchDeclarations, type DispatchableType } from './dispatch-declarations';
import { DispatchMethod, defaultDispatchMethod, dispatchMethodLabels } from './dispatch-method';
import type { DispatchPanel } from './dispatch-protocol';
import { workflows, type WorkflowCommand, type WorkflowId } from './workflows';
import type { SettingsByWorkflow, WorkflowSettings } from './workflow-settings';

type DispatchPanelKind = DispatchPanel['kind'];

export interface DispatchChoice {
  workflowId: string;
  commandId: string;
  panelType: DispatchableType;
  panelKind: DispatchPanelKind;
  invertMethod: boolean;
}

export interface DispatchedIssue {
  url: string;
}

export interface DispatchInstruction {
  skill: string;
  text: string;
  method: DispatchMethod;
}

export type DispatchAvailability =
  | { kind: 'available'; instruction: DispatchInstruction }
  | { kind: 'unavailable'; reason: MessageReference };

export interface DispatchCommand {
  workflowId: WorkflowId;
  command: WorkflowCommand;
  method: DispatchMethod;
}

const panelKindLabels = {
  new: 'dispatchToNewPanel',
  existing: 'dispatchToExistingPanel',
} as const satisfies Record<DispatchPanelKind, MessageId>;

const invertDispatchMethod = (method: DispatchMethod): DispatchMethod =>
  method === DispatchMethod.submit ? DispatchMethod.fill : DispatchMethod.submit;

const chooseDispatchMethod = (settings: WorkflowSettings, commandId: string, invertMethod: boolean): DispatchMethod => {
  const configuredMethod = settings.commands[commandId]?.method ?? defaultDispatchMethod;
  return invertMethod ? invertDispatchMethod(configuredMethod) : configuredMethod;
};

const buildInstructionText = (panelType: DispatchableType, command: WorkflowCommand, issue: DispatchedIssue) =>
  dispatchDeclarations[panelType].buildSkillInvocation(
    command.skill,
    command.args.replaceAll('{url}', () => issue.url),
  );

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

export function buildDispatchAvailability(
  settings: SettingsByWorkflow,
  { workflowId, commandId, panelType, panelKind, invertMethod }: DispatchChoice,
  issue: DispatchedIssue,
): DispatchAvailability {
  const listedCommand = listDispatchCommands(settings, invertMethod).find(
    item => item.workflowId === workflowId && item.command.id === commandId,
  );
  if (!listedCommand) return { kind: 'unavailable', reason: { id: 'dispatchCommandUnavailable' } };
  const { command, method } = listedCommand;
  const declaredMethods: readonly DispatchMethod[] = dispatchDeclarations[panelType].methods[panelKind];
  if (!declaredMethods.includes(method))
    return { kind: 'unavailable', reason: buildMethodUnsupportedReason(panelType, panelKind, method) };
  return {
    kind: 'available',
    instruction: {
      skill: command.skill,
      text: buildInstructionText(panelType, command, issue),
      method,
    },
  };
}
