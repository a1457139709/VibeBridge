import { encodeMessage, toNestedMessage, type MessageId, type MessageReference } from '#packages/localization/messages';
import { panelTypeDefinitions } from '#packages/panel-types/index';
import { dispatchDeclarations, type DispatchableType } from './dispatch-declarations';
import { DispatchMethod, defaultDispatchMethod, dispatchMethodLabels } from './dispatch-method';
import type { DispatchPanel } from './dispatch-protocol';
import { workflows, type WorkflowCommand } from './workflows';
import type { SettingsByWorkflow, WorkflowSettings } from './workflow-settings';

type DispatchPanelKind = DispatchPanel['kind'];

interface DispatchChoice {
  workflowId: string;
  commandId: string;
  panelType: DispatchableType;
  panelKind: DispatchPanelKind;
  invertMethod: boolean;
}

interface DispatchedIssue {
  url: string;
}

interface DispatchInstruction {
  skill: string;
  text: string;
  method: DispatchMethod;
}

type DispatchAvailability =
  | { kind: 'available'; instruction: DispatchInstruction }
  | { kind: 'unavailable'; reason: MessageReference };

interface EnabledCommand {
  workflow: (typeof workflows)[number];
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

export const listEnabledCommands = (settings: SettingsByWorkflow, invertMethod: boolean): EnabledCommand[] =>
  workflows
    .filter(workflow => settings[workflow.id].enabled)
    .flatMap(workflow =>
      workflow.commands.map(command => ({
        workflow,
        command,
        method: chooseDispatchMethod(settings[workflow.id], command.id, invertMethod),
      })),
    );

export function buildEnabledCommandAvailability(
  { command, method }: EnabledCommand,
  { panelType, panelKind }: Pick<DispatchChoice, 'panelType' | 'panelKind'>,
  issue: DispatchedIssue,
): DispatchAvailability {
  const declaredMethods: readonly DispatchMethod[] = dispatchDeclarations[panelType].methods[panelKind];
  if (!declaredMethods.includes(method))
    return { kind: 'unavailable', reason: buildMethodUnsupportedReason(panelType, panelKind, method) };
  return {
    kind: 'available',
    instruction: { skill: command.skill, text: buildInstructionText(panelType, command, issue), method },
  };
}

export function resolveRequestedCommandAvailability(
  settings: SettingsByWorkflow,
  { workflowId, commandId, panelType, panelKind, invertMethod }: DispatchChoice,
  issue: DispatchedIssue,
): DispatchAvailability {
  const enabledCommand = listEnabledCommands(settings, invertMethod).find(
    ({ workflow, command }) => workflow.id === workflowId && command.id === commandId,
  );
  if (!enabledCommand) return { kind: 'unavailable', reason: { id: 'dispatchCommandUnavailable' } };
  return buildEnabledCommandAvailability(enabledCommand, { panelType, panelKind }, issue);
}
