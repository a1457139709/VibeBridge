import { useLocalization } from '../common/Localization';
import { defaultLayoutSchema, type Settings, Coexistence, coexistenceSchema, themeSchema } from '../../shared/model';

export function AppearanceSettings({
  draft,
  savedTheme,
  startupTheme,
  formatFieldError,
  changeDraft,
  submit,
}: {
  draft: Settings;
  savedTheme: Settings['theme'];
  startupTheme: Settings['theme'];
  formatFieldError(field: string): string;
  changeDraft(patch: Partial<Settings>): void;
  submit(): void;
}) {
  const { t } = useLocalization();
  const { theme, defaultLayout } = draft;
  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        submit();
      }}
    >
      <h2>{t('theme')}</h2>
      <p className="muted">{t('themeHelp')}</p>
      <div
        className="radio-options"
        role="radiogroup"
        aria-label={t('theme')}
        data-settings-field="theme"
        tabIndex={-1}
        aria-invalid={!!formatFieldError('theme') || undefined}
        aria-describedby={formatFieldError('theme') ? 'theme-error' : undefined}
      >
        {themeSchema.options.map(option => (
          <label key={option}>
            <input
              type="radio"
              name="theme"
              value={option}
              checked={theme === option}
              onChange={() => changeDraft({ theme: option })}
            />
            {t(({ system: 'themeSystem', dark: 'themeDark', light: 'themeLight' } as const)[option])}
          </label>
        ))}
      </div>
      {formatFieldError('theme') && (
        <p id="theme-error" className="error-text" role="alert">
          {formatFieldError('theme')}
        </p>
      )}
      {savedTheme !== startupTheme && (
        <p className="restart-notice" role="status">
          {t('themeRestart')}
        </p>
      )}
      <hr />
      <label htmlFor="default-layout">{t('defaultLayout')}</label>
      <select
        id="default-layout"
        data-settings-field="defaultLayout"
        aria-invalid={!!formatFieldError('defaultLayout') || undefined}
        aria-describedby={formatFieldError('defaultLayout') ? 'layout-error' : undefined}
        value={defaultLayout}
        onChange={event => {
          const chosen = defaultLayoutSchema.options.find(layout => layout === event.target.value);
          if (chosen) changeDraft({ defaultLayout: chosen });
        }}
      >
        <option value="auto">{t('layoutAuto')}</option>
        <option value="row">{t('layoutRow')}</option>
        <option value="column">{t('layoutColumn')}</option>
      </select>
      {formatFieldError('defaultLayout') && (
        <p id="layout-error" className="error-text" role="alert">
          {formatFieldError('defaultLayout')}
        </p>
      )}
      <p className="muted">{t('layoutHelp')}</p>
      <hr />
      <h2 id="sidebar-coexistence">{t('sidebarCoexistence')}</h2>
      <div
        className="radio-options"
        role="radiogroup"
        aria-labelledby="sidebar-coexistence"
        data-settings-field="sidebarCoexistence"
        tabIndex={-1}
        aria-invalid={!!formatFieldError('sidebarCoexistence') || undefined}
        aria-describedby={formatFieldError('sidebarCoexistence') ? 'sidebar-coexistence-error' : undefined}
      >
        {coexistenceSchema.options.map(option => (
          <label key={option}>
            <input
              type="radio"
              name="sidebarCoexistence"
              value={option}
              checked={draft.sidebarCoexistence === option}
              onChange={() => changeDraft({ sidebarCoexistence: option })}
            />
            <span>
              <b>{t(option === Coexistence.squeeze ? 'sidebarSqueeze' : 'sidebarOverlay')}</b>
              {t(option === Coexistence.squeeze ? 'sidebarSqueezeHelp' : 'sidebarOverlayHelp')}
            </span>
          </label>
        ))}
      </div>
      {formatFieldError('sidebarCoexistence') && (
        <p id="sidebar-coexistence-error" className="error-text" role="alert">
          {formatFieldError('sidebarCoexistence')}
        </p>
      )}
      <hr />
      <h2 id="detail-coexistence">{t('detailCoexistence')}</h2>
      <div
        className="radio-options"
        role="radiogroup"
        aria-labelledby="detail-coexistence"
        data-settings-field="detailCoexistence"
        tabIndex={-1}
        aria-invalid={!!formatFieldError('detailCoexistence') || undefined}
        aria-describedby={formatFieldError('detailCoexistence') ? 'detail-coexistence-error' : undefined}
      >
        {[Coexistence.overlay, Coexistence.squeeze].map(option => (
          <label key={option}>
            <input
              type="radio"
              name="detailCoexistence"
              value={option}
              checked={draft.detailCoexistence === option}
              onChange={() => changeDraft({ detailCoexistence: option })}
            />
            <span>
              <b>{t(option === Coexistence.overlay ? 'detailOverlay' : 'detailSqueeze')}</b>
              {t(option === Coexistence.overlay ? 'detailOverlayHelp' : 'detailSqueezeHelp')}
            </span>
          </label>
        ))}
      </div>
      {formatFieldError('detailCoexistence') && (
        <p id="detail-coexistence-error" className="error-text" role="alert">
          {formatFieldError('detailCoexistence')}
        </p>
      )}
      <p className="muted">{t('detailCoexistenceNote')}</p>
    </form>
  );
}
