import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { agentPrompt, applyPlan, findAllocations, parsePlan, previewPlan } from "../app/agent.mjs";
import { addCatalogItem, addUnits, createWardrobe } from "../app/domain.mjs";

const named = (items, name) => items.find((item) => item.name === name).id;

function wardrobe() {
  const state = createWardrobe();
  const ids = {
    homeId: addCatalogItem(state, { catalog: "locations", name: "Alcorcón" }),
    villageId: addCatalogItem(state, { catalog: "locations", name: "Pueblo" }),
    usageId: addCatalogItem(state, { catalog: "usages", name: "Salir" }),
    brandId: addCatalogItem(state, { catalog: "brands", name: "Nike" }),
  };
  const add = (type, colorStyle, brandId) =>
    addUnits(state, {
      typeId: named(state.types, type),
      brandId,
      colorStyle,
      quantity: 3,
      locationId: ids.homeId,
      usageId: ids.usageId,
    }).allocationId;
  ids.blueId = add("Camiseta", "Azul marino", ids.brandId);
  ids.redId = add("Camiseta", "Roja", named(state.brands, "Sin marca"));
  return { state, ids };
}

test("find exige todas las palabras, sin tildes ni orden", () => {
  const { state, ids } = wardrobe();
  const found = findAllocations(state, "nike CAMISETA alcorcon");
  assert.deepEqual(found.map((row) => row.allocationId), [ids.blueId]);
  assert.equal(found[0].available, 3);
  assert.equal(findAllocations(state, "camiseta").length, 2);
  assert.equal(findAllocations(state, "camiseta verde").length, 0);
});

test("el prompt incluye la revisión y los ids de reparto", () => {
  const { state, ids } = wardrobe();
  const prompt = agentPrompt(state);
  assert.match(prompt, new RegExp(`"revision": ${state.revision}`));
  assert.ok(prompt.includes(`${ids.blueId} | Camiseta Azul marino (Nike) · Alcorcón · Salir · buen estado | 3 | 3`));
});

test("parsePlan acepta la respuesta de un chat con bloque de código", () => {
  const plan = parsePlan('Claro:\n```json\n{"revision": 4, "actions": [{"action": "finishTrip"}]}\n```\n¿Algo más?');
  assert.deepEqual(plan, { revision: 4, actions: [{ action: "finishTrip" }] });
  assert.deepEqual(parsePlan('[{"action":"finishTrip"}]'), { actions: [{ action: "finishTrip" }] });
  assert.throws(() => parsePlan("no puedo ayudarte"), /No se encontró/);
  assert.throws(() => parsePlan('{"actions": []}'), /no contiene acciones/);
});

test("applyPlan aplica el plan y lo resume", () => {
  const { state, ids } = wardrobe();
  const lines = applyPlan(state, {
    revision: state.revision,
    actions: [
      { action: "moveUnits", allocationId: ids.blueId, quantity: 2, locationId: ids.villageId },
      { action: "startTrip", name: "Sierra" },
      { action: "reserveForTrip", allocationId: ids.redId, quantity: 1 },
    ],
  });
  assert.equal(lines[0], "Mover 2 × Camiseta Azul marino (Nike) · Alcorcón · Salir · buen estado → Pueblo");
  assert.equal(findAllocations(state, "azul pueblo")[0].quantity, 2);
  assert.equal(findAllocations(state, "roja")[0].available, 2);
});

test("un plan que falla a medias no cambia nada", () => {
  const { state, ids } = wardrobe();
  const before = structuredClone(state);
  const plan = {
    actions: [
      { action: "moveUnits", allocationId: ids.blueId, quantity: 1, locationId: ids.villageId },
      { action: "moveUnits", allocationId: ids.redId, quantity: 99, locationId: ids.villageId },
    ],
  };
  assert.throws(() => applyPlan(state, plan), /Acción 2 .*No hay suficientes unidades/);
  assert.deepEqual(state, before);
});

test("se rechazan acciones fuera de la lista y revisiones antiguas", () => {
  const { state, ids } = wardrobe();
  const modelId = state.models[0].id;
  for (const action of ["deleteModel", "constructor", undefined]) {
    assert.throws(() => previewPlan(state, { actions: [{ action, modelId }] }), /no está permitida/);
  }
  assert.throws(() => previewPlan(state, { actions: ["finishTrip"] }), /no está permitida/);
  assert.throws(
    () => previewPlan(state, { revision: state.revision - 1, actions: [{ action: "finishTrip" }] }),
    /ha cambiado/,
  );
  assert.equal(state.models.length, 2);
  assert.ok(ids.blueId);
});

test("la CLI simula por defecto y solo guarda con --write", () => {
  const { state, ids } = wardrobe();
  const directory = mkdtempSync(join(tmpdir(), "wardrobe-"));
  const backup = join(directory, "copia.json");
  const planFile = join(directory, "plan.json");
  const original = JSON.stringify({ format: "WardrobeBackupV1", exportedAt: state.updatedAt, state });
  writeFileSync(backup, original);
  writeFileSync(
    planFile,
    JSON.stringify([{ action: "changeStatus", allocationId: ids.redId, quantity: 1, status: "broken" }]),
  );
  const cli = fileURLToPath(new URL("../tools/wardrobe.mjs", import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [cli, backup, ...args], { encoding: "utf8" });

  assert.match(run("find", "roja").stdout, new RegExp(ids.redId));
  const dry = run("apply", planFile);
  assert.match(dry.stdout, /Cambiar estado 1 × Camiseta Roja .* → rota\nSimulación/);
  assert.equal(readFileSync(backup, "utf8"), original);

  assert.equal(run("apply", planFile, "--write").status, 0);
  const saved = JSON.parse(readFileSync(backup, "utf8"));
  assert.equal(saved.format, "WardrobeBackupV1");
  assert.equal(saved.state.revision, state.revision + 1);
  assert.equal(run("apply", join(directory, "missing.json")).status, 1);
});
