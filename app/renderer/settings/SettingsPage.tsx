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
  findSettingsIssues,
  buildSettingsPatch,
} from '../../shared/settings/settings';
import type { SettingsCategory, SettingsIssue } from '../../shared/settings/settings-issue';

export interface SettingsPageActions {
  requestLeave(): Promise<boolean>;
  showCategory(category: SettingsCategory): void;
}

function SettingsEditor({
  settings,
  startupTheme,
  initialCategory = settingsCategories[0].id,
  back,
  ref,
  report,
}: {
  settings: Settings;
  startupTheme: Settings['theme'];
  initialCategory?: SettingsCategory | undefined;
  back(): void;
  ref: Ref<SettingsPageActions>;
  report: ReportNotice;
}) {
  const { t, localizeText } = useLocalization();
  const leave = useId();
  const [currentCategory, setCurrentCategory] = useState<SettingsCategory>(initialCategory);
  const [draft, setDraft] = useState(settings);
  const [stored, setStored] = useState({ snapshot: settings, saved: settings });
  if (stored.snapshot !== settings) setStored({ snapshot: settings, saved: settings });
  const { saved } = stored;
  const { launchCommands, shortcuts } = draft;
  const [submittedIssues, setSubmittedIssues] = useState<SettingsIssue[]>([]);
  const issues = [...submittedIssues, ...findSettingsIssues(draft)];
  const formatFieldError = (field: string) => localizeText(issues.find(issue => issue.field === field)?.message ?? '');
  function changeDraft(patch: Partial<Settings>) {
    setDraft(previous => ({ ...previous, ...patch }));
    setSubmittedIssues(previous => previous.filter(issue => !(issue.field.split('.')[0] in patch)));
  }
  const [launchCommandsRevision, setLaunchCommandsRevision] = useState(0);
  const [search, setSearch] = useState('');
  const [recording, setRecording] = useState<ShortcutAction>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  function focusField(field: string) {
    const input = scroll.current?.querySelector<HTMLElement>(`[data-settings-field="${CSS.escape(field)}"]`);
    input?.scrollIntoView({ block: 'nearest' });
    input?.focus();
  }
  const [leaving, setLeaving] = useState<SettingsCategory[]>();
  const leaveDecision = useRef<(leave: boolean) => void>(undefined);
  const dirty = listDirtySettingsCategories(draft, saved);
  const savedConflicts = findSettingsConflicts(saved);
  const conflicting = settingsCategories
    .filter(category => savedConflicts.some(issue => issue.category === category.id))
    .map(category => category.id);
  useImperativeHandle(ref, () => ({
    async requestLeave() {
      if (pending.current || leaveDecision.current) return false;
      if (!dirty.length && !conflicting.length) return true;
      setLeaving(dirty);
      return new Promise<boolean>(resolve => {
        leaveDecision.current = resolve;
      });
    },
    showCategory(category) {
      if (!pending.current && !leaveDecision.current) {
        setCurrentCategory(category);
        setSearch('');
      }
    },
  }));
  function decideLeave(leave: boolean) {
    setLeaving(undefined);
    const resolve = leaveDecision.current;
    leaveDecision.current = undefined;
    resolve?.(leave);
  }
  function resetCategoryDraft(values: Settings) {
    setError('');
    changeDraft(buildSettingsPatch(values, [currentCategory]));
    setLaunchCommandsRevision(value => value + 1);
    setRecording(undefined);
  }
  async function save(categories: readonly SettingsCategory[]): Promise<boolean> {
    if (pending.current) return false;
    pending.current = true;
    setSaving(true);
    setError('');
    let problem: SettingsIssue | undefined;
    try {
      const patch = buildSettingsPatch(draft, categories);
      const result = await window.workbench.saveSettings(patch);
      if (result.ok) {
        setStored(previous => ({ ...previous, saved: result.settings }));
        setSubmittedIssues([]);
        report(
          createLocalization(result.settings.language).t('theme' in patch ? 'settingsSavedTheme' : 'settingsSaved'),
          'success',
        );
        return true;
      }
      let message: string;
      if (result.kind === 'validation') {
        setSubmittedIssues(result.issues);
        const first = settingsCategories.flatMap(category =>
          result.issues.filter(issue => issue.category === category.id),
        )[0];
        message = first?.code === 'conflict' ? t('settingsConflict') : t('settingsInvalid');
        if (first) {
          setCurrentCategory(first.category);
          setSearch('');
          problem = first;
        }
      } else message = localizeText(result.message);
      setError(message);
      report(message);
      return false;
    } finally {
      pending.current = false;
      flushSync(() => setSaving(false));
      if (problem) focusField(problem.field);
    }
  }
  async function saveAndLeave(unsaved: readonly SettingsCategory[]) {
    setLeaving(undefined);
    decideLeave(
      await save(
        settingsCategories
          .filter(category => unsaved.includes(category.id) || conflicting.includes(category.id))
          .map(category => category.id),
      ),
    );
  }
  return (
    <div className="settings-page">
      <div className="settings-shell">
        <button className="settings-back text-button" autoFocus disabled={saving} onClick={back}>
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
                  ) : saving ? (
                    t('saving')
                  ) : (
                    ''
                  )}
                </span>
                <button disabled={saving} onClick={() => resetCategoryDraft(buildDefaultSettings())}>
                  {t('restoreDefaults')}
                </button>
                <button disabled={saving} onClick={() => resetCategoryDraft(saved)}>
                  {t('discardChanges')}
                </button>
                <button className="primary" disabled={saving} onClick={() => void save([currentCategory])}>
                  {t('save')}
                </button>
              </div>
            </header>
            <div key={currentCategory} className="settings-scroll" ref={scroll}>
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
                    submit={() => void save([currentCategory])}
                  />
                )}
                {currentCategory === 'workflows' && (
                  <WorkflowSettings workflowValues={draft.workflows} changeDraft={changeDraft} />
                )}
                {currentCategory === 'appearance' && (
                  <AppearanceSettings
                    draft={draft}
                    savedTheme={settings.theme}
                    startupTheme={startupTheme}
                    formatFieldError={formatFieldError}
                    changeDraft={changeDraft}
                    submit={() => void save([currentCategory])}
                  />
                )}
                {currentCategory === 'shortcuts' && (
                  <ShortcutSettings
                    shortcuts={shortcuts}
                    search={search}
                    setSearch={setSearch}
                    recording={recording}
                    setRecording={setRecording}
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
          aria-labelledby={`${leave}-title`}
          aria-describedby={`${leave}-conflict ${leave}-unsaved`}
          onCancel={event => {
            event.preventDefault();
            decideLeave(false);
          }}
        >
          <h2 id={`${leave}-title`}>{t('settingsLeave')}</h2>
          {conflicting.length > 0 && (
            <p id={`${leave}-conflict`}>
              {t('settingsLeaveConflict', { categories: conflicting.map(category => t(category)) })}
            </p>
          )}
          {leaving.length > 0 && (
            <p id={`${leave}-unsaved`}>
              {t('settingsUnsaved', {
                categories: settingsCategories
                  .filter(category => leaving.includes(category.id))
                  .map(category => t(category.id)),
              })}
            </p>
          )}
          <div className="dialog-actions">
            <button onClick={() => decideLeave(false)}>{t('cancel')}</button>
            {!conflicting.length && <button onClick={() => decideLeave(true)}>{t('dontSave')}</button>}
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
