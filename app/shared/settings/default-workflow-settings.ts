import { defaultDispatchMethod } from '../dispatch/dispatch-method';
import { workflowsById, type SettingsByWorkflow, type Workflow, type WorkflowSettings } from '../dispatch/workflows';

const buildDefaultWorkflowSettings = (workflow: Workflow): WorkflowSettings => ({
  enabled: workflow.enabledByDefault,
  commands: Object.fromEntries(workflow.commands.map(command => [command.id, { method: defaultDispatchMethod }])),
});
export const buildDefaultSettingsByWorkflow = (): SettingsByWorkflow => ({
  matt: buildDefaultWorkflowSettings(workflowsById.matt),
});
