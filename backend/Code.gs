/**
 * Secret Santa API — organiser registration, email delivery, private staged reveal.
 *
 * Sheet1 columns: Name | Answer | Assigned To | Giver | Timestamp | Email
 * Private hidden tab: __SS_PRIVATE (Giver | Receiver | Revealed | Created At)
 *
 * Script properties required:
 * SPREADSHEET_ID
 * ADMIN_SECRET (long, unique organiser password)
 * SECRET_SANTA_CODE_PEPPER (created automatically if absent)
 *
 * Deploy as Web App, execute as owner, access Anyone.
 */
const SHEET_NAME = "Sheet1";
const PRIVATE_SHEET_NAME = "__SS_PRIVATE";
const SESSION_TTL_SECONDS = 6 * 60 * 60;
const ADMIN_TTL_SECONDS = 4 * 60 * 60;
const HASH_PREFIX = "hmac256:";
const PEPPER_PROPERTY = "SECRET_SANTA_CODE_PEPPER";
const ADMIN_SECRET_PROPERTY = "ADMIN_SECRET";
const SESSION_PREFIX = "ss_session_";
const ADMIN_PREFIX = "ss_admin_";

function doGet() {
  return json_({ success: true, service: "Secret Santa", status: "online" });
}

function doPost(e) {
  try {
    const payload = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    switch (payload.action) {
      case "login": return login_(payload);
      case "assign": return assign_(payload);
      case "adminLogin": return adminLogin_(payload);
      case "adminList": return adminList_(payload);
      case "register": return register_(payload);
      case "resendCode": return resendCode_(payload);
      case "inviteExisting": return inviteExisting_(payload);
      case "resetDraw": return resetDraw_(payload);
      default: return json_({ success: false, error: "Unknown action." });
    }
  } catch (error) {
    console.error("Secret Santa API error:", error && error.stack ? error.stack : error);
    const message = error && error.message ? String(error.message) : "Unknown error";
    if (message.indexOf("SETUP:") === 0) {
      return json_({ success: false, error: message.replace("SETUP:", "").trim() });
    }
    return json_({ success: false, error: "Backend error. Check Apps Script → Executions. " + message.slice(0, 140) });
  }
}

/* PARTICIPANT AUTHENTICATION */

function login_(payload) {
  const code = normalizeCode_(payload.code);
  if (!code || code.length > 100) return json_({ success: false, error: "Enter your secret code." });

  const sheet = getSheet_();
  const col = ensureHeaders_(sheet);
  const values = sheet.getDataRange().getValues();
  const matches = [];

  for (let i = 1; i < values.length; i++) {
    const stored = String(values[i][col.answer] || "").trim();
    const valid = stored.indexOf(HASH_PREFIX) === 0
      ? constantTimeEqual_(stored, hashCode_(code))
      : normalizeCode_(stored) === code;
    if (valid) matches.push({ row: i + 1, name: String(values[i][col.name] || "").trim(), stored });
  }
  if (matches.length !== 1) {
    return json_({ success: false, error: "That code was not recognised. Check your email and try again." });
  }

  const person = matches[0];
  if (!person.name) return json_({ success: false, error: "This participant record has no name. Contact the organiser." });
  if (person.stored.indexOf(HASH_PREFIX) !== 0) {
    sheet.getRange(person.row, col.answer + 1).setValue(hashCode_(code));
  }

  const token = randomToken_();
  CacheService.getScriptCache().put(
    SESSION_PREFIX + token,
    JSON.stringify({ row: person.row, name: person.name }),
    SESSION_TTL_SECONDS
  );

  // Only return this participant's already-revealed assignment.
  const assigned = String(sheet.getRange(person.row, col.assigned + 1).getValue() || "").trim();
  return json_({ success: true, token: token, name: person.name, assigned_to: assigned });
}

function assign_(payload) {
  const token = String(payload.token || "");
  if (!/^[a-f0-9]{64}$/i.test(token)) return json_({ success: false, error: "Please unlock the game again." });
  const cache = CacheService.getScriptCache();
  const raw = cache.get(SESSION_PREFIX + token);
  if (!raw) return json_({ success: false, error: "Your session expired. Please enter your code again." });
  const session = JSON.parse(raw);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return json_({ success: false, error: "Santa is busy. Please try again in a moment." });
  try {
    const sheet = getSheet_();
    const col = ensureHeaders_(sheet);
    const values = sheet.getDataRange().getValues();
    const rowIndex = session.row - 1;
    if (rowIndex < 1 || rowIndex >= values.length ||
        String(values[rowIndex][col.name] || "").trim() !== session.name) {
      return json_({ success: false, error: "Your session is no longer valid. Unlock again." });
    }

    const privateSheet = getPrivateSheet_();
    const draw = ensurePrivateDraw_(sheet, privateSheet, col);
    const privateValues = privateSheet.getDataRange().getValues();
    let assignment = null;
    for (let i = 1; i < privateValues.length; i++) {
      if (String(privateValues[i][0]).toLowerCase() === session.name.toLowerCase()) {
        assignment = { row: i + 1, receiver: String(privateValues[i][1]), revealed: String(privateValues[i][2]) === "TRUE" || privateValues[i][2] === true };
        break;
      }
    }
    if (!assignment) return json_({ success: false, error: "Your draw is not available. Contact the organiser." });

    // Reveal and write only the current participant's row.
    if (!assignment.revealed) {
      privateSheet.getRange(assignment.row, 3).setValue(true);
      const now = new Date();
      sheet.getRange(session.row, col.assigned + 1).setValue(assignment.receiver);
      sheet.getRange(session.row, col.giver + 1).setValue(session.name);
      sheet.getRange(session.row, col.timestamp + 1).setValue(now);
    }
    return json_({ success: true, assigned_to: assignment.receiver, already_assigned: assignment.revealed });
  } finally {
    lock.releaseLock();
  }
}

/* ORGANISER AUTHENTICATION AND MANAGEMENT */

function adminLogin_(payload) {
  const supplied = String(payload.password || "");
  const expected = PropertiesService.getScriptProperties().getProperty(ADMIN_SECRET_PROPERTY);
  if (!expected) return json_({ success: false, error: "Admin password is not configured. Add ADMIN_SECRET in Apps Script Script properties." });
  if (!constantTimeEqual_(supplied, expected)) return json_({ success: false, error: "Incorrect organiser password." });

  const token = randomToken_();
  CacheService.getScriptCache().put(ADMIN_PREFIX + token, "1", ADMIN_TTL_SECONDS);
  return json_({ success: true, token: token });
}

function adminList_(payload) {
  if (!validAdmin_(payload.adminToken)) return json_({ success: false, error: "Organiser session expired. Sign in again." });
  const sheet = getSheet_();
  const col = ensureHeaders_(sheet);
  const values = sheet.getDataRange().getValues();
  const participants = [];
  for (let i = 1; i < values.length; i++) {
    const name = String(values[i][col.name] || "").trim();
    if (!name) continue;
    participants.push({
      name: name,
      email: String(values[i][col.email] || "").trim(),
      status: String(values[i][col.assigned] || "").trim() ? "Revealed" : "Waiting"
    });
  }
  return json_({ success: true, participants: participants, remainingMailQuota: MailApp.getRemainingDailyQuota() });
}

function register_(payload) {
  if (!validAdmin_(payload.adminToken)) return json_({ success: false, error: "Organiser session expired. Sign in again." });
  const name = String(payload.name || "").trim().replace(/\s+/g, " ");
  const email = String(payload.email || "").trim().toLowerCase();
  if (!name || name.length > 100) return json_({ success: false, error: "Enter a participant name (maximum 100 characters)." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 180) {
    return json_({ success: false, error: "Enter a valid email address." });
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return json_({ success: false, error: "The organiser panel is busy. Try again." });
  try {
    const sheet = getSheet_();
    const col = ensureHeaders_(sheet);
    const privateSheet = getPrivateSheet_();
    if (privateSheet.getLastRow() > 1) {
      return json_({ success: false, error: "The draw has already started. New participants are locked to protect existing assignments." });
    }

    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      const existingEmail = String(values[i][col.email] || "").trim().toLowerCase();
      const existingName = String(values[i][col.name] || "").trim().toLowerCase();
      if (existingEmail && existingEmail === email) return json_({ success: false, error: "This email address is already registered." });
      if (existingName && existingName === name.toLowerCase()) return json_({ success: false, error: "This participant name already exists. Use a distinct name." });
    }
    if (MailApp.getRemainingDailyQuota() < 1) {
      return json_({ success: false, error: "Google Apps Script has no email quota remaining today. Try again tomorrow." });
    }

    const code = "SANTA-" + Utilities.getUuid().replace(/-/g, "").slice(0, 12).toUpperCase();
    const newRow = Math.max(sheet.getLastRow() + 1, 2);
    const row = new Array(Math.max(sheet.getLastColumn(), col.email + 1)).fill("");
    row[col.name] = name;
    row[col.answer] = hashCode_(code);
    row[col.email] = email;
    sheet.getRange(newRow, 1, 1, row.length).setValues([row]);

    try {
      sendCodeEmail_(name, email, code);
    } catch (mailError) {
      sheet.deleteRow(newRow);
      console.error("Email delivery failed; participant row rolled back: " + mailError);
      return json_({ success: false, error: "Email could not be sent, so the participant was not added. Check MailApp permissions and quota, then try again." });
    }
    return json_({ success: true, message: "Participant added and secret code emailed.", participant: { name: name, email: email, status: "Waiting" } });
  } finally {
    lock.releaseLock();
  }
}

function resendCode_(payload) {
  if (!validAdmin_(payload.adminToken)) return json_({ success: false, error: "Organiser session expired. Sign in again." });
  const email = String(payload.email || "").trim().toLowerCase();
  if (!email) return json_({ success: false, error: "Select a participant email." });

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return json_({ success: false, error: "The organiser panel is busy. Try again." });
  try {
    const sheet = getSheet_();
    const col = ensureHeaders_(sheet);
    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][col.email] || "").trim().toLowerCase() !== email) continue;
      if (MailApp.getRemainingDailyQuota() < 1) return json_({ success: false, error: "Google Apps Script has no email quota remaining today." });
      const name = String(values[i][col.name] || "").trim();
      const code = "SANTA-" + Utilities.getUuid().replace(/-/g, "").slice(0, 12).toUpperCase();
      try {
        sendCodeEmail_(name, email, code);
      } catch (mailError) {
        console.error("Code resend email failed: " + mailError);
        return json_({ success: false, error: "Email could not be sent. The existing code is still valid; check MailApp permissions and try again." });
      }
      sheet.getRange(i + 1, col.answer + 1).setValue(hashCode_(code));
      return json_({ success: true, message: "A new secret code has been emailed." });
    }
    return json_({ success: false, error: "Participant email not found." });
  } finally {
    lock.releaseLock();
  }
}

function inviteExisting_(payload) {
  if (!validAdmin_(payload.adminToken)) return json_({ success: false, error: "Organiser session expired. Sign in again." });
  const name = String(payload.name || "").trim();
  const email = String(payload.email || "").trim().toLowerCase();
  if (!name) return json_({ success: false, error: "Participant name is required." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 180) {
    return json_({ success: false, error: "Enter a valid email address." });
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return json_({ success: false, error: "The organiser panel is busy. Try again." });
  try {
    const sheet = getSheet_();
    const col = ensureHeaders_(sheet);
    const values = sheet.getDataRange().getValues();
    let targetRow = -1;
    for (let i = 1; i < values.length; i++) {
      const rowName = String(values[i][col.name] || "").trim();
      const rowEmail = String(values[i][col.email] || "").trim().toLowerCase();
      if (rowEmail && rowEmail === email && rowName.toLowerCase() !== name.toLowerCase()) {
        return json_({ success: false, error: "This email address is already used by another participant." });
      }
      if (rowName.toLowerCase() === name.toLowerCase()) targetRow = i + 1;
    }
    if (targetRow < 0) return json_({ success: false, error: "Existing participant not found. Use Add participant instead." });
    if (MailApp.getRemainingDailyQuota() < 1) return json_({ success: false, error: "Google Apps Script has no email quota remaining today." });

    const code = "SANTA-" + Utilities.getUuid().replace(/-/g, "").slice(0, 12).toUpperCase();
    try {
      sendCodeEmail_(name, email, code);
    } catch (mailError) {
      console.error("Existing participant invite failed: " + mailError);
      return json_({ success: false, error: "Email could not be sent. Existing participant data was not changed." });
    }
    sheet.getRange(targetRow, col.email + 1).setValue(email);
    sheet.getRange(targetRow, col.answer + 1).setValue(hashCode_(code));
    return json_({ success: true, message: "Email saved and a new secret code has been sent." });
  } finally {
    lock.releaseLock();
  }
}

function resetDraw_(payload) {
  if (!validAdmin_(payload.adminToken)) return json_({ success: false, error: "Organiser session expired. Sign in again." });
  if (String(payload.confirm || "") !== "RESET_ALL_ASSIGNMENTS") {
    return json_({ success: false, error: "Explicit reset confirmation is required." });
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return json_({ success: false, error: "The organiser panel is busy. Try again." });
  try {
    const sheet = getSheet_();
    const col = ensureHeaders_(sheet);
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      sheet.getRange(2, col.assigned + 1, lastRow - 1, 1).clearContent();
      sheet.getRange(2, col.giver + 1, lastRow - 1, 1).clearContent();
      sheet.getRange(2, col.timestamp + 1, lastRow - 1, 1).clearContent();
    }
    const privateSheet = getPrivateSheet_();
    if (privateSheet.getLastRow() > 1) {
      privateSheet.getRange(2, 1, privateSheet.getLastRow() - 1, 4).clearContent();
    }
    return json_({ success: true, message: "Previous assignments cleared. The next participant to roll will initialise one private draw." });
  } finally {
    lock.releaseLock();
  }
}

function sendCodeEmail_(name, email, code) {
  const subject = "Your Secret Santa code 🎅";
  const body = "Hi " + name + ",\n\nYour personal Secret Santa code is:\n\n" + code +
    "\n\nOpen the Secret Santa game and enter this code to unlock your draw.\n\nKeep your recipient a secret!\n\nHappy holidays,\nSecret Santa";
  MailApp.sendEmail({ to: email, subject: subject, body: body, name: "Secret Santa" });
}

/* PRIVATE DRAW STORAGE */

function getPrivateSheet_() {
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(PRIVATE_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(PRIVATE_SHEET_NAME);
    sheet.getRange(1, 1, 1, 4).setValues([["Giver", "Receiver", "Revealed", "Created At"]]);
    sheet.hideSheet();
    try {
      const protection = sheet.protect().setDescription("Secret Santa private draw mapping");
      protection.setWarningOnly(true);
    } catch (ignored) {}
  }
  return sheet;
}

function ensurePrivateDraw_(sheet, privateSheet, col) {
  if (privateSheet.getLastRow() > 1) return true;

  const values = sheet.getDataRange().getValues();
  const names = values.slice(1).map(row => String(row[col.name] || "").trim());
  const keys = names.map(name => name.toLowerCase());
  if (names.length < 2 || names.some(name => !name) || new Set(keys).size !== names.length) {
    throw new Error("SETUP: Add at least two participants with unique, nonblank names before the draw.");
  }

  const nameMap = new Map(names.map(name => [name.toLowerCase(), name]));
  const fixed = new Map();
  const usedReceivers = new Set();
  const pending = [];

  for (let i = 1; i < values.length; i++) {
    const giver = String(values[i][col.name] || "").trim();
    const receiver = String(values[i][col.assigned] || "").trim();
    if (!receiver) {
      pending.push(giver);
      continue;
    }
    const giverKey = giver.toLowerCase();
    const receiverKey = receiver.toLowerCase();
    if (!nameMap.has(receiverKey) || giverKey === receiverKey || usedReceivers.has(receiverKey)) {
      throw new Error("SETUP: Existing assignments are invalid. Back up the sheet and reset old assignments before starting a fresh draw.");
    }
    fixed.set(giverKey, { giver: giver, receiver: nameMap.get(receiverKey), revealed: true });
    usedReceivers.add(receiverKey);
  }

  const remainingReceivers = names.filter(name => !usedReceivers.has(name.toLowerCase()));
  if (pending.length !== remainingReceivers.length) {
    throw new Error("SETUP: Existing assignments are inconsistent. Review or reset the old draw before continuing.");
  }
  const matching = findPerfectMatching_(pending, remainingReceivers);
  if (!matching) throw new Error("SETUP: A complete no-self assignment is not possible with this participant list.");

  const records = [];
  fixed.forEach(item => records.push([item.giver, item.receiver, true, new Date()]));
  pending.forEach(giver => records.push([giver, matching.get(giver.toLowerCase()), false, new Date()]));
  privateSheet.getRange(2, 1, records.length, 4).setValues(records);
  return true;
}

function findPerfectMatching_(givers, receivers) {
  if (givers.length !== receivers.length) return null;
  const receiverKeys = receivers.map(name => name.toLowerCase());
  const candidates = new Map();
  givers.forEach(giver => {
    const key = giver.toLowerCase();
    candidates.set(key, shuffle_(receiverKeys.filter(receiver => receiver !== key)));
  });
  const giverOrder = shuffle_(givers.map(name => name.toLowerCase()));
  const receiverToGiver = new Map();
  function place(giverKey, visited) {
    for (const receiverKey of (candidates.get(giverKey) || [])) {
      if (visited.has(receiverKey)) continue;
      visited.add(receiverKey);
      const previous = receiverToGiver.get(receiverKey);
      if (!previous || place(previous, visited)) {
        receiverToGiver.set(receiverKey, giverKey);
        return true;
      }
    }
    return false;
  }
  for (const giverKey of giverOrder) if (!place(giverKey, new Set())) return null;
  const display = new Map(receivers.map(name => [name.toLowerCase(), name]));
  const result = new Map();
  receiverToGiver.forEach((giver, receiver) => result.set(giver, display.get(receiver)));
  return result;
}

/* SPREADSHEET, HEADERS AND SECURITY HELPERS */

function getSpreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID");
  if (id) {
    try { return SpreadsheetApp.openById(id.trim()); }
    catch (error) { throw new Error("SETUP: SPREADSHEET_ID is invalid or the script owner cannot access it."); }
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw new Error("SETUP: Add SPREADSHEET_ID in Apps Script → Project Settings → Script properties.");
  return active;
}

function getSheet_() {
  const sheet = getSpreadsheet_().getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error("SETUP: Could not find a tab named Sheet1.");
  return sheet;
}

function ensureHeaders_(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), 5);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(v => String(v).trim().toLowerCase());
  const required = ["name", "answer", "assigned to", "giver", "timestamp"];
  const indexes = {};
  required.forEach(label => {
    indexes[label] = headers.indexOf(label);
    if (indexes[label] < 0) throw new Error("SETUP: Sheet1 is missing the column header '" + label + "'. Required: Name, Answer, Assigned To, Giver, Timestamp.");
  });
  let emailIndex = headers.indexOf("email");
  if (emailIndex < 0) {
    emailIndex = headers.length;
    sheet.getRange(1, emailIndex + 1).setValue("Email");
  }
  return {
    name: indexes.name, answer: indexes.answer, assigned: indexes["assigned to"],
    giver: indexes.giver, timestamp: indexes.timestamp, email: emailIndex
  };
}

function validAdmin_(token) {
  return /^[a-f0-9]{64}$/i.test(String(token || "")) &&
    CacheService.getScriptCache().get(ADMIN_PREFIX + token) === "1";
}

function randomToken_() {
  return Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
}

function normalizeCode_(value) {
  return String(value || "").trim().toLowerCase();
}

function getPepper_() {
  const props = PropertiesService.getScriptProperties();
  let pepper = props.getProperty(PEPPER_PROPERTY);
  if (!pepper) {
    pepper = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
    props.setProperty(PEPPER_PROPERTY, pepper);
  }
  return pepper;
}

function hashCode_(value) {
  const bytes = Utilities.computeHmacSha256Signature(normalizeCode_(value), getPepper_(), Utilities.Charset.UTF_8);
  const hex = bytes.map(byte => ("0" + ((byte + 256) % 256).toString(16)).slice(-2)).join("");
  return HASH_PREFIX + hex;
}

function constantTimeEqual_(left, right) {
  left = String(left); right = String(right);
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

function shuffle_(items) {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}


/**
 * Run this once manually from the Apps Script editor as the script owner.
 * It prompts for Google authorisation required for spreadsheet access and email.
 */
function authorizeSecretSantaServices() {
  const spreadsheet = getSpreadsheet_();
  const quota = MailApp.getRemainingDailyQuota();
  Logger.log("Connected spreadsheet: " + spreadsheet.getName());
  Logger.log("Remaining email recipients today: " + quota);
  return "Authorisation check complete.";
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
