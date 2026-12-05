// POST helper for the buttons that change things.
// If the server wants an admin key (the hosted app does), ask for it once and remember it in this browser.
export async function postJson(url, body) {
  const send = () =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-admin-key": localStorage.getItem("adminKey") || "" },
      body: JSON.stringify(body || {}),
    });
  let res = await send();
  if (res.status === 401) {
    const key = window.prompt("Admin key (needed to make changes on this site):");
    if (key) {
      localStorage.setItem("adminKey", key);
      res = await send();
    }
  }
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}
