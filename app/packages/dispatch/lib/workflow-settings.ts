import { z } from 'zod';
import { encodeMessage } from '#packages/localization/messages';
import { catchWhenReading } from '#shared/schema-fields';
import { defaultDispatchMethod, dispatchMethodSchema, type DispatchMethod } from './dispatch-method';
import { workflows, workflowsById, type Workflow, type WorkflowId } from './workflows';

export type WorkflowSettings = {
  enabled: boolean;
  commands: Record<string, { method: DispatchMethod }>;
};
export type SettingsByWorkflow = Record<WorkflowId, WorkflowSettings>;

const buildDefaultWorkflowSettings = (workflow: Workflow): WorkflowSettings => ({
  enabled: workflow.enabledByDefault,
  commands: Object.fromEntries(workflow.commands.map(command => [command.id, { method: defaultDispatchMethod }])),
});
export const buildDefaultSettingsByWorkflow = (): SettingsByWorkflow => ({
  matt: buildDefaultWorkflowSettings(workflowsById.matt),
});

export function buildSettingsByWorkflowSchema(reading: boolean) {
  const error = encodeMessage('workflowsInvalid');
  const buildFieldSchema = <T extends z.ZodType>(schema: T, fallback: z.output<T>) =>
    catchWhenReading(reading, schema, fallback);
  const buildCommandSettingsSchema = () =>
    buildFieldSchema(
      z
        .looseObject(
          { method: buildFieldSchema(z.enum(dispatchMethodSchema.options, { error }), defaultDispatchMethod) },
          { error },
        )
        .transform(({ delivery: _droppedDelivery, ...commandSettings }) => commandSettings),
      { method: defaultDispatchMethod },
    );
  const buildWorkflowSettingsSchema = (workflow: Workflow) => {
    const defaults = buildDefaultWorkflowSettings(workflow);
    const commandShape = Object.fromEntries(
      workflow.commands.map(command => [command.id, buildCommandSettingsSchema()]),
    );
    return buildFieldSchema(
      z.looseObject(
        {
          enabled: buildFieldSchema(z.boolean({ error }), defaults.enabled),
          commands: buildFieldSchema(z.looseObject(commandShape, { error }), defaults.commands),
        },
        { error },
      ),
      defaults,
    );
  };
  return buildFieldSchema(
    z.looseObject({ matt: buildWorkflowSettingsSchema(workflowsById.matt) } satisfies Record<WorkflowId, z.ZodType>, {
      error,
    }),
    buildDefaultSettingsByWorkflow(),
  );
}

export const settingsByWorkflowPatchSchema = z.looseRecord(
  z.literal(workflows.map(workflow => workflow.id)),
  z.looseObject({
    enabled: z.boolean(),
    commands: z.record(z.string(), z.looseObject({ method: dispatchMethodSchema })),
  }),
);
