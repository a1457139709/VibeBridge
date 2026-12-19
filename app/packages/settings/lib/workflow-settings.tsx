import { useLocalization } from '../../localization/renderer';
import type { Settings } from '../contract';
import { workflows } from '../../dispatch/contract';
import { WorkflowFields } from './workflow-fields';

export function WorkflowSettings({
  workflowValues,
  changeDraft,
}: {
  workflowValues: Settings['workflows'];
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
          value={workflowValues[workflow.id]}
          change={value => changeDraft({ workflows: { ...workflowValues, [workflow.id]: value } })}
        />
      ))}
    </>
  );
}
