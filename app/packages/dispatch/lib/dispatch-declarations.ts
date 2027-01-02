import { z } from 'zod';
import { panelTypes, type PanelType, type StatusReportingType } from '#packages/panel-types/index';
import { DispatchMethod } from './dispatch-method';

interface DispatchDeclaration {
  buildSkillInvocation(skill: string, args: string): string;
  methods: { new: readonly DispatchMethod[]; existing: readonly DispatchMethod[] };
}

const submitOrFillAnywhere = {
  new: [DispatchMethod.submit, DispatchMethod.fill],
  existing: [DispatchMethod.submit, DispatchMethod.fill],
} as const;

const submitAnywhereFillExisting = {
  new: [DispatchMethod.submit],
  existing: [DispatchMethod.submit, DispatchMethod.fill],
} as const;

export const dispatchDeclarations = {
  claude: {
    buildSkillInvocation: (skill, args) => `/${skill} ${args}`,
    methods: submitOrFillAnywhere,
  },
  codex: {
    buildSkillInvocation: (skill, args) => `$${skill} ${args}`,
    methods: submitOrFillAnywhere,
  },
  pi: {
    buildSkillInvocation: (skill, args) => `/skill:${skill} ${args}`,
    methods: submitOrFillAnywhere,
  },
  opencode: {
    buildSkillInvocation: (skill, args) => `@${skill} ${args}`,
    methods: submitOrFillAnywhere,
  },
  copilot: {
    buildSkillInvocation: (skill, args) => `/${skill} ${args}`,
    methods: submitAnywhereFillExisting,
  },
  antigravity: {
    buildSkillInvocation: (skill, args) => `/${skill} ${args}`,
    methods: submitAnywhereFillExisting,
  },
} as const satisfies Record<StatusReportingType, DispatchDeclaration>;

export type DispatchableType = keyof typeof dispatchDeclarations;

export const isDispatchableType = (type: PanelType): type is DispatchableType =>
  Object.hasOwn(dispatchDeclarations, type);
export const dispatchableTypes = panelTypes.filter(isDispatchableType);
export const dispatchableTypeSchema = z.enum(dispatchableTypes);
export const DispatchableType = dispatchableTypeSchema.enum;
