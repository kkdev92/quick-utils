import type { ActiveEditor } from '@kkdev92/vscode-ext-kit';

import type { Services } from '../core/services';

/**
 * Bind a pending edit to the document and ranges the user started with.
 * The same URI and version can refer to a different document after a reopen.
 * Check synchronously just before sending the edit.
 */
export function captureEditTarget(
  editor: ActiveEditor,
  selection: 'primary' | 'all'
): () => boolean {
  const document = editor.document;
  const version = document.version;
  const ranges = editor.selections;
  const count = selection === 'primary' ? 1 : ranges.length;
  return () => {
    if (document.isClosed || editor.document !== document || document.version !== version) {
      return false;
    }
    const current = editor.selections;
    if (selection === 'all' && current.length !== count) {
      return false;
    }
    for (let i = 0; i < count; i++) {
      const before = ranges[i];
      const after = current[i];
      if (before === undefined || after === undefined ||
          before.start.line !== after.start.line || before.start.character !== after.start.character ||
          before.end.line !== after.end.line || before.end.character !== after.end.character) {
        return false;
      }
    }
    return true;
  };
}

export async function warnTargetChanged({ notify, l10n }: Pick<Services, 'notify' | 'l10n'>): Promise<void> {
  await notify.warn(l10n.t('The document or selection changed. Run the command again.'));
}
