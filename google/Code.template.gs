// SOP Gap Finder: Google Apps Script gateway (demo, fictional mock data).
// Generated into google/Code.gs by `npm run make-google-script`. Paste that file, not this template.
//
// setup()  : run once. Creates one Google Doc per SOP and a "Tickets" Google Sheet, in one Drive folder.
// doGet    : the app reads SOPs (steps parsed from the docs) and tickets (rows of the sheet).
// doPost   : the app writes an approved SOP change back into the doc.
// Every request must carry the secret token below. Do not share this file.

const TOKEN = "__TOKEN__";
const DATA = __DATA__;
const PROPS = PropertiesService.getScriptProperties();
const SEP = " — "; // a step line is "S1 — text"
const STEP_LINE = /^(S\d+)\s*[—\-]\s*(.*)$/;

// ---------- one-time setup ----------

function setup() {
  if (PROPS.getProperty("DOCS")) throw new Error("Already set up. Delete the Drive folder and the script properties first if you want to start over.");
  const folder = DriveApp.createFolder("SOP Gap Finder demo (mock data)");
  const docs = {};

  DATA.sops.forEach(function (sop) {
    const doc = DocumentApp.create(sop.sop_id + " " + sop.title);
    buildDoc(doc, sop);
    doc.saveAndClose();
    moveToFolder(doc.getId(), folder);
    docs[sop.sop_id] = doc.getId();
  });

  const ss = SpreadsheetApp.create("Tickets (mock data)");
  const sheet = ss.getActiveSheet();
  sheet.setName("tickets");
  const rows = [DATA.columns].concat(
    DATA.tickets.map(function (t) {
      return DATA.columns.map(function (c) { return t[c] === null || t[c] === undefined ? "" : String(t[c]); });
    })
  );
  const range = sheet.getRange(1, 1, rows.length, DATA.columns.length);
  range.setNumberFormat("@"); // keep everything as text so Sheets does not rewrite dates
  range.setValues(rows);
  sheet.setFrozenRows(1);
  moveToFolder(ss.getId(), folder);

  PROPS.setProperty("DOCS", JSON.stringify(docs));
  PROPS.setProperty("SHEET_ID", ss.getId());
  Logger.log("Done. Folder: " + folder.getUrl());
  Logger.log("Docs created: " + Object.keys(docs).length + ". Sheet: " + ss.getUrl());
}

// Writes the SOP into the doc: heading, owner, steps. Used by setup() and resetDocs().
function buildDoc(doc, sop) {
  const body = doc.getBody();
  // setText returns nothing in Google's API, so do not chain it.
  const first = body.getParagraphs()[0] || body.appendParagraph("");
  first.setText(sop.sop_id + " " + sop.title);
  first.setHeading(DocumentApp.ParagraphHeading.HEADING1);
  body.appendParagraph("Owner: " + sop.owner);
  body.appendParagraph("Mock data, fictional. Last updated: " + sop.last_updated);
  body.appendParagraph("Steps").setHeading(DocumentApp.ParagraphHeading.HEADING2);
  sop.steps.forEach(function (step) {
    body.appendParagraph(label(step.step_id) + SEP + step.text);
  });
}

// Run this by hand to put every doc back to the original steps (for example before recording the demo again).
function resetDocs() {
  const ids = docIds();
  DATA.sops.forEach(function (sop) {
    const doc = DocumentApp.openById(ids[sop.sop_id]);
    doc.getBody().clear();
    buildDoc(doc, sop);
    doc.saveAndClose();
  });
  Logger.log("Reset " + DATA.sops.length + " docs to the original steps.");
}

function moveToFolder(fileId, folder) {
  const file = DriveApp.getFileById(fileId);
  folder.addFile(file);
  DriveApp.getRootFolder().removeFile(file);
}

function label(stepId) {
  return /S\d+$/.exec(stepId)[0];
}

// ---------- web app ----------

function doGet(e) {
  return handle(e.parameter || {});
}

function doPost(e) {
  return handle(JSON.parse(e.postData.contents));
}

function handle(req) {
  if (req.token !== TOKEN) return out({ ok: false, error: "unauthorized" });
  try {
    if (req.action === "sops") return out({ ok: true, sops: readSops() });
    if (req.action === "tickets") return out({ ok: true, tickets: readTickets() });
    if (req.action === "applyChange") return out(applyChange(req));
    return out({ ok: false, error: "unknown action" });
  } catch (err) {
    return out({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function docIds() {
  const raw = PROPS.getProperty("DOCS");
  if (!raw) throw new Error("Run setup() first.");
  return JSON.parse(raw);
}

// ---------- read ----------

function readSops() {
  const ids = docIds();
  return Object.keys(ids).sort().map(function (sopId) {
    const doc = DocumentApp.openById(ids[sopId]);
    const heading = doc.getBody().getParagraphs()[0].getText();
    let owner = "";
    const steps = [];
    doc.getBody().getParagraphs().forEach(function (p) {
      const text = p.getText().trim();
      if (text.indexOf("Owner: ") === 0) owner = text.slice(7).trim();
      const m = STEP_LINE.exec(text);
      if (m) steps.push({ label: m[1], step_no: steps.length + 1, text: m[2].trim() });
    });
    return {
      sop_id: sopId,
      title: heading.replace(sopId, "").trim(),
      owner: owner,
      doc_id: ids[sopId],
      doc_url: doc.getUrl(),
      last_modified: DriveApp.getFileById(ids[sopId]).getLastUpdated().toISOString(),
      steps: steps,
    };
  });
}

function readTickets() {
  const sheet = SpreadsheetApp.openById(PROPS.getProperty("SHEET_ID")).getSheetByName("tickets");
  const values = sheet.getDataRange().getDisplayValues();
  const header = values[0];
  return values.slice(1).filter(function (row) { return row[0] !== ""; }).map(function (row) {
    const t = {};
    header.forEach(function (name, i) { t[name] = row[i]; });
    return t;
  });
}

// ---------- write back ----------

// req: sop_id, change_type (modify | replace | insert_after), step_label (the step changed or added),
//      after_label (insert_after only), old_text (modify and replace), new_text, note
function applyChange(req) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ids = docIds();
    if (!ids[req.sop_id]) return { ok: false, error: "No doc for " + req.sop_id };
    const doc = DocumentApp.openById(ids[req.sop_id]);
    const body = doc.getBody();
    const find = function (lab) {
      return body.getParagraphs().filter(function (p) {
        const m = STEP_LINE.exec(p.getText().trim());
        return m && m[1] === lab;
      })[0];
    };
    const line = req.step_label + SEP + req.new_text;

    if (req.change_type === "insert_after") {
      const existing = find(req.step_label);
      if (existing && existing.getText().trim() === line) return { ok: true, url: doc.getUrl(), already: true };
      const after = req.after_label ? find(req.after_label) : null;
      let anchor = after;
      if (!anchor) {
        anchor = body.getParagraphs().filter(function (p) { return p.getText().trim() === "Steps"; })[0];
      }
      if (!anchor) return { ok: false, error: "Could not find where to insert the step." };
      body.insertParagraph(body.getChildIndex(anchor) + 1, line);
    } else {
      const p = find(req.step_label);
      if (!p) return { ok: false, error: "Step " + req.step_label + " is not in the doc." };
      const current = STEP_LINE.exec(p.getText().trim())[2].trim();
      if (current === req.new_text.trim()) return { ok: true, url: doc.getUrl(), already: true };
      if (current !== (req.old_text || "").trim()) {
        return { ok: false, error: "The doc was edited since the last sync (step " + req.step_label + " differs). Sync, then try again." };
      }
      p.setText(line);
    }

    const stamp = Utilities.formatDate(new Date(), "UTC", "yyyy-MM-dd");
    body.getParagraphs().forEach(function (p) {
      if (p.getText().indexOf("Mock data, fictional. Last updated:") === 0) p.setText("Mock data, fictional. Last updated: " + stamp);
    });
    body.appendParagraph("Change log " + stamp + ": " + (req.note || "SOP updated from approved gap")).setItalic(true);
    doc.saveAndClose();
    return { ok: true, url: doc.getUrl() };
  } finally {
    lock.releaseLock();
  }
}
