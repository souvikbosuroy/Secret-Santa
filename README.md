# Secret Santa — refreshed edition

This upgrade preserves the original Santa video/artwork, Teams secret-code workflow, dice interaction and recipient reveal. It removes the public participant-list download and fixes the old greedy assignment dead-end.

## Files

- `index.html` — accessible login, welcome, dice draw and reveal screens.
- `style.css` — responsive Christmas styling, animation and reduced-motion support.
- `script.js` — frontend client; it never downloads participant names or secret codes.
- `backend/Code.gs` — Google Apps Script backend.
- `backend/SETUP.md` — installation and deployment procedure.

## Google Sheet

Use a tab named `Sheet1` with these exact first-row headers:

| A | B | C | D | E |
|---|---|---|---|---|
| Name | Answer | Assigned To | Giver | Timestamp |

Give every participant a unique, random secret code. Existing values in `Assigned To` are retained; the backend validates them before generating any remaining assignments.

## Security improvements

- The API no longer returns participant lists or answers.
- The browser submits a code to the backend; the backend returns only that participant's name, own existing assignment (if any), and a temporary session token.
- Plaintext legacy codes are converted to keyed HMAC-SHA-256 on successful login. The HMAC pepper is stored in Apps Script Script Properties, not in the sheet.
- Assignment requests use a random six-hour session token; the browser cannot choose a giver or recipient.
- The backend uses `LockService` and calculates a full valid matching before writing assignments, preventing self-assignment, duplicate recipients and the greedy end-of-list dead end.
- Existing valid assignments are kept.

## Important limitations

This is a safer Google Apps Script implementation, not a hardened identity platform. Apps Script web apps do not give this project strong rate limiting, bot protection, device-bound sessions or a production WAF. A bearer session token can be used by anyone who obtains it while it remains valid. Keep participant codes unique and hard to guess (random, not names or common words), keep the spreadsheet private, and do not share the API URL outside the site administration process. Cache sessions last up to six hours and may expire earlier under cache eviction. Apps Script quotas and cross-origin browser behaviour should be tested before the live event.

The keyed HMAC makes offline guessing harder without the Script Properties pepper, but it does not make weak codes safe. Use high-entropy codes.

## Quick start

Follow [backend/SETUP.md](backend/SETUP.md) before enabling GitHub Pages. Do not point the live frontend at the new backend until it has been tested with a copied spreadsheet and disposable participants.
