import { z } from 'zod';

export interface ForgeLabel {
  name: string;
  color: string;
}

export interface ForgeLinks {
  issuePrefix: string;
  pullRequestPrefix: string;
}
export interface ForgeComment {
  author: string | null;
  createdAt: string;
  html: string;
}

export const itemNumberSchema = z.number().int().positive();
export const itemsPerRead = 100;
