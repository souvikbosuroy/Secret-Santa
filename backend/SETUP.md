# Secret Santa — organiser registration and private draw setup

## Before changing the live game

1. Make a copy of the participant spreadsheet as a backup.
2. Confirm the Apps Script owner's Google account has Editor access to the spreadsheet.
3. Do not publish the organiser password or share it with participants.
4. If the old version populated every recipient in the Assigned To column, use the organiser dashboard's **Clear previous draw & prepare new draw** action once, before anyone starts the new draw. This clears only old assignment/giver/timestamp cells; participant names, emails and login-code hashes remain.

## 1. Spreadsheet structure

Use a tab named Sheet1. Required first-row headers:

Name | Answer | Assigned To | Giver | Timestamp

The backend automatically adds an Email header in column F if it is missing. Existing participant rows are retained.

A second hidden tab named __SS_PRIVATE is created automatically. It stores the full draw mapping and reveal status. The public API never returns this mapping. Keep the spreadsheet private and share it only with trusted organisers; hidden tabs are not a security boundary against spreadsheet editors.

## 2. Configure Apps Script properties

Open the existing Apps Script project, then Project Settings → Script properties. Add:

| Property | Value |
|---|---|
| SPREADSHEET_ID | The ID from the Google Sheet URL |
| ADMIN_SECRET | A long, unique organiser password (at least 32 random characters) |

Do not use your Google password. Generate a unique random secret and keep it in a password manager. Never put it in GitHub, the website source, email, or this chat.

SECRET_SANTA_CODE_PEPPER is generated automatically on first use. Do not delete or change it after participant codes have been hashed; doing so invalidates existing codes.

## 3. Replace and authorize the backend

1. Open the Apps Script project.
2. Replace Code.gs with the current backend/Code.gs from this repository.
3. Save.
4. In the function dropdown, select authorizeSecretSantaServices.
5. Click Run and approve the requested spreadsheet and email permissions as the script owner.
6. Check the execution log. It should show the connected spreadsheet name and remaining email quota.

The authorization helper does not send an email. It only prompts for required Google permissions and verifies spreadsheet access.

## 4. Deploy the backend

1. Select Deploy → Manage deployments.
2. Click the pencil icon for the existing Web App deployment.
3. Select New version.
4. Execute as: Me.
5. Who has access: Anyone (needed for the public GitHub Pages site).
6. Click Deploy.

Keep the current /exec URL. The frontend is configured to use the deployment URL supplied by the organiser.

## 5. Organiser dashboard

1. Open the GitHub Pages Secret Santa website.
2. Click Organiser access below the participant login.
3. Enter the ADMIN_SECRET you configured in Script properties.
4. Add each participant's name and email.
5. Click Add participant & send code.

The backend:
- checks for duplicate participant names and email addresses;
- generates a unique random code;
- stores only a keyed HMAC hash in the Answer column;
- emails the original code using MailApp;
- adds the participant row only if email sending succeeds.

The dashboard lists name, email, reveal status and code-delivery actions. For existing Sheet1 participants whose Email cell is blank, enter an address in that row and click Save & send code; the backend saves the address and emails a fresh code. For participants who already have an email, Resend code rotates the code and invalidates the previous one. The dashboard does not show stored code hashes or recipient assignments. Google Apps Script daily email quotas apply; the dashboard displays the remaining recipient quota.

Registration is locked after the first draw has been initialized. Add everyone before anyone rolls.

## 6. Private, staged assignment reveal

When the first participant rolls:
1. The backend validates all participant names.
2. It creates one complete random matching with no self-assignment and no duplicate recipients.
3. It stores the complete mapping in the hidden __SS_PRIVATE tab.
4. It does not write the pending participants' recipients into Sheet1.

When a participant rolls:
- only that participant's row is written to Assigned To, Giver and Timestamp;
- only that participant's recipient is returned to their browser;
- later participants reveal their own assignments when they roll;
- a repeated roll returns the same recipient.

The draw is protected by Apps Script LockService to prevent simultaneous first-roll requests from creating competing mappings.

Important: the hidden tab is private from the website/API, not from spreadsheet editors. Restrict spreadsheet access to organisers. Do not publish or share the spreadsheet.

## 7. Migrating from the old bulk-assignment version

The old backend wrote every assignment into Sheet1 at the first roll. If that happened, the old values are already visible to anyone with spreadsheet access and cannot be made unseen.

Before starting the new staged draw:
1. Back up the spreadsheet.
2. Sign in to the organiser dashboard.
3. Click Clear previous draw & prepare new draw.
4. Confirm the warning.

This clears the old Assigned To, Giver and Timestamp cells and clears the private draw mapping, but keeps participant names, email addresses and code hashes. The next participant's roll will initialise a new private mapping.

Do not use this reset after the new draw has started or after participants have received their new results, unless you intentionally want to cancel and rerun the entire event.

## 8. Test before sharing

Use a copied spreadsheet and disposable email addresses first.

- Set SPREADSHEET_ID to the test copy and set an ADMIN_SECRET.
- Run authorizeSecretSantaServices.
- Deploy a new version.
- Sign into Organiser access and add two or more test participants.
- Confirm each receives a code.
- Log in with one code and roll. Confirm only that participant's row in Sheet1 is filled.
- Confirm the other participants' Assigned To cells remain blank.
- Roll as a second participant and confirm they receive a different recipient.
- Verify no participant receives themselves and no recipient is duplicated.
- Try the same roll twice; the recipient must remain unchanged.
- Test simultaneous rolls from two browsers.
- Test resend code and confirm the previous code stops working.

Do not test new registration or draw resets against the live participant list until the backup and test procedure are complete.

## Operational limits

- MailApp has daily sending quotas determined by the Google account. A quota or authorization failure prevents registration email delivery.
- Apps Script cache sessions can expire earlier than their configured TTL.
- The admin password is a shared organiser credential. Anyone who obtains it can add participants and reset the draw; store it securely and rotate it after a suspected leak.
- The hidden sheet is not a security boundary for spreadsheet editors.
- Apps Script web apps do not provide strong rate limiting or bot protection.
- Test the POST/CORS flow from the published GitHub Pages origin and browser before the event.
