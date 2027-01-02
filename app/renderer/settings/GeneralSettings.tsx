import { useLocalization } from '../common/Localization';
import { languageSchema } from '#packages/localization/index';
import type { Settings } from '#packages/settings/domain';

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
          const chosenLanguage = languageSchema.options.find(language => language === event.target.value);
          if (chosenLanguage) changeDraft({ language: chosenLanguage });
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
