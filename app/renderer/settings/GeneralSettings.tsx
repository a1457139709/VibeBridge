import { useLocalization } from '../../packages/localization/renderer';
import { type Settings } from '../../shared/model';
import { languageSchema } from '../../packages/localization/localization';

export function GeneralSettings({
  language,
  formatFieldError,
  changeDraft,
}: {
  language: Settings['language'];
  formatFieldError(field: string): string;
  changeDraft(patch: Partial<Settings>): void;
}) {
  const { t } = useLocalization();
  return (
    <>
      <label htmlFor="interface-language">{t('language')}</label>
      <select
        id="interface-language"
        data-settings-field="language"
        value={language}
        onChange={event => {
          const chosen = languageSchema.options.find(language => language === event.target.value);
          if (chosen) changeDraft({ language: chosen });
        }}
      >
        <option value="en" lang="en">
          English
        </option>
        <option value="zh-CN" lang="zh-CN">
          简体中文
        </option>
      </select>
      <p className="muted">{t('languageHelp')}</p>
      {formatFieldError('language') && (
        <p className="error-text" role="alert">
          {formatFieldError('language')}
        </p>
      )}
    </>
  );
}
