// Talks to the Google Apps Script web app (google/Code.gs). It reads SOP docs and the tickets sheet,
// and writes approved changes back into the docs. The URL and token come from .env and are never printed.

const TIMEOUT_MS = 120000; // reading 16 docs can take a while

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

function settings() {
  const url = process.env.GOOGLE_SCRIPT_URL;
  const token = process.env.GOOGLE_SCRIPT_TOKEN;
  if (!url || !token) throw fail(503, "The Google connection is not set up. Add GOOGLE_SCRIPT_URL and GOOGLE_SCRIPT_TOKEN to .env.");
  return { url, token };
}

function isConfigured() {
  return Boolean(process.env.GOOGLE_SCRIPT_URL && process.env.GOOGLE_SCRIPT_TOKEN);
}

// action: "sops" | "tickets" (read) or "applyChange" (write, with a payload).
async function callScript(action, payload) {
  const { url, token } = settings();
  let res;
  try {
    res = payload
      ? await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ ...payload, action, token }), signal: AbortSignal.timeout(TIMEOUT_MS) })
      : await fetch(`${url}${url.includes("?") ? "&" : "?"}action=${encodeURIComponent(action)}&token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw fail(502, `Could not reach Google Apps Script (${err.name === "TimeoutError" ? "timed out" : "network error"}).`);
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw fail(502, "Google Apps Script did not return data. Check that the web app is deployed with access set to Anyone.");
  }
  if (!json.ok) throw fail(502, `Google Apps Script: ${json.error || "unknown error"}`);
  return json;
}

module.exports = { callScript, isConfigured };
