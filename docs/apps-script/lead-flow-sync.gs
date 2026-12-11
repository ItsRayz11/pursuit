/**
 * Tells Pursuit that this sheet changed, so a status you edit here shows up there within seconds.
 * It sends only the spreadsheet's id. No lead data leaves the sheet through this script.
 *
 * Set up (once, by someone who can edit the sheet):
 *  1. In the sheet: Extensions > Apps Script. Replace what is there with this file and save.
 *  2. Project Settings (gear) > Script properties. Add:
 *       PURSUIT_URL      your Pursuit address, for example https://example.netlify.app
 *       PURSUIT_SECRET   the same value as SHEET_WEBHOOK_SECRET in Pursuit
 *  3. Back in the editor, choose "setUp" at the top, press Run, and allow the permissions it asks for.
 */
function setUp() {
  var sheet = SpreadsheetApp.getActive();
  var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === "notifyPursuit"; });
  if (!has) {
    ScriptApp.newTrigger("notifyPursuit").forSpreadsheet(sheet).onEdit().create();
    ScriptApp.newTrigger("notifyPursuit").forSpreadsheet(sheet).onChange().create(); // rows added by the ad forms
  }
  notifyPursuit();
}

function notifyPursuit() {
  var p = PropertiesService.getScriptProperties();
  var url = p.getProperty("PURSUIT_URL"), secret = p.getProperty("PURSUIT_SECRET");
  if (!url || !secret) throw new Error("Add PURSUIT_URL and PURSUIT_SECRET in Project Settings > Script properties.");
  // Several edits in a row become one message. Pursuit reads the whole tab each time, so nothing is missed.
  var cache = CacheService.getScriptCache();
  if (cache.get("waiting")) return;
  cache.put("waiting", "1", 20);
  Utilities.sleep(5000);
  cache.remove("waiting");
  var res = UrlFetchApp.fetch(url.replace(/\/+$/, "") + "/api/sheet/webhook", {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { "x-webhook-secret": secret },
    payload: JSON.stringify({ spreadsheetId: SpreadsheetApp.getActive().getId() }),
  });
  if (res.getResponseCode() !== 200) console.error("Pursuit answered " + res.getResponseCode());
}
