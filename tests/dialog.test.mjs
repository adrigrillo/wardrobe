import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Enter guarda el formulario del diálogo", async () => {
  const html = await readFile(new URL("../app/index.html", import.meta.url), "utf8");
  const form = html.match(/<form id="dialog-form"[\s\S]*?<\/form>/)[0];

  assert.equal(form.match(/<button[^>]+type="button"[^>]+value="cancel"/g).length, 2);
  assert.match(form, /<button id="dialog-submit"[^>]+type="submit"/);
  assert.doesNotMatch(form, /<button(?![^>]+type=)/);
});
