import { useLocalization } from '../common/Localization';
import {
  formatShortcut,
  shortcutActionSchema,
  toShortcutBinding,
  findShortcutConflicts,
  shortcutNames,
  hasNoShortcutModifier,
  type ShortcutAction,
} from '#packages/settings/shortcuts';
import { buildDefaultSettings, type Settings } from '#packages/settings/domain';

export function ShortcutSettings({
  shortcuts,
  search,
  setSearch,
  recordingAction,
  setRecordingAction,
  formatFieldError,
  changeDraft,
}: {
  shortcuts: Settings['shortcuts'];
  search: string;
  setSearch(search: string): void;
  recordingAction: ShortcutAction | undefined;
  setRecordingAction(action?: ShortcutAction): void;
  formatFieldError(field: string): string;
  changeDraft(patch: Partial<Settings>): void;
}) {
  const { t, localizeText } = useLocalization();
  const defaults = buildDefaultSettings().shortcuts;
  const conflicts = findShortcutConflicts(shortcuts);
  const conflictColors = ['#bb493b', '#8960b4', '#33778f', '#927127', '#b14178', '#467944', '#5559b4', '#b56722'];
  const query = search.trim().toLowerCase();
  const actions = shortcutActionSchema.options.filter(action =>
    `${localizeText(shortcutNames[action])} ${shortcuts[action]} ${formatShortcut(shortcuts[action])}`
      .toLowerCase()
      .includes(query),
  );
  return (
    <>
      <p className="muted">{t('shortcutHelp')}</p>
      <div className="shortcut-search">
        <input
          aria-label={t('shortcutSearch')}
          placeholder={t('shortcutSearch')}
          value={search}
          onChange={event => setSearch(event.target.value)}
        />
      </div>
      <p className="muted">{t('shortcutCount', { count: actions.length })}</p>
      {actions.map(action => {
        const conflictIndex = conflicts.findIndex(group => group.actions.includes(action));
        const conflict = conflicts[conflictIndex];
        const fieldError = formatFieldError(`shortcuts.${action}`);
        return (
          <div
            className={`shortcut-row ${conflict ? 'shortcut-conflict' : ''}`}
            key={action}
            style={conflict ? { '--conflict-color': conflictColors[conflictIndex] } : undefined}
          >
            <div>
              <label htmlFor={`shortcut-${action}`}>{localizeText(shortcutNames[action])}</label>
              <small>{t('shortcutDefault', { binding: formatShortcut(defaults[action]) })}</small>
              {fieldError && (
                <p id={`conflict-${action}`} className="shortcut-conflict-message error-text">
                  {fieldError}
                </p>
              )}
            </div>
            <input
              id={`shortcut-${action}`}
              data-settings-field={`shortcuts.${action}`}
              data-shortcut-recorder
              aria-invalid={!!fieldError || undefined}
              aria-describedby={fieldError ? `conflict-${action}` : undefined}
              data-hint={shortcuts[action]}
              readOnly
              value={recordingAction === action ? t('shortcutRecording') : formatShortcut(shortcuts[action])}
              onFocus={() => setRecordingAction(action)}
              onBlur={() => setRecordingAction(undefined)}
              onKeyDown={event => {
                if (event.key === 'Tab' && hasNoShortcutModifier(event)) return;
                event.preventDefault();
                event.stopPropagation();
                if (event.key === 'Escape') {
                  setRecordingAction(undefined);
                  event.currentTarget.blur();
                  return;
                }
                if (event.repeat) return;
                const binding = toShortcutBinding(event.nativeEvent);
                if (!binding) return;
                changeDraft({ shortcuts: { ...shortcuts, [action]: binding } });
                setRecordingAction(undefined);
                event.currentTarget.blur();
              }}
            />
          </div>
        );
      })}
      <p className="muted shortcut-help">{t('shortcutScope')}</p>
    </>
  );
}
