import { useState } from 'react';
import { useLocalization } from '../common/Localization';
import type { workflows, WorkflowSettings } from '../../shared/settings/workflows';
import { dispatchMethodMessageIds, dispatchMethodSchema } from '../../shared/dispatch-method';
import './workflow-settings.css';

export function WorkflowFields({
  workflow,
  value,
  changeWorkflowSettings,
}: {
  workflow: (typeof workflows)[number];
  value: WorkflowSettings;
  changeWorkflowSettings(value: WorkflowSettings): void;
}) {
  const { t } = useLocalization();
  const [expanded, setExpanded] = useState(true);
  const name = t(workflow.nameMessageId);
  return (
    <section className="workflow-settings">
      <div className="workflow-heading">
        <button
          type="button"
          className="text-button workflow-expand"
          aria-expanded={expanded}
          aria-label={t('showWorkflowCommands', { workflow: name })}
          onClick={() => setExpanded(open => !open)}
        >
          {expanded ? '▾' : '▸'}
        </button>
        <div className="workflow-text">
          <b id={`workflow-${workflow.id}`}>{name}</b>
          <span className="muted">
            {t('workflowSummary', { count: workflow.commands.length, placeholder: '{url}' })}
          </span>
        </div>
        <span className="workflow-switch">
          <span className={value.enabled ? '' : 'muted'}>
            {t(value.enabled ? 'workflowEnabled' : 'workflowDisabled')}
          </span>
          <button
            type="button"
            role="switch"
            className="switch"
            data-settings-field={`workflows.${workflow.id}.enabled`}
            aria-labelledby={`workflow-${workflow.id}`}
            aria-checked={value.enabled}
            onClick={() => changeWorkflowSettings({ ...value, enabled: !value.enabled })}
          >
            <span className="switch-knob" />
          </button>
        </span>
      </div>
      {expanded && (
        <div className={`workflow-commands ${value.enabled ? '' : 'off'}`}>
          {workflow.commands.map(command => {
            const label = `${command.skill} ${command.args}`;
            return (
              <div key={command.id}>
                {'separatorBefore' in command && <hr />}
                <div className="workflow-command">
                  <code>{label}</code>
                  <span
                    className="method-toggle"
                    role="radiogroup"
                    aria-label={label}
                    data-settings-field={`workflows.${workflow.id}.commands.${command.id}.method`}
                  >
                    {dispatchMethodSchema.options.map(method => (
                      <label key={method}>
                        <input
                          type="radio"
                          name={`method-${workflow.id}-${command.id}`}
                          value={method}
                          checked={value.commands[command.id]?.method === method}
                          onChange={() =>
                            changeWorkflowSettings({
                              ...value,
                              commands: {
                                ...value.commands,
                                [command.id]: { ...value.commands[command.id], method },
                              },
                            })
                          }
                        />
                        <span>{t(dispatchMethodMessageIds[method])}</span>
                      </label>
                    ))}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
