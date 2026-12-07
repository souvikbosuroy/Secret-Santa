# Backend setup and migration

## 1. Back up the live data

1. Open the Google Sheet used by last year's Secret Santa.
2. Make a complete copy before changing anything.
3. Confirm the tab is named `Sheet1`.
4. Confirm the first row has these exact headers: `Name | Answer | Assigned To | Giver | Timestamp`.
5. Keep the old Apps Script project and deployment until the new version has passed testing.

## 2. Create the new bound Apps Script project

1. Open the copied spreadsheet.
2. Choose Extensions → Apps Script. This creates a script bound to that spreadsheet.
3. Replace the editor contents with `backend/Code.gs`.
4. Save the project.

This project can be standalone or bound. Because your Apps Script project is named "Secret Santa API New", it may be standalone. The updated backend supports both. For a standalone project, configure the spreadsheet ID as described below.

## 3. Connect the Google Sheet (required for standalone projects)

1. Open the participant Google Sheet.
2. Copy the ID from its URL: the long value between `/d/` and `/edit`.
   Example URL: `https://docs.google.com/spreadsheets/d/SPREADSHEET_ID/edit#gid=0`.
3. In Apps Script, open **Project Settings** (gear icon).
4. Under **Script properties**, click **Add script property**.
5. Set property name to `SPREADSHEET_ID`.
6. Set its value to the copied spreadsheet ID, then save.
7. Ensure the Google account that owns/runs the Apps Script has Editor access to that spreadsheet.

The backend now opens that exact spreadsheet using `SpreadsheetApp.openById()`. It no longer depends on an active spreadsheet being available.

## 4. Deploy as a web app

1. Select Deploy → New deployment.
2. Choose type: Web app.
3. Execute as: Me.
4. Who has access: Anyone.
5. Deploy, authorize the script, and copy the URL ending in `/exec`.
6. The deployed `/exec` URL is already configured in `script.js` on the `main` branch. Confirm it matches the Web app URL shown in your Apps Script deployment dialog before testing.
7. After any backend code change, choose Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy. Editing the editor alone does not update the live /exec deployment.

The endpoint must be publicly reachable for a static GitHub Pages site to call it. Its GET route returns only an online status; it does not return participant details. POST actions validate codes and draw sessions.

## 5. Code migration

On the first successful login for a participant, the backend changes that participant's legacy plaintext code in column B to a keyed HMAC-SHA-256 value. The secret pepper is stored in Apps Script Script Properties. Make the spreadsheet backup first. Existing assignments in column C are not cleared or randomized again.

Do not manually change column B after a participant has logged in unless you are deliberately resetting their credential and understand that the value must be a plaintext code for its first login.

## 6. Safe test procedure

Use only the copied spreadsheet and disposable participant names/codes. Test:

- Valid code: login succeeds and shows only that participant's name.
- Invalid code: login is rejected.
- Sheet/API: no endpoint returns all names, codes or recipient assignments.
- First draw: all pending assignments form a complete no-self/no-duplicate mapping.
- Returning login: the same participant sees the same assigned recipient.
- Duplicate draw request: it returns the existing assignment rather than assigning again.
- Existing assignments: valid previous assignments are preserved.
- Invalid legacy assignments: inconsistent data produces an organiser-facing error; it is not silently overwritten.
- Two participants drawing simultaneously: the lock prevents concurrent writes from racing.
- Browser network panel: only the submitted login code or session token appears in request payloads; no participant list is downloaded.

Google Apps Script's ContentService may redirect responses. Test the POST call from the exact GitHub Pages origin and browser you will use on event day. If the browser reports a CORS or redirect error, do not work around it with `no-cors` (the response cannot then be read); use a backend/API host with explicit CORS support.

## 7. Publish on GitHub Pages

1. Open the repository Settings → Pages.
2. Choose Deploy from a branch.
3. Select `upgrade/secure-secret-santa` and the root folder.
4. Save and wait for the Pages deployment.
5. Test the published URL with the copied sheet and test codes before distributing it.

Do not enable the production event until the configured deployment URL, CORS flow, sheet mapping and matching tests pass.
