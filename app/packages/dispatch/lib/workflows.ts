import { z } from 'zod';
import { encodeMessage, type MessageId } from '../../localization/messages';
import { defaultDispatchMethod, dispatchMethodSchema, type DispatchMethod } from '../../panel-types/contract';
import { catchWhenReading } from '../../kit/catch-when-reading';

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

export function buildWorkflowsSettingSchema(reading: boolean) {
  const defaults = buildDefaultSettingsByWorkflow();
  const field = <T extends z.ZodType>(schema: T, fallback: z.output<T>) => catchWhenReading(reading, schema, fallback);
  const object = <T extends z.ZodRawShape>(shape: T) =>
    z.looseObject(shape, { error: encodeMessage('workflowsInvalid') });
  const buildWorkflowSettingsSchema = (workflow: Workflow & { id: WorkflowId }) =>
    field(
      object({
        enabled: field(z.boolean({ error: encodeMessage('workflowsInvalid') }), defaults[workflow.id].enabled),
        commands: field(
          object(
            Object.fromEntries(
              workflow.commands.map(command => [
                command.id,
                field(
                  object({
                    method: field(
                      z.enum(dispatchMethodSchema.options, { error: encodeMessage('workflowsInvalid') }),
                      defaultDispatchMethod,
                    ),
                  }),
                  defaults[workflow.id].commands[command.id],
                ),
              ]),
            ),
          ),
          defaults[workflow.id].commands,
        ),
      }),
      defaults[workflow.id],
    );
  return field(
    object({ matt: buildWorkflowSettingsSchema(workflowsById.matt) } satisfies Record<WorkflowId, z.ZodType>),
    defaults,
  );
}

export const workflowsPatchSchema = z
  .looseRecord(
    z.literal(workflows.map(workflow => workflow.id)),
    z.looseObject({
      enabled: z.boolean(),
      commands: z.record(z.string(), z.looseObject({ method: dispatchMethodSchema })),
    }),
  )
  .exactOptional();
