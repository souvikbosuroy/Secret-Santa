# Secret Santa — organiser-managed edition

A Christmas Secret Santa game with organiser-only registration, emailed one-time-style secret codes, and private per-participant recipient reveals.

## Features

- Participant login using emailed personal codes.
- Organiser dashboard protected by a server-side shared secret.
- Add participants by name and email; Apps Script emails their generated code.
- Resend code rotates the old code.
- Participant codes are stored as keyed HMAC-SHA-256 hashes, not plaintext.
- Complete randomized no-self/no-duplicate matching is stored in a hidden private spreadsheet tab.
- Each participant's recipient is written to the visible Sheet1 only when that participant rolls.
- Repeated rolls return the same recipient.
- Organiser can reset an old bulk draw before starting a fresh event.

## Files

- index.html — participant flow and organiser dashboard.
- style.css — responsive Christmas styling.
- script.js — frontend API client.
- backend/Code.gs — Google Apps Script backend.
- backend/SETUP.md — full setup, permissions, deployment and test instructions.

## Spreadsheet

Sheet1 must contain the headers:
Name | Answer | Assigned To | Giver | Timestamp

The backend adds Email in column F if missing. It also creates a hidden __SS_PRIVATE tab to store the assignment mapping. Keep the spreadsheet shared only with trusted organisers; hidden tabs are not protected from spreadsheet editors.

## Important setup

Configure Script Properties:
- SPREADSHEET_ID
- ADMIN_SECRET (long unique random organiser password)
- SECRET_SANTA_CODE_PEPPER (generated automatically; do not delete after codes are hashed)

Run authorizeSecretSantaServices once from the Apps Script editor as the owner to authorize spreadsheet and email access. Then deploy a new Web App version, execute as owner, access Anyone.

Follow backend/SETUP.md before using the live participant list.

## Legacy migration warning

The old backend populated every participant's Assigned To cell on the first roll. If that happened, back up the spreadsheet and use the organiser dashboard's reset action before the new draw. It clears old recipient/giver/timestamp values while retaining participant names, email addresses and hashed codes. Do this only if the previous draw is being discarded.

## Security and operational limitations

The admin password is a shared organiser credential; anyone who obtains it can add participants or reset the draw. Apps Script email quotas apply. The hidden private tab is private from the website API but visible to spreadsheet editors. Apps Script cache sessions may expire early. Apps Script does not provide strong rate limiting or bot protection. Test with a copied spreadsheet and disposable email addresses before the event.
