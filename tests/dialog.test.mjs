import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const appSource = await readFile(new URL("../app/app.mjs", import.meta.url), "utf8");
const stylesSource = await readFile(new URL("../app/styles.css", import.meta.url), "utf8");

function functionSource(name) {
  const start = appSource.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `No se encontró ${name}`);
  const next = appSource.indexOf("\nfunction ", start + 1);
  return appSource.slice(start, next === -1 ? undefined : next);
}

test("Enter guarda el formulario del diálogo", async () => {
  const html = await readFile(new URL("../app/index.html", import.meta.url), "utf8");
  const form = html.match(/<form id="dialog-form"[\s\S]*?<\/form>/)[0];

  assert.equal(form.match(/<button[^>]+type="button"[^>]+value="cancel"/g).length, 2);
  assert.match(form, /<button id="dialog-submit"[^>]+type="submit"/);
  assert.doesNotMatch(form, /<button(?![^>]+type=)/);
});

test("cambiar de ruta vuelve arriba y enfoca el contenido", () => {
  const handler = functionSource("handleRouteChange");

  assert.match(
    handler,
    /render\(\);\s*window\.scrollTo\(\{ top: 0, left: 0, behavior: "instant" \}\);\s*document\.querySelector\("#contenido"\)\.focus\(\{ preventScroll: true \}\);/,
  );
  assert.match(appSource, /window\.addEventListener\("hashchange", handleRouteChange\);/);
});

test("los filtros secundarios usan disclosures nativos", () => {
  for (const name of ["renderLocationDetail", "renderGarments"]) {
    const renderer = functionSource(name);
    assert.match(renderer, /<details class="filter-options"/);
    assert.match(renderer, /class="form-grid filter-options-body"/);
  }
  assert.match(
    stylesSource,
    /\.allocation-controls:not\(\[open\]\) > \.allocation-actions,\s*\.model-controls:not\(\[open\]\) > \.allocation-actions\s*\{\s*display:\s*none;/,
  );
  assert.match(stylesSource, /details\.filter-options:not\(\[open\]\) > \.filter-options-body\s*\{\s*display:\s*none;/);
  assert.match(functionSource("filterOptionsOpen"), /hasActiveFilters \|\| wideLayout\.matches/);
  assert.match(appSource, /wideLayout\.addEventListener\("change", \(\) => wardrobe && render\(\)\);/);
});

test("añadir prendas exige elegir los campos críticos", () => {
  const addForm = functionSource("openAddUnits");
  const placeholders = {
    typeId: "Selecciona un tipo",
    locationId: "Selecciona una ubicación",
    usageId: "Selecciona un uso",
  };

  for (const [name, label] of Object.entries(placeholders)) {
    const options = addForm.match(new RegExp(`<select name="${name}" required>([\\s\\S]*?)</select>`))?.[1];
    assert.ok(options, `Falta el selector ${name}`);
    assert.match(options, new RegExp(`<option(?=[^>]*value="")(?=[^>]*selected)(?=[^>]*disabled)[^>]*>${label}</option>`));
  }
});

test("el viaje no lista todo el armario antes de buscar", () => {
  const candidates = functionSource("travelCandidatesHtml");
  assert.match(candidates, /if \(!needle\) return `<p class="empty-state">[^`]*buscar[^`]*<\/p>`;/i);
});
