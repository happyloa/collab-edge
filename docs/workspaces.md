# Workspaces

## Management

`Dashboard` owns workspace selection, queries and mutation coordination. `Members` handles invitations, roles, removal, ownership transfer and leaving a workspace; removing a member and leaving each need a second, confirming click. The board list is read again on every visit, so renames and archives made on a board show at once. `DeleteAccount` handles password confirmation and deletion progress. Shared response types live in `components/workspace/types.ts`.

The shared demo workspace cannot be left: nobody can sign in as its owner to invite a demo identity back. The server refuses the request, and the detail response reports `canLeave: false` so the screen hides the button. A demo sign-in also puts back an Alice or Bob membership that was lost before this rule existed.

The selected workspace is kept in the address as `?workspace=<id>`, so a reload, the browser's Back button and the links on a board return to it. Selecting, creating or leaving a workspace replaces the address without a navigation, and a new workspace opens straight away. An unknown id falls back to the first workspace in the list; being sent to sign in drops the id.

Each workspace action sets a synchronous pending guard before sending, and controls stay disabled until the request and the query refresh finish; sign-out also waits for it. Keyboard focus then returns to the control that sent the request, if it is still there; `useRestoredFocus` does the same wherever a control is disabled while its request runs, such as account deletion, backup restore, sign-in and board export. Failed requests keep their inputs, scroll the error into view and are retried with the same button that sent them; **Try again** appears only for a page that failed to load. After a lost connection or a server error the lists are read again, because the change may have been saved, and also after a refusal with 403, 404 or 409, because this page may be out of date. While the browser is offline that read fails instead of waiting, so the controls come back; the lists are read once more when the connection returns. Forms reset when the selected workspace changes, creating an active board clears the archive filter, and a workspace that is no longer accessible falls back to one from the refreshed list. Server authorization, password checks, transaction guards and quotas remain authoritative.

## Capacity

Owners can open **Capacity and limits** on the workspace screen. It shows members and boards (including archived ones) and, per board, columns, retained and archived cards, comments, the busiest card's comment count and accepted changes. The counters use the same limits as the server: archived data keeps counting, and each board has a lifetime cap of 5,000 accepted changes, separate from the shared daily mutation budget.

An account can own 3 workspaces, and a workspace holds 10 members (the owner included) and 5 boards (archived ones included). A request beyond one of these caps is refused with a message that names it, because waiting does not free capacity. The general "try again later" message is reserved for the budgets shared by the whole site.

`GET /api/workspaces/:workspaceId/usage` requires a session plus both canonical ownership and an OWNER membership, authorized inside one D1 batch. It returns indexed SQL aggregates only (no descriptions or comments), is read when the panel opens, and is not polled or retried automatically.

The panel shows application capacity, not Cloudflare usage or remaining free-plan allowances; shared site budgets can reject a change even when the workspace has room (see [security](security.md)). It does not delete data or reset quotas. Owners can clear old activity details with [event retention](event-retention.md) or [restore a JSON backup into a new board](board-backups.md); neither resets lifetime counters.

## Verification

Workers tests cover archived counts, exhausted card and comment quotas, ownership and role changes, and isolation from other workspaces. React and Chromium scenarios cover the submission guard, retained inputs and focus after failure, workspace switching and the address, new-board visibility, on-demand capacity reads and duplicate React keys.
