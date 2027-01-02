import { useLocalization } from '../common/Localization';
import type { Settings } from '#packages/settings/domain';
import { workflows } from '#packages/dispatch/domain';
import { WorkflowFields } from './WorkflowFields';

export function WorkflowSettings({
  settingsByWorkflow,
  changeDraft,
}: {
  settingsByWorkflow: Settings['workflows'];
  changeDraft(patch: Partial<Settings>): void;
}) {
  const { t } = useLocalization();
  return (
    <>
      <p className="muted">{t('workflowsHelp')}</p>
      {workflows.map(workflow => (
        <WorkflowFields
          key={workflow.id}
          workflow={workflow}
          value={settingsByWorkflow[workflow.id]}
          changeWorkflowSettings={value => changeDraft({ workflows: { ...settingsByWorkflow, [workflow.id]: value } })}
        />
      ))}
    </>
  );
}
