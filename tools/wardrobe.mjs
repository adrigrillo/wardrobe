#!/usr/bin/env node
// CLI para que un agente trabaje sobre una copia exportada (el navegador sigue siendo la fuente autoritativa).
import { readFileSync, writeFileSync } from "node:fs";
import { applyPlan, describeInventory, findAllocations, parsePlan } from "../app/agent.mjs";
import { validateWardrobe } from "../app/domain.mjs";

const USAGE = `Uso:
  node tools/wardrobe.mjs <copia.json> show                      inventario completo con ids
  node tools/wardrobe.mjs <copia.json> find <palabras…>          repartos que contienen todas las palabras
  node tools/wardrobe.mjs <copia.json> apply <plan.json|-> [--write]
                                                                 simula el plan; --write guarda la copia`;

const [file, command, ...rest] = process.argv.slice(2);

try {
  if (!file || !["show", "find", "apply"].includes(command)) throw new Error(USAGE);
  const backup = JSON.parse(readFileSync(file, "utf8"));
  const wrapped = backup?.format === "WardrobeBackupV1";
  const state = validateWardrobe(wrapped ? backup.state : backup);

  if (command === "show") console.log(describeInventory(state));
  else if (command === "find") console.log(JSON.stringify(findAllocations(state, rest.join(" ")), null, 2));
  else {
    const write = rest.includes("--write");
    const planFile = rest.find((argument) => argument !== "--write") ?? "-";
    const plan = parsePlan(readFileSync(planFile === "-" ? 0 : planFile, "utf8"));
    for (const line of applyPlan(state, plan)) console.log(line);
    if (write) {
      const output = wrapped ? { ...backup, exportedAt: new Date().toISOString(), state } : state;
      writeFileSync(file, JSON.stringify(output, null, 2));
      console.log(`Guardado en ${file} (revisión ${state.revision}). Impórtalo en Ajustes → Importar JSON.`);
    } else console.log("Simulación: nada guardado. Añade --write para guardar.");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
