import { splitWords } from './lib/impl';

export function formatInitials(name: string): string {
  return splitWords(name)
    .map(word => word.charAt(0).toUpperCase())
    .join('');
}
