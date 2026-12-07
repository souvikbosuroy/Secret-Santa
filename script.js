/* Secret Santa frontend: secret codes and participant records stay on the server. */
const API_URL = "https://script.google.com/macros/s/AKfycbzbrsJvoDKKd3E5ZX5dNQgr18cKCtZsRtGdkEJxaIEG5ipuWmoJ40EI_4Wv-aBilJh9xA/exec";
const loginForm = document.getElementById("loginForm");
const secretInput = document.getElementById("secretAnswer");
const unlockBtn = document.getElementById("unlockBtn");
const toggleCode = document.getElementById("toggleCode");
const loginMsg = document.getElementById("loginMsg");
const welcome = document.getElementById("welcome");
const greeting = document.getElementById("greeting");
const rollBtn = document.getElementById("rollBtn");
const gameMsg = document.getElementById("gameMsg");
const result = document.getElementById("result");
const assignedName = document.getElementById("assignedName");
const shareReminder = document.getElementById("shareReminder");
let sessionToken = null;

function apiIsConfigured() {
  return API_URL.startsWith("https://script.google.com/") && !API_URL.includes("PASTE_YOUR");
}

async function apiRequest(payload) {
  if (!apiIsConfigured()) throw new Error("The game is not configured yet. Add the Apps Script web app URL to script.js.");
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
  document.getElementById("dice").style.animation = "roll .55s linear infinite";
  try {
    const data = await apiRequest({ action: "assign", token: sessionToken });
    if (!data.success) throw new Error(data.error || "Santa could not complete your draw.");
    showResult(data.assigned_to);
  } catch (error) {
    gameMsg.textContent = error.message || "Please try again.";
  } finally {
    document.getElementById("dice").style.animation = "";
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

function setBusy(button, busy, label) {
  button.disabled = busy;
  button.textContent = label;
}
unlockBtn.disabled = false;
