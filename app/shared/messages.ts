import { z } from 'zod';
import { english } from './localization/locales/en';
import { parseJsonText } from './json-text';

export type MessageId = keyof typeof english;
export type MessageValue = string | number | { message: string } | readonly MessageValue[];
export type MessageValues = Record<string, MessageValue>;
type FieldName<T extends string> = T extends `${string}{${infer Field}}${infer Rest}` ? Field | FieldName<Rest> : never;
export type MessageArguments<K extends MessageId> = [FieldName<(typeof english)[K]>] extends [never]
  ? [values?: never]
  : [values: Record<FieldName<(typeof english)[K]>, MessageValue>];

export type MessageReference = {
  [K in MessageId]: [FieldName<(typeof english)[K]>] extends [never]
    ? { id: K }
    : { id: K; values: Record<FieldName<(typeof english)[K]>, MessageValue> };
}[MessageId];

const messagePrefix = 'VibeBridge.message:';

const extractMessageFields = (id: MessageId) => [
  ...new Set(Array.from(english[id].matchAll(/\{(\w+)\}/g), match => match[1])),
];

const messageValueSchema: z.ZodType<MessageValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.object({ message: z.string() }), z.array(messageValueSchema).readonly()]),
);
const envelopeSchema = z.object({
  id: z.string(),
  values: z.record(z.string(), messageValueSchema).optional(),
});
const isMessageId = (id: string): id is MessageId => Object.hasOwn(english, id);
const referenceSchema = z.custom<MessageReference>(value => {
  const parsed = envelopeSchema.safeParse(value);
  if (!parsed.success || !isMessageId(parsed.data.id)) return false;
  const { values = {} } = parsed.data;
  return extractMessageFields(parsed.data.id).every(field => Object.hasOwn(values, field));
});

export const findReferenceValues = (reference: MessageReference): MessageValues | undefined =>
  'values' in reference ? reference.values : undefined;

const toEnvelope = (id: MessageId, values: MessageValues | undefined) =>
  messagePrefix + JSON.stringify(referenceSchema.parse({ id, values }));
export function encodeMessage<K extends MessageId>(id: K, ...args: MessageArguments<K>): string {
  return toEnvelope(id, args[0]);
}
export function encodeReference(reference: MessageReference): string {
  return toEnvelope(reference.id, findReferenceValues(reference));
}

export type DecodedMessage =
  | { kind: 'message'; reference: MessageReference }
  | { kind: 'plain' }
  | { kind: 'malformed' };

export function decodeMessage(text: string): DecodedMessage {
  if (!text.startsWith(messagePrefix)) return { kind: 'plain' };
  const parsed = parseJsonText(text.slice(messagePrefix.length), referenceSchema);
  return parsed.success ? { kind: 'message', reference: parsed.data } : { kind: 'malformed' };
}

export const toNestedMessage = (text: string): MessageValue => ({ message: text });
