/* Secret Santa frontend: participant data stays server-side. */
const API_URL = "https://script.google.com/macros/s/AKfycbzbrsJvoDKKd3E5ZX5dNQgr18cKCtZsRtGdkEJxaIEG5ipuWmoJ40EI_4Wv-aBilJh9xA/exec";

const $ = (id) => document.getElementById(id);
const loginForm = $("loginForm");
const secretInput = $("secretAnswer");
const unlockBtn = $("unlockBtn");
const toggleCode = $("toggleCode");
const loginMsg = $("loginMsg");
const welcome = $("welcome");
const greeting = $("greeting");
const rollBtn = $("rollBtn");
const gameMsg = $("gameMsg");
const result = $("result");
const assignedName = $("assignedName");
const shareReminder = $("shareReminder");

let sessionToken = null;
let adminToken = null;

async function apiRequest(payload) {
  if (!API_URL.startsWith("https://script.google.com/") || API_URL.includes("PASTE_YOUR")) {
    throw new Error("The game is not configured. Contact the organiser.");
  }
  const response = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload),
    redirect: "follow"
  });
  if (!response.ok) throw new Error("Could not reach Santa's workshop. Please try again.");
  const data = await response.json();
  if (!data || typeof data !== "object") throw new Error("Santa returned an unexpected response.");
  return data;
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const code = secretInput.value.trim();
  if (!code) return;
  setBusy(unlockBtn, true, "Checking your code...");
  loginMsg.textContent = "";
  try {
    const data = await apiRequest({ action: "login", code });
    if (!data.success) throw new Error(data.error || "That code was not recognised.");
    sessionToken = data.token;
    greeting.textContent = data.name;
    loginForm.classList.add("hidden");
    welcome.classList.remove("hidden");
    if (data.assigned_to) showResult(data.assigned_to);
  } catch (error) {
    loginMsg.textContent = error.message || "Something went wrong. Please try again.";
  } finally {
    setBusy(unlockBtn, false, "Unlock my surprise 🎁");
  }
});

toggleCode.addEventListener("click", () => {
  const visible = secretInput.type === "text";
  secretInput.type = visible ? "password" : "text";
  toggleCode.setAttribute("aria-pressed", String(!visible));
  toggleCode.setAttribute("aria-label", visible ? "Show secret code" : "Hide secret code");
});

rollBtn.addEventListener("click", async () => {
  if (!sessionToken) return;
  gameMsg.textContent = "";
  setBusy(rollBtn, true, "Finding your recipient...");
  $("dice").style.animation = "roll .55s linear infinite";
  try {
    const data = await apiRequest({ action: "assign", token: sessionToken });
    if (!data.success) throw new Error(data.error || "Santa could not complete your draw.");
    showResult(data.assigned_to);
  } catch (error) {
    gameMsg.textContent = error.message || "Please try again.";
  } finally {
    $("dice").style.animation = "";
    setBusy(rollBtn, false, "Roll for my Secret Santa ✨");
  }
});

function showResult(name) {
  assignedName.textContent = name;
  welcome.classList.add("hidden");
  result.classList.remove("hidden");
}

shareReminder.addEventListener("click", async () => {
  const text = "I've discovered my Secret Santa recipient. Shhh... it's a secret! 🎁";
  try {
    await navigator.clipboard.writeText(text);
    shareReminder.textContent = "Copied! 🎄";
  } catch {
    shareReminder.textContent = text;
  }
});

/* ORGANISER DASHBOARD */

$("organiserToggle").addEventListener("click", () => {
  if (adminToken) {
    $("adminDashboard").classList.toggle("hidden");
    return;
  }
  $("adminLoginForm").classList.toggle("hidden");
  if (!$("adminLoginForm").classList.contains("hidden")) $("adminPassword").focus();
});

$("adminLoginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("adminLoginBtn");
  setBusy(button, true, "Signing in...");
  $("adminLoginMsg").textContent = "";
  try {
    const data = await apiRequest({ action: "adminLogin", password: $("adminPassword").value });
    if (!data.success) throw new Error(data.error || "Organiser sign-in failed.");
    adminToken = data.token;
    $("adminPassword").value = "";
    $("adminLoginForm").classList.add("hidden");
    $("adminDashboard").classList.remove("hidden");
    $("organiserToggle").textContent = "Organiser dashboard";
    await loadParticipants();
  } catch (error) {
    $("adminLoginMsg").textContent = error.message || "Could not sign in.";
  } finally {
    setBusy(button, false, "Sign in");
  }
});

$("adminLogoutBtn").addEventListener("click", () => {
  adminToken = null;
  $("adminDashboard").classList.add("hidden");
  $("adminLoginForm").classList.add("hidden");
  $("organiserToggle").textContent = "Organiser access";
});

$("addParticipantForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("addParticipantBtn");
  setBusy(button, true, "Adding participant and sending email...");
  $("registerMsg").textContent = "";
  try {
    const data = await apiRequest({
      action: "register",
      adminToken,
      name: $("participantName").value.trim(),
      email: $("participantEmail").value.trim()
    });
    if (!data.success) throw new Error(data.error || "Participant could not be added.");
    $("registerMsg").textContent = data.message || "Participant added and code sent.";
    $("registerMsg").classList.add("success-message");
    $("participantName").value = "";
    $("participantEmail").value = "";
    await loadParticipants();
  } catch (error) {
    $("registerMsg").textContent = error.message || "Registration failed.";
    $("registerMsg").classList.remove("success-message");
  } finally {
    setBusy(button, false, "Add participant & send code ✉️");
  }
});

async function loadParticipants() {
  const data = await apiRequest({ action: "adminList", adminToken });
  if (!data.success) throw new Error(data.error || "Could not load participants.");
  const body = $("participantRows");
  body.replaceChildren();
  data.participants.forEach((person) => {
    const tr = document.createElement("tr");
    const nameCell = document.createElement("td");
    nameCell.textContent = person.name || "—";
    tr.appendChild(nameCell);

    const emailCell = document.createElement("td");
    let emailInput = null;
    if (person.email) {
      emailCell.textContent = person.email;
    } else {
      emailInput = document.createElement("input");
      emailInput.type = "email";
      emailInput.placeholder = "Add email address";
      emailInput.className = "table-email-input";
      emailInput.setAttribute("aria-label", "Email for " + person.name);
      emailCell.appendChild(emailInput);
    }
    tr.appendChild(emailCell);

    const statusCell = document.createElement("td");
    statusCell.textContent = person.status || "Waiting";
    tr.appendChild(statusCell);

    const actionCell = document.createElement("td");
    const action = document.createElement("button");
    action.type = "button";
    action.className = "table-action";
    action.textContent = person.email ? "Resend code" : "Save & send code";
    action.addEventListener("click", () => {
      if (person.email) resendCode(person.email, action);
      else inviteExisting(person.name, emailInput.value, action);
    });
    actionCell.appendChild(action);
    tr.appendChild(actionCell);
    body.appendChild(tr);
  });
  if (!data.participants.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 4;
    td.textContent = "No participants added yet.";
    tr.appendChild(td);
    body.appendChild(tr);
  }
  $("participantCount").textContent = data.participants.length + (data.participants.length === 1 ? " participant" : " participants");
  $("mailQuota").textContent = "Email quota remaining today: " + data.remainingMailQuota;
}

async function inviteExisting(name, email, button) {
  if (!email || !email.trim()) {
    $("registerMsg").textContent = "Enter an email address for " + name + ".";
    return;
  }
  if (!confirm("Save this email and send a new secret code to " + email + "? The participant's previous code will stop working.")) return;
  setBusy(button, true, "Sending...");
  try {
    const data = await apiRequest({ action: "inviteExisting", adminToken, name, email: email.trim() });
    if (!data.success) throw new Error(data.error || "Could not send participant invite.");
    $("registerMsg").textContent = data.message;
    $("registerMsg").classList.add("success-message");
    await loadParticipants();
  } catch (error) {
    $("registerMsg").textContent = error.message || "Could not send participant invite.";
    $("registerMsg").classList.remove("success-message");
  } finally {
    setBusy(button, false, "Save & send code");
  }
}

async function resendCode(email, button) {
  if (!email || !confirm("Send a newly generated secret code to " + email + "? The previous code will stop working.")) return;
  setBusy(button, true, "Sending...");
  try {
    const data = await apiRequest({ action: "resendCode", adminToken, email });
    if (!data.success) throw new Error(data.error || "Could not resend code.");
    $("registerMsg").textContent = data.message;
    $("registerMsg").classList.add("success-message");
  } catch (error) {
    $("registerMsg").textContent = error.message || "Could not resend code.";
    $("registerMsg").classList.remove("success-message");
  } finally {
    setBusy(button, false, "Resend code");
  }
}

$("resetDrawBtn").addEventListener("click", async () => {
  const confirmed = confirm(
    "This clears ALL previous recipient, giver and timestamp values. Participant names, email addresses and login codes stay intact. Continue only if you are preparing a fresh draw and nobody should keep the old results."
  );
  if (!confirmed) return;
  const button = $("resetDrawBtn");
  setBusy(button, true, "Resetting previous draw...");
  $("resetMsg").textContent = "";
  try {
    const data = await apiRequest({ action: "resetDraw", adminToken, confirm: "RESET_ALL_ASSIGNMENTS" });
    if (!data.success) throw new Error(data.error || "Could not reset the draw.");
    $("resetMsg").textContent = data.message;
    $("resetMsg").classList.add("success-message");
    await loadParticipants();
  } catch (error) {
    $("resetMsg").textContent = error.message || "Reset failed.";
    $("resetMsg").classList.remove("success-message");
  } finally {
    setBusy(button, false, "Clear previous draw & prepare new draw");
  }
});

function setBusy(button, busy, label) {
  button.disabled = busy;
  button.textContent = label;
}

unlockBtn.disabled = false;
