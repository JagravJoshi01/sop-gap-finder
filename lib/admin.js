// Guards for the buttons that change things. Only used by the API routes (server).
// ADMIN_KEY: if set (on the hosted app), write actions need the matching x-admin-key header.
// HOSTED: if set, actions that need a long-running background job are switched off.

function requireAdmin(request) {
  const key = process.env.ADMIN_KEY;
  if (key && request.headers.get("x-admin-key") !== key) {
    throw Object.assign(new Error("Admin key required for this action."), { status: 401 });
  }
}

function localOnly(what) {
  if (process.env.HOSTED) {
    throw Object.assign(new Error(`${what} runs in the local app only (the hosted app cannot run long background jobs).`), { status: 503 });
  }
}

module.exports = { requireAdmin, localOnly };
