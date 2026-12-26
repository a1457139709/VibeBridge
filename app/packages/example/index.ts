import { splitIntoWords } from './lib/impl';

export const toSlug = (title: string) => splitIntoWords(title).join('-').toLowerCase();
