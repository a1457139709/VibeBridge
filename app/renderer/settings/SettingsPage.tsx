import { Localization, useLocalization } from '../common/Localization';
import { createLocalization } from '../../shared/localization/localization';
import { encodeMessage } from '../../shared/messages';
import { flushSync } from 'react-dom';
import { useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
import type { Settings } from '../../shared/model';
import type { ShortcutAction } from '../../shared/settings/shortcuts';
import type { ReportNotice } from '../common/Notices';
import { showModalWhileAttached } from '../common/modal-dialog';
import { LaunchCommandSettings } from './LaunchCommandSettings';
import { AppearanceSettings } from './AppearanceSettings';
import { GeneralSettings } from './GeneralSettings';
import { ShortcutSettings } from './ShortcutSettings';
import { WorkflowSettings } from './WorkflowSettings';
import {
  buildDefaultSettings,
  listDirtySettingsCategories,
  settingsCategories,
  findSettingsConflicts,
  findSettingsProblems,
  buildSettingsPatch,
} from '../../shared/settings/settings';
import type { SettingsCategory, SettingsProblem } from '../../shared/settings/settings-problem';

export interface SettingsPageActions {
  requestLeave(): Promise<boolean>;
  showCategory(category: SettingsCategory): void;
}

function SettingsEditor({
  settings,
  initialCategory = settingsCategories[0].id,
  leaveSettings,
  ref,
  report,
}: {
  settings: Settings;
  initialCategory?: SettingsCategory | undefined;
  leaveSettings(): void;
  ref: Ref<SettingsPageActions>;
  report: ReportNotice;
}) {
  const { t, localizeText } = useLocalization();
  const leaveDialogId = useId();
  const [currentCategory, setCurrentCategory] = useState<SettingsCategory>(initialCategory);
  const [draft, setDraft] = useState(settings);
  const [stored, setStored] = useState({ snapshot: settings, saved: settings });
  if (stored.snapshot !== settings) setStored({ snapshot: settings, saved: settings });
  const { saved } = stored;
  const { launchCommands, shortcuts } = draft;
  const [submittedProblems, setSubmittedProblems] = useState<SettingsProblem[]>([]);
  const problems = [...submittedProblems, ...findSettingsProblems(draft)];
  const formatFieldError = (field: string) =>
    localizeText(problems.find(problem => problem.field === field)?.message ?? '');
  function changeDraft(patch: Partial<Settings>) {
    setDraft(previous => ({ ...previous, ...patch }));
    setSubmittedProblems(previous => previous.filter(problem => !(problem.field.split('.')[0] in patch)));
  }
  const [launchCommandsRevision, setLaunchCommandsRevision] = useState(0);
  const [search, setSearch] = useState('');
  const [recordingAction, setRecordingAction] = useState<ShortcutAction>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const scrollArea = useRef<HTMLDivElement>(null);
  function focusField(field: string) {
    const input = scrollArea.current?.querySelector<HTMLElement>(`[data-settings-field="${CSS.escape(field)}"]`);
    input?.scrollIntoView({ block: 'nearest' });
    input?.focus();
  }
  const [leaving, setLeaving] = useState<SettingsCategory[]>();
  const resolveLeave = useRef<(leave: boolean) => void>(undefined);
  const dirtyCategories = listDirtySettingsCategories(draft, saved);
  const savedConflicts = findSettingsConflicts(saved);
  const conflictingCategories = settingsCategories
    .filter(category => savedConflicts.some(problem => problem.category === category.id))
    .map(category => category.id);
  useImperativeHandle(ref, () => ({
    async requestLeave() {
      if (pending.current || resolveLeave.current) return false;
      if (!dirtyCategories.length && !conflictingCategories.length) return true;
      setLeaving(dirtyCategories);
      return new Promise<boolean>(resolve => {
        resolveLeave.current = resolve;
      });
    },
    showCategory(category) {
      if (!pending.current && !resolveLeave.current) {
        setCurrentCategory(category);
        setSearch('');
      }
    },
  }));
  function decideLeave(leave: boolean) {
    setLeaving(undefined);
    const resolve = resolveLeave.current;
    resolveLeave.current = undefined;
    resolve?.(leave);
  }
  function resetCategoryDraft(values: Settings) {
    setError('');
    changeDraft(buildSettingsPatch(values, [currentCategory]));
    setLaunchCommandsRevision(value => value + 1);
    setRecordingAction(undefined);
  }
  async function saveCategories(categories: readonly SettingsCategory[]): Promise<boolean> {
    if (pending.current) return false;
    pending.current = true;
    setSaving(true);
    setError('');
    let problemToFocus: SettingsProblem | undefined;
    try {
      const patch = buildSettingsPatch(draft, categories);
      const result = await window.workbench.saveSettings(patch);
      if (result.ok) {
        setStored(previous => ({ ...previous, saved: result.settings }));
        setSubmittedProblems([]);
        report(createLocalization(result.settings.language).t('settingsSaved'), 'success');
        return true;
      }
      let message: string;
      if (result.kind === 'validation') {
        setSubmittedProblems(result.problems);
        const firstProblem = settingsCategories.flatMap(category =>
          result.problems.filter(problem => problem.category === category.id),
        )[0];
        message = firstProblem?.code === 'conflict' ? t('settingsConflict') : t('settingsInvalid');
        if (firstProblem) {
          setCurrentCategory(firstProblem.category);
          setSearch('');
          problemToFocus = firstProblem;
        }
      } else message = localizeText(result.message);
      setError(message);
      report(message);
      return false;
    } finally {
      pending.current = false;
      flushSync(() => setSaving(false));
      if (problemToFocus) focusField(problemToFocus.field);
    }
  }
  async function saveAndLeave(unsavedCategories: readonly SettingsCategory[]) {
    setLeaving(undefined);
    decideLeave(
      await saveCategories(
        settingsCategories
          .filter(category => unsavedCategories.includes(category.id) || conflictingCategories.includes(category.id))
          .map(category => category.id),
      ),
    );
  }
  return (
    <div className="settings-page">
      <div className="settings-shell">
        <button className="settings-back text-button" autoFocus disabled={saving} onClick={leaveSettings}>
          {t('back')}
        </button>
        <h1>{t('settings')}</h1>
        <div className="settings-columns">
          <nav className="settings-navigation" aria-label={t('settingsCategories')}>
            {settingsCategories.map(category => (
              <button
                key={category.id}
                disabled={saving}
                aria-current={currentCategory === category.id ? 'page' : undefined}
                onClick={() => {
                  setCurrentCategory(category.id);
                  setError('');
                }}
              >
                {t(category.id)}
              </button>
            ))}
          </nav>
          <div className="settings-content">
            <header className="settings-content-heading">
              <h2>{t('categorySettings', { category: t(currentCategory) })}</h2>
              <div className="settings-save">
                <span className="settings-status" aria-live="polite">
                  {error ? (
                    <span className="error-text" role="alert">
                      {error}
                    </span>
                  ) : (
                    saving && t('saving')
                  )}
                </span>
                <button disabled={saving} onClick={() => resetCategoryDraft(buildDefaultSettings())}>
                  {t('restoreDefaults')}
                </button>
                <button disabled={saving} onClick={() => resetCategoryDraft(saved)}>
                  {t('discardChanges')}
                </button>
                <button className="primary" disabled={saving} onClick={() => void saveCategories([currentCategory])}>
                  {t('save')}
                </button>
              </div>
            </header>
            <div key={currentCategory} className="settings-scroll" ref={scrollArea}>
              <fieldset disabled={saving}>
                {currentCategory === 'general' && (
                  <GeneralSettings
                    language={draft.language}
                    formatFieldError={formatFieldError}
                    changeDraft={changeDraft}
                  />
                )}
                {currentCategory === 'launchCommands' && (
                  <LaunchCommandSettings
                    launchCommands={launchCommands}
                    launchCommandsRevision={launchCommandsRevision}
                    formatFieldError={formatFieldError}
                    changeDraft={changeDraft}
                    submit={() => void saveCategories([currentCategory])}
                  />
                )}
                {currentCategory === 'workflows' && (
                  <WorkflowSettings settingsByWorkflow={draft.workflows} changeDraft={changeDraft} />
                )}
                {currentCategory === 'appearance' && (
                  <AppearanceSettings
                    draft={draft}
                    formatFieldError={formatFieldError}
                    changeDraft={changeDraft}
                    submit={() => void saveCategories([currentCategory])}
                  />
                )}
                {currentCategory === 'shortcuts' && (
                  <ShortcutSettings
                    shortcuts={shortcuts}
                    search={search}
                    setSearch={setSearch}
                    recordingAction={recordingAction}
                    setRecordingAction={setRecordingAction}
                    formatFieldError={formatFieldError}
                    changeDraft={changeDraft}
                  />
                )}
              </fieldset>
            </div>
          </div>
        </div>
      </div>
      {leaving && (
        <dialog
          ref={showModalWhileAttached}
          className="settings-leave"
          aria-labelledby={`${leaveDialogId}-title`}
          aria-describedby={`${leaveDialogId}-conflict ${leaveDialogId}-unsaved`}
          onCancel={event => {
            event.preventDefault();
            decideLeave(false);
          }}
        >
          <h2 id={`${leaveDialogId}-title`}>{t('settingsLeave')}</h2>
          {conflictingCategories.length > 0 && (
            <p id={`${leaveDialogId}-conflict`}>
              {t('settingsLeaveConflict', { categories: conflictingCategories.map(category => t(category)) })}
            </p>
          )}
          {leaving.length > 0 && (
            <p id={`${leaveDialogId}-unsaved`}>
              {t('settingsUnsaved', {
                categories: settingsCategories
                  .filter(category => leaving.includes(category.id))
                  .map(category => t(category.id)),
              })}
            </p>
          )}
          <div className="dialog-actions">
            <button onClick={() => decideLeave(false)}>{t('cancel')}</button>
            {!conflictingCategories.length && <button onClick={() => decideLeave(true)}>{t('dontSave')}</button>}
            <button className="primary" onClick={() => void saveAndLeave(leaving)}>
              {t('saveAndReturn')}
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}

export function SettingsPage(props: Parameters<typeof SettingsEditor>[0]) {
  return (
    <Localization language={props.settings.language}>
      <SettingsEditor {...props} />
    </Localization>
  );
}
