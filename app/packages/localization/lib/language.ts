import { z } from 'zod';

export const languageSchema = z.enum(['en', 'zh-CN']);
export type Language = z.infer<typeof languageSchema>;
export const Language = languageSchema.enum;
