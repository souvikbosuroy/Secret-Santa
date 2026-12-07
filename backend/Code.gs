/**
 * Secret Santa — secure Google Apps Script backend.
 *
 * Sheet1 columns:
 * A Name | B Answer | C Assigned To | D Giver | E Timestamp
 *
 * Deploy as Web app: Execute as Me; access Anyone.
 * Bind this script to the participant spreadsheet.
 *
 * Notes:
 * - No endpoint returns the participant list or secret codes.
 * - Legacy plaintext codes are migrated to keyed HMAC-SHA-256 on successful login.
 * - Login issues a random, six-hour session token in Script Cache.
 * - Assignment is calculated as a complete no-self/no-duplicate matching and written
 *   in one batch under ScriptLock. Existing valid assignments are retained.
 * - Apps Script does not provide strong rate limiting, WAF protection, or device-bound
 *   authentication. See README and SETUP for the remaining trust boundary.
 */
const SHEET_NAME = "Sheet1";
const SESSION_TTL_SECONDS = 6 * 60 * 60;
const HASH_PREFIX = "hmac256:";
const PEPPER_PROPERTY = "SECRET_SANTA_CODE_PEPPER";
const SESSION_PREFIX = "ss_session_";

function doGet() {
  return json_({ success: true, service: "Secret Santa", status: "online" });
}

function doPost(e) {
  try {
    const payload = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (payload.action === "login") return login_(payload);
    if (payload.action === "assign") return assign_(payload);
    return json_({ success: false, error: "Unknown action." });
  } catch (error) {
    console.error("Secret Santa API error:", error && error.stack ? error.stack : error);
    const message = error && error.message ? String(error.message) : "";
    // Return actionable setup messages without exposing stack traces.
    if (message.indexOf("SETUP:") === 0) {
      return json_({ success: false, error: message.replace("SETUP:", "").trim() });
    }
    return json_({ success: false, error: "Backend error. Open Apps Script → Executions and inspect the latest failed doPost run. Reference: " + message.slice(0, 180) });
  }
}

function login_(payload) {
  const code = normalizeCode_(payload.code);
  if (!code || code.length > 80) return json_({ success: false, error: "Enter your secret code." });

  const sheet = getSheet_();
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return json_({ success: false, error: "The participant list is empty." });
  const headers = values[0].map(v => String(v).trim().toLowerCase());
  const col = validateHeaders_(headers);
  const matches = [];

  for (let i = 1; i < values.length; i++) {
    const stored = String(values[i][col.answer] || "").trim();
    const valid = stored.startsWith(HASH_PREFIX)
      ? constantTimeEqual_(stored, hashCode_(code))
      : normalizeCode_(stored) === code;
    if (valid) matches.push({ row: i + 1, name: String(values[i][col.name] || "").trim(), stored });
  }

  if (matches.length !== 1) {
    return json_({ success: false, error: "That code was not recognised. Check your Teams message and try again." });
  }
  const person = matches[0];
  if (!person.name) return json_({ success: false, error: "This participant record has no name. Contact the organiser." });

  // Migrate this participant's legacy plaintext code after successful validation.
  if (!person.stored.startsWith(HASH_PREFIX)) {
    sheet.getRange(person.row, col.answer + 1).setValue(hashCode_(code));
  }

  const token = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  CacheService.getScriptCache().put(
    SESSION_PREFIX + token,
    JSON.stringify({ row: person.row, name: person.name }),
    SESSION_TTL_SECONDS
  );
  return json_({
    success: true,
    token: token,
    name: person.name,
    assigned_to: String(values[person.row - 1][col.assigned] || "").trim()
  });
}

function assign_(payload) {
  const token = String(payload.token || "");
  if (!/^[a-f0-9]{64}$/i.test(token)) return json_({ success: false, error: "Please unlock the game again." });

  const cache = CacheService.getScriptCache();
  const sessionRaw = cache.get(SESSION_PREFIX + token);
  if (!sessionRaw) return json_({ success: false, error: "Your session expired. Please enter your code again." });
  const session = JSON.parse(sessionRaw);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return json_({ success: false, error: "Santa is busy. Please try again in a moment." });

  try {
    const sheet = getSheet_();
    const values = sheet.getDataRange().getValues();
    if (values.length < 2) return json_({ success: false, error: "The participant list is empty." });
    const headers = values[0].map(v => String(v).trim().toLowerCase());
    const col = validateHeaders_(headers);

    const rowIndex = session.row - 1;
    if (rowIndex < 1 || rowIndex >= values.length ||
        String(values[rowIndex][col.name] || "").trim() !== session.name) {
      return json_({ success: false, error: "Your session is no longer valid. Unlock again." });
    }

    const existing = String(values[rowIndex][col.assigned] || "").trim();
    if (existing) return json_({ success: true, assigned_to: existing, already_assigned: true });

    const names = values.slice(1).map(row => String(row[col.name] || "").trim());
    const normalizedNames = names.map(name => name.toLowerCase());
    if (names.some(name => !name) || new Set(normalizedNames).size !== names.length) {
      return json_({ success: false, error: "The participant list has blank or duplicate names. Ask the organiser to fix the sheet." });
    }
    if (names.length < 2) return json_({ success: false, error: "At least two participants are needed." });

    const nameByKey = new Map(names.map(name => [name.toLowerCase(), name]));
    const alreadyAssigned = new Set();
    const remainingGivers = [];

    for (let i = 1; i < values.length; i++) {
      const giver = String(values[i][col.name] || "").trim();
      const receiver = String(values[i][col.assigned] || "").trim();
      if (!receiver) {
        remainingGivers.push({ row: i + 1, giver });
        continue;
      }
      const giverKey = giver.toLowerCase();
      const receiverKey = receiver.toLowerCase();
      if (!nameByKey.has(receiverKey) || giverKey === receiverKey || alreadyAssigned.has(receiverKey)) {
        return json_({ success: false, error: "Existing assignments are inconsistent. Ask the organiser to review the sheet before drawing." });
      }
      alreadyAssigned.add(receiverKey);
    }

    const remainingReceivers = names
      .map(name => nameByKey.get(name.toLowerCase()))
      .filter(name => !alreadyAssigned.has(name.toLowerCase()));

    if (remainingGivers.length !== remainingReceivers.length) {
      return json_({ success: false, error: "The current assignments are inconsistent. Ask the organiser to review the sheet." });
    }

    const matching = findPerfectMatching_(remainingGivers, remainingReceivers);
    if (!matching) {
      return json_({ success: false, error: "A valid draw is not possible with the current assignments. Ask the organiser to reset or review the draw." });
    }

    // Keep every existing recipient; set all remaining pairs in one batch write.
    const outputRows = values.slice(1).map(row => row.slice(0, headers.length));
    const now = new Date();
    for (const item of remainingGivers) {
      const receiver = matching.get(item.giver.toLowerCase());
      const relativeRow = item.row - 2;
      outputRows[relativeRow][col.assigned] = receiver;
      outputRows[relativeRow][col.giver] = item.giver;
      outputRows[relativeRow][col.timestamp] = now;
    }
    sheet.getRange(2, 1, outputRows.length, headers.length).setValues(outputRows);

    const assignedTo = matching.get(session.name.toLowerCase());
    if (!assignedTo) return json_({ success: false, error: "Your assignment could not be located. Please contact the organiser." });
    return json_({ success: true, assigned_to: assignedTo });
  } finally {
    lock.releaseLock();
  }
}

/**
 * Randomized augmenting-path matching. Each giver may receive any remaining
 * recipient except themselves. This avoids the dead-end risk of greedy draws.
 */
function findPerfectMatching_(givers, receivers) {
  if (givers.length !== receivers.length) return null;
  const receiverKeys = receivers.map(name => name.toLowerCase());
  const candidates = new Map();

  givers.forEach(item => {
    const key = item.giver.toLowerCase();
    candidates.set(key, shuffle_(receiverKeys.filter(receiver => receiver !== key)));
  });

  const giverOrder = shuffle_(givers.map(item => item.giver.toLowerCase()));
  const receiverToGiver = new Map();

  function place(giverKey, visited) {
    const options = candidates.get(giverKey) || [];
    for (const receiverKey of options) {
      if (visited.has(receiverKey)) continue;
      visited.add(receiverKey);
      const previousGiver = receiverToGiver.get(receiverKey);
      if (!previousGiver || place(previousGiver, visited)) {
        receiverToGiver.set(receiverKey, giverKey);
        return true;
      }
    }
    return false;
  }

  for (const giverKey of giverOrder) {
    if (!place(giverKey, new Set())) return null;
  }

  const displayNameByKey = new Map(receivers.map(name => [name.toLowerCase(), name]));
  const giverToReceiver = new Map();
  receiverToGiver.forEach((giverKey, receiverKey) => {
    giverToReceiver.set(giverKey, displayNameByKey.get(receiverKey));
  });
  return giverToReceiver;
}

function shuffle_(items) {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function getSheet_() {
  // Standalone Apps Script projects have no active spreadsheet.
  // Set SPREADSHEET_ID in Project Settings → Script properties.
  const configuredId = PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID");
  let spreadsheet = null;

  if (configuredId) {
    try {
      spreadsheet = SpreadsheetApp.openById(configuredId.trim());
    } catch (error) {
      throw new Error("SETUP: SPREADSHEET_ID is invalid or this script account cannot access that spreadsheet. Check the ID and sharing permissions.");
    }
  } else {
    spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  }

  if (!spreadsheet) {
    throw new Error("SETUP: The script is not linked to a spreadsheet. Add SPREADSHEET_ID under Apps Script → Project Settings → Script properties, using the ID from your Google Sheet URL.");
  }

  const sheet = spreadsheet.getSheetByName(SHEET_NAME);
  if (!sheet) {
    throw new Error("SETUP: Could not find a tab named '" + SHEET_NAME + "'. Rename the participant tab to Sheet1 or update SHEET_NAME in Code.gs.");
  }
  return sheet;
}

function validateHeaders_(headers) {
  const required = ["name", "answer", "assigned to", "giver", "timestamp"];
  const indexes = {};
  required.forEach(label => {
    indexes[label] = headers.indexOf(label);
    if (indexes[label] < 0) throw new Error("SETUP: Sheet1 is missing the column header '" + label + "'. Required headers: Name, Answer, Assigned To, Giver, Timestamp.");
  });
  return {
    name: indexes.name,
    answer: indexes.answer,
    assigned: indexes["assigned to"],
    giver: indexes.giver,
    timestamp: indexes.timestamp
  };
}

function normalizeCode_(value) {
  return String(value || "").trim().toLowerCase();
}

function getPepper_() {
  const properties = PropertiesService.getScriptProperties();
  let pepper = properties.getProperty(PEPPER_PROPERTY);
  if (!pepper) {
    pepper = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
    properties.setProperty(PEPPER_PROPERTY, pepper);
  }
  return pepper;
}

function hashCode_(value) {
  const bytes = Utilities.computeHmacSha256Signature(
    normalizeCode_(value),
    getPepper_(),
    Utilities.Charset.UTF_8
  );
  const hex = bytes.map(byte => ("0" + ((byte + 256) % 256).toString(16)).slice(-2)).join("");
  return HASH_PREFIX + hex;
}

function constantTimeEqual_(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
