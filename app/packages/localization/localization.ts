import { z } from 'zod';
import {
  decodeMessage,
  findReferenceValues,
  type MessageArguments,
  type MessageId,
  type MessageReference,
  type MessageValue,
  type MessageValues,
} from './messages';
import { english } from './lib/locales/en';
import { chinese } from './lib/locales/zh-CN';

export const languageSchema = z.enum(['en', 'zh-CN']);
export type Language = z.infer<typeof languageSchema>;
export const Language = languageSchema.enum;

export const catalogs: Record<Language, Record<MessageId, string>> = { en: english, 'zh-CN': chinese };

export function createLocalization(language: Language) {
  const separator = language === Language['zh-CN'] ? '、' : ', ';
  const formatValue = (value: MessageValue): string => {
    if (typeof value === 'string' || typeof value === 'number') return String(value);
    if ('message' in value) return localizeText(value.message);
    return value.map(formatValue).join(separator);
  };
  function formatMessage(id: MessageId, values: MessageValues = {}): string {
    return catalogs[language][id].replace(/\{(\w+)\}/g, (_, key: string) => {
      if (!Object.hasOwn(values, key)) throw new Error(`Message ${id} has no value for {${key}}`);
      return formatValue(values[key]);
    });
  }
  function localizeText(value: string): string {
    const input = value.replace(/^Error invoking remote method '[^']+': Error: /, '');
    const read = decodeMessage(input);
    if (read.kind === 'plain') return input;
    if (read.kind === 'malformed') return formatMessage('malformedMessage');
    return formatMessage(read.reference.id, findReferenceValues(read.reference));
  }
  return {
    language,
    t: <K extends MessageId>(id: K, ...args: MessageArguments<K>) => formatMessage(id, args[0]),
    translate: (reference: MessageReference) => formatMessage(reference.id, findReferenceValues(reference)),
    localizeText,
  };
}

export type Translate = ReturnType<typeof createLocalization>['t'];
