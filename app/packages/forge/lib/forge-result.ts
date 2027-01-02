import { encodeMessage } from '#packages/localization/messages';

export type ForgeError =
  | { kind: 'notInstalled' }
  | { kind: 'loggedOut'; detail: string }
  | { kind: 'inaccessible'; detail: string; account: string | null }
  | { kind: 'transient'; detail: string };

export type ForgeResult<T> = { ok: true; value: T } | { ok: false; error: ForgeError };
export const toForgeErrorMessage = (error: ForgeError, cli: string) =>
  error.kind === 'notInstalled' ? encodeMessage('forgeNotInstalled', { cli }) : error.detail;
