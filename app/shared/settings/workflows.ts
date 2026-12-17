import type { MessageId } from '../messages';
import { panelTypeDefinitions, type DispatchableType } from '../panel-types';
import { defaultDispatchMethod, type DispatchMethod } from '../dispatch-method';

export interface WorkflowCommand {
  id: string;
  skill: string;
  args: string;
  separatorBefore?: true;
}
export interface Workflow {
  id: string;
  name: MessageId;
  enabledByDefault: boolean;
  commands: readonly WorkflowCommand[];
}

const buildIssueCommand = (skill: string, args = '{url}') => ({ id: skill, skill, args });

const matt = {
  id: 'matt',
  name: 'workflowMatt',
  enabledByDefault: true,
  commands: [
    buildIssueCommand('grill-with-docs'),
    buildIssueCommand('to-spec'),
    buildIssueCommand('to-tickets'),
    buildIssueCommand('implement'),
    buildIssueCommand('implement-spec'),
    buildIssueCommand('wayfinder'),
    buildIssueCommand('triage', 'look at {url}'),
    { ...buildIssueCommand('diagnosing-bugs'), separatorBefore: true },
    buildIssueCommand('tdd'),
    buildIssueCommand('prototype'),
    buildIssueCommand('research'),
    buildIssueCommand('grill-me'),
  ],
} as const satisfies Workflow;

export const workflows = [matt] as const satisfies readonly Workflow[];
export type WorkflowId = (typeof workflows)[number]['id'];
export const workflowsById = { matt } satisfies { [W in (typeof workflows)[number] as W['id']]: W };
export type WorkflowSettings = {
  enabled: boolean;
  commands: Record<string, { method: DispatchMethod }>;
};

const buildDefaultSettingsForWorkflow = (workflow: Workflow): WorkflowSettings => ({
  enabled: workflow.enabledByDefault,
  commands: Object.fromEntries(workflow.commands.map(command => [command.id, { method: defaultDispatchMethod }])),
});
export const buildDefaultWorkflowSettings = (): Record<WorkflowId, WorkflowSettings> => ({
  matt: buildDefaultSettingsForWorkflow(workflowsById.matt),
});
const isWorkflowId = (id: string): id is WorkflowId => workflows.some(workflow => workflow.id === id);

export const findWorkflowCommand = (workflowId: string, commandId: string) => {
  const workflow = workflows.find(workflow => workflow.id === workflowId);
  const command: WorkflowCommand | undefined = workflow?.commands.find(command => command.id === commandId);
  return workflow && command && { workflow, command };
};

export const chooseCommandDispatchMethod = (
  settings: Record<WorkflowId, WorkflowSettings>,
  workflowId: string,
  commandId: string,
): DispatchMethod =>
  (isWorkflowId(workflowId) ? settings[workflowId]?.commands[commandId]?.method : undefined) ?? defaultDispatchMethod;

export interface CommandValues {
  url: string;
  number: number;
  title: string;
}

export function buildCommandInstruction(
  panelType: DispatchableType,
  command: WorkflowCommand,
  values: CommandValues,
): string {
  const args = command.args.replace(/\{(url|number|title)\}/g, (_, key: keyof CommandValues) => String(values[key]));
  return panelTypeDefinitions[panelType].dispatch.buildSkillInvocation(command.skill, args);
}
