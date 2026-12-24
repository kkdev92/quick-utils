/**
 * Saying that something is done, when no editor shows it.
 *
 * "Copied", "Secret stored (32 bytes)", "3 snippets loaded": the status bar says
 * it for a moment, and nothing else does. VS Code's Agents window has no status
 * bar, so a message put there is not seen, and in that window the same words are
 * a notification. Before 1.150, VS Code does not say which window it is, and the
 * status bar is told in both.
 *
 * An edit shows for itself. What confirms one goes on calling `status.flash`,
 * because a notification after every transform would only be in the way.
 */

import {
  serviceToken,
  type NotificationService,
  type ServiceToken,
  type StatusBarService,
  type WorkspaceService,
} from '@kkdev92/vscode-ext-kit';

/** Takes what `status.flash` takes: a text that starts with its icon, and how long to show it. */
export type Announce = (text: string, durationMs: number) => void;

export const Announcer: ServiceToken<Announce> = serviceToken<Announce>('quickUtils.announcer');

/** The icon a status bar text starts with. A notification would show it as it is written. */
const LEADING_ICON = /^\$\([\w-]+\) /;

export function createAnnounce({
  status,
  notify,
  workspace,
}: {
  readonly status: StatusBarService;
  readonly notify: NotificationService;
  readonly workspace: WorkspaceService;
}): Announce {
  return (text, durationMs) => {
    if (workspace.isAgentManaged()) {
      notify.info(text.replace(LEADING_ICON, ''), { wait: false });
    } else {
      status.flash(text, durationMs);
    }
  };
}
