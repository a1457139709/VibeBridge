import type { MessageId } from '../../packages/localization/messages';
import { defaultDispatchMethod, type DispatchMethod } from '../../packages/panel-types/contract';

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
export type SettingsByWorkflow = Record<WorkflowId, WorkflowSettings>;

const buildWorkflowDefaults = (workflow: Workflow): WorkflowSettings => ({
  enabled: workflow.enabledByDefault,
  commands: Object.fromEntries(workflow.commands.map(command => [command.id, { method: defaultDispatchMethod }])),
});
export const buildDefaultSettingsByWorkflow = (): SettingsByWorkflow => ({
  matt: buildWorkflowDefaults(workflowsById.matt),
});
