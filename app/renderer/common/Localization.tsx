import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Language, createLocalization } from '#packages/localization/index';

const LocalizationContext = createContext(createLocalization(Language.en));
export function Localization({ language, children }: { language: Language; children: ReactNode }) {
  const value = useMemo(() => createLocalization(language), [language]);
  return <LocalizationContext value={value}>{children}</LocalizationContext>;
}
export const useLocalization = () => useContext(LocalizationContext);
