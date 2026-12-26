export type SettingsCategory = 'general' | 'launchCommands' | 'workflows' | 'appearance' | 'shortcuts';

export interface FieldIssue {
  field: string;
  code: 'required' | 'invalid' | 'conflict';
  message: string;
}

export interface SettingsIssue extends FieldIssue {
  category: SettingsCategory;
}
