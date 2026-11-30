import { checkRelativePath, type LocalizationService } from '@kkdev92/vscode-ext-kit';

/** Explains why a glob cannot be matched relative to the workspace folders. */
export function validateWorkspaceGlob(
  value: string,
  l10n: LocalizationService
): string | undefined {
  const problem = checkRelativePath(value.trim());
  if (problem === 'empty') {
    return l10n.t('Enter a glob pattern.');
  }
  if (problem !== undefined) {
    return l10n.t('Use a workspace-relative glob without parent directories.');
  }
  return undefined;
}
