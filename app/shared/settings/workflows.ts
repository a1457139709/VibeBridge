import type { MessageId } from '../messages';
import { panelTypeDefinitions, type DispatchableType } from '../panel-types';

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

const issueCommand = (skill: string, args = '{url}') => ({ id: skill, skill, args });

const matt = {
  id: 'matt',
  name: 'workflowMatt',
  enabledByDefault: true,
  commands: [
    issueCommand('grill-with-docs'),
    issueCommand('to-spec'),
    issueCommand('to-tickets'),
    issueCommand('implement'),
    issueCommand('implement-spec'),
    issueCommand('wayfinder'),
    issueCommand('triage', 'look at {url}'),
    { ...issueCommand('diagnosing-bugs'), separatorBefore: true },
    issueCommand('tdd'),
    issueCommand('prototype'),
    issueCommand('research'),
    issueCommand('grill-me'),
  ],
} as const satisfies Workflow;

export const workflows = [matt] as const satisfies readonly Workflow[];
export type WorkflowId = (typeof workflows)[number]['id'];
export const workflowsById = { matt } satisfies { [W in (typeof workflows)[number] as W['id']]: W };
export const dispatchMethods = ['submit', 'fill'] as const;
export type DispatchMethod = (typeof dispatchMethods)[number];
export const defaultDispatchMethod: DispatchMethod = 'submit';
export type WorkflowSettings = {
  enabled: boolean;
  commands: Record<string, { method: DispatchMethod }>;
};

const workflowDefaults = (workflow: Workflow): WorkflowSettings => ({
  enabled: workflow.enabledByDefault,
  commands: Object.fromEntries(workflow.commands.map(command => [command.id, { method: defaultDispatchMethod }])),
});
export const defaultWorkflowSettings = (): Record<WorkflowId, WorkflowSettings> => ({
  matt: workflowDefaults(workflowsById.matt),
});
const isWorkflowId = (id: string): id is WorkflowId => workflows.some(workflow => workflow.id === id);

export const workflowCommand = (workflowId: string, commandId: string) => {
  const workflow = workflows.find(workflow => workflow.id === workflowId);
  const command: WorkflowCommand | undefined = workflow?.commands.find(command => command.id === commandId);
  return workflow && command && { workflow, command };
};

export const invertedDispatchMethod = (method: DispatchMethod): DispatchMethod =>
  method === 'submit' ? 'fill' : 'submit';
export const commandDispatchMethod = (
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

export function commandText(panelType: DispatchableType, command: WorkflowCommand, values: CommandValues): string {
  const args = command.args.replace(/\{(url|number|title)\}/g, (_, key: keyof CommandValues) => String(values[key]));
  return panelTypeDefinitions[panelType].dispatch.writeSkillInvocation(command.skill, args);
}
