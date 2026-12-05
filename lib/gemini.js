// One function to call Gemini and get JSON back.
// Adds a pause between calls and retries on rate limits and server errors.
// The API key is read from .env and never printed.

const PAUSE_BETWEEN_CALLS_MS = 7000; // about 8 calls a minute, under the free-tier limit
const MAX_ATTEMPTS = 6;
const MAX_WAIT_MS = 120000; // never wait longer than 2 minutes for one retry

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let lastCallAt = 0;
let callsMade = 0;

function apiKey() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is missing. Add it to .env.");
  return key;
}

// Gemini tells us how long to wait on a 429, for example "retryDelay": "23s".
function retryDelayMs(bodyText, attempt) {
  const match = /"retryDelay":\s*"(\d+(?:\.\d+)?)s"/.exec(bodyText || "");
  if (match) return Math.ceil(Number(match[1]) * 1000) + 1000;
  return 10000 * 2 ** attempt;
}

async function callGemini({ model, system, user, schema, maxAttempts = MAX_ATTEMPTS }) {
  if (!model) throw new Error("callGemini needs a model name");
  const key = apiKey();
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
      responseSchema: schema,
      maxOutputTokens: 8192,
    },
  });
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  let lastError = "unknown error";
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const wait = PAUSE_BETWEEN_CALLS_MS - (Date.now() - lastCallAt);
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();

    let delay = 0;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body,
      });
      const text = await res.text();
      callsMade++;
      if (res.ok) {
        const data = JSON.parse(text);
        const out = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
        try {
          return JSON.parse(out);
        } catch {
          lastError = "model returned invalid JSON";
          delay = 2000;
        }
      } else if (res.status === 429 || res.status >= 500) {
        lastError = `HTTP ${res.status}`;
        delay = retryDelayMs(text, attempt);
        // Do not wait hours (daily quota). Stop and report the error instead.
        if (delay > MAX_WAIT_MS) {
          const message = (/"message":\s*"([^"]*)"/.exec(text) || [])[1] || text.slice(0, 200);
          throw new Error(`Gemini rate limit (HTTP ${res.status}), would need to wait ${Math.round(delay / 1000)}s. Stopping. ${message.split(key).join("***")}`);
        }
      } else {
        throw new Error(`Gemini error HTTP ${res.status}: ${text.slice(0, 300).split(key).join("***")}`);
      }
    } catch (err) {
      if (err.message.startsWith("Gemini error") || err.message.startsWith("Gemini rate limit")) throw err;
      lastError = `network error (${err.message})`;
      delay = 5000;
    }
    if (attempt === maxAttempts - 1) break; // no point waiting after the last attempt
    console.log(`  retry ${attempt + 1}/${maxAttempts - 1} after ${lastError}, waiting ${Math.round(delay / 1000)}s`);
    await sleep(delay);
  }
  throw new Error(`Gemini failed after ${maxAttempts} attempts: ${lastError}`);
}

function apiCallCount() {
  return callsMade;
}

module.exports = { callGemini, apiCallCount };
