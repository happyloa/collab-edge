# Interface: languages and keyboard

## Languages

Supported locales are `en` (default) and `zh-TW`. Every main screen has a keyboard-accessible two-way language switch (native radio buttons). The root layout reads the allowlisted `collabedge_locale` cookie, so server HTML and hydration start in the same language. Changing it updates the context, the document `lang` and a one-year SameSite=Lax cookie without a reload or WebSocket reconnect. Unsupported cookie values fall back to English. Page titles, descriptions and the 404 page are rendered in the cookie's language; after a switch, the tab title follows on the next navigation or reload.

`src/i18n/messages.ts` holds English source keys with Traditional Chinese translations; use `useI18n().t(key, values)` with full phrases and named placeholders. User-authored names, descriptions, comments and filenames are never translated. API and socket errors stay in canonical English, and `errorText()` translates recognized messages at render time; unknown errors use a safe general message in Chinese mode. Browser-native validation text, Cloudflare Access pages and Access emails are outside this app's control.

## Theme

Without a choice, pages follow the system light or dark preference. The theme button stores `light` or `dark` in a one-year SameSite=Lax `collabedge_theme` cookie, and the root layout renders it as `data-theme`, so a reload or sign-in keeps the choice without a flash. Any other cookie value is ignored.

## Card dialog

The card dialog uses native `showModal()` so the background is inert. Opening a card from the keyboard moves focus to the close control. Tab and Shift+Tab wrap between enabled controls at the dialog boundaries, while date, select and file inputs keep native navigation and Control/Alt/Meta shortcuts go to the browser ([WAI modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)).

Escape requests closure. Unsaved fields or an unposted comment require choosing keep draft, discard or continue editing, and a pending save prevents closure. Archiving a card with unsaved edits keeps them as a draft on this device. Focus returns to the card button, or to the board heading if the card was archived.

## Board

Each card has a move handle: Space picks it up, arrow keys move it (left and right jump between columns), Space drops it and Escape cancels. Screen readers hear the picked-up card, the destination and the confirmed result. Columns can be renamed, moved and removed from **Column options**, which closes on Escape, on a press elsewhere or when another column's options open.

A change waiting for the server is counted beside the workspace link, outside the page layout. Nothing above the columns may appear or disappear while a change is confirmed: the columns would move under a card being dragged and it would land in the wrong place.

## Verification and open items

`e2e/board-accessibility.spec.ts` runs at 1280×720, and at 390×844 with reduced motion, in Chromium, Firefox and WebKit. It covers initial focus, tab boundaries, unsaved Escape confirmation, focus restoration, the archive fallback and closing the column options. `e2e/i18n.spec.ts` covers persistence, server-rendered Chinese, titles, the 404 page, fallback, retained drafts and active sockets. `e2e/theme.spec.ts` covers the system preference and the saved choice. Physical-device Safari, screen readers and a full WCAG audit have not been checked.
