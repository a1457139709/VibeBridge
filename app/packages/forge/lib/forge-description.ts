import type { MergeMethod } from './pull-request';

export interface ForgeCapabilities {
  subIssues: boolean;
  prerequisites: boolean;
  requiredChecks: boolean;
  mergeQueue: boolean;
  mergeMethods: readonly MergeMethod[];
}

export interface ForgePresentation {
  name: string;
  cli: string;
  installUrl: string;
  loginCommand: string;
}

export interface ForgeDescription {
  forge: ForgePresentation;
  capabilities: ForgeCapabilities;
}
