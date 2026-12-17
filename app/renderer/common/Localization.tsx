import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Language } from '../../shared/model';
import { createLocalization } from '../../shared/localization/localization';

const LocalizationContext = createContext(createLocalization(Language.en));
export function Localization({ language, children }: { language: Language; children: ReactNode }) {
  const value = useMemo(() => createLocalization(language), [language]);
  return <LocalizationContext value={value}>{children}</LocalizationContext>;
}
export const useLocalization = () => useContext(LocalizationContext);
