# Interface: languages and keyboard

## Languages

Supported locales are `en` (default) and `zh-TW`. Every main screen has a keyboard-accessible two-way language switch (native radio buttons). The root layout reads the allowlisted `collabedge_locale` cookie, so server HTML and hydration start in the same language. Changing it updates the context, the document `lang` and a one-year SameSite=Lax cookie without a reload or WebSocket reconnect. Unsupported cookie values fall back to English. Page titles, descriptions and the 404 page are rendered in the cookie's language; after a switch, the tab title follows on the next navigation or reload.

`src/i18n/messages.ts` holds English source keys with Traditional Chinese translations; use `useI18n().t(key, values)` with full phrases and named placeholders. User-authored names, descriptions, comments and filenames are never translated. API and socket errors stay in canonical English, and `errorText()` translates recognized messages at render time; unknown errors use a safe general message in Chinese mode. Browser-native validation text, Cloudflare Access pages and Access emails are outside this app's control.

## Theme

Without a choice, pages follow the system light or dark preference. The theme button stores `light` or `dark` in a one-year SameSite=Lax `collabedge_theme` cookie, and the root layout renders it as `data-theme`, so a reload or sign-in keeps the choice without a flash. Any other cookie value is ignored. Printed pages always use the light colors.

## Card dialog

The card dialog uses native `showModal()` so the background is inert. Opening a card from the keyboard moves focus to the close control. Tab and Shift+Tab wrap between enabled controls at the dialog boundaries, while date, select and file inputs keep native navigation and Control/Alt/Meta shortcuts go to the browser ([WAI modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)).

Escape requests closure. Unsaved fields or an unposted comment require choosing keep draft, discard or continue editing, and a pending save prevents closure. Archiving a card with unsaved edits keeps them as a draft on this device. Focus returns to the card button, also in the column the card was moved to from the dialog, or to the board heading if the card was archived.

The draft status above the title and the line below each field always keep their space, so the fields stay still when typing starts. **Save changes** covers only the card's fields: when nothing but a comment is unsent, it points to that comment instead of posting it, and with no change at all it closes the dialog. A change of the open card that the server refused is listed inside the dialog with its text, because the page behind it is inert. If a teammate archives the card or the board meanwhile, or the user's role no longer allows editing, the dialog says so and becomes read-only with the unsent text still there.

These notices are at the top of the dialog, which scrolls to a new one. It also scrolls there each time a change cannot be sent at all, because the board is offline or this device cannot store the draft. Opening a card never scrolls, and does not announce an earlier draft storage error again.

Deleting a comment, removing a file or a member, archiving a card and leaving a workspace need a second click on the same button. The second half of a double-click does not count as that click.

## Board

Each card has a move handle: Space picks it up, arrow keys move it (left and right jump between columns), Space drops it and Escape cancels. Screen readers hear the picked-up card, the destination and, once, the confirmed result. Opening a card clears the result of an earlier move. A card dropped anywhere above the first card of a column becomes the first. Columns can be renamed, moved and removed from **Column options**, which closes on Escape, on a press elsewhere, when focus leaves it or when another column's options open. The forms that add cards and columns empty at once, so the next title can be typed straight away; a refused title is put back in front of it. A card added while the filters hide it is named under the form that added it.

A change waiting for the server is counted beside the workspace link, outside the page layout. Nothing above the columns may appear or disappear while a change is confirmed: the columns would move under a card being dragged and it would land in the wrong place. For the same reason, **Export board JSON** explains over the page why it has to wait. The button stays focusable and pressable then, marked `aria-disabled`.

People who come and go do not move the columns either. Their avatars stay on one line, on a phone beside the brand, and those that do not fit are left out.

**Board settings** opens above the columns and closes on a second press; opened again, it starts from the current name. **Activity** opens below the columns, because its entries grow as changes are confirmed, and moves focus to its heading.

Conflicts, refused changes and connection errors appear above the columns. While none of them is on screen and no card is open, a small bar at the edge of the screen shows what the first one says, and **View details** scrolls to it and focuses it. The page never scrolls there by itself. The bar takes the top edge unless that would cover the control in use or the notice is further down.

A malformed board link gets the 404 page and status from the server. A well-formed link to a board that does not exist shows the same page in the browser. Any other failure to open a board shows the page header, a heading and the reason, with **Try again** unless access was denied. The tab title matches in each case.

## Verification and open items

`e2e/board-accessibility.spec.ts` runs at 1280×720, and at 390×844 with reduced motion, in Chromium, Firefox and WebKit. It covers initial focus, tab boundaries, unsaved Escape confirmation, focus restoration also after a move to another column, the archive fallback, fields that stay still while typing, long titles, closing the column options and opening the activity panel. `e2e/i18n.spec.ts` covers persistence, server-rendered Chinese, titles, the 404 page, fallback, retained drafts and active sockets. `e2e/theme.spec.ts` covers the system preference and the saved choice. Physical-device Safari, screen readers and a full WCAG audit have not been checked.
