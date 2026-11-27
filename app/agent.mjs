import {
  addUnits,
  availableQuantity,
  changeStatus,
  changeUsage,
  finishTrip,
  moveUnits,
  normalizeSearch,
  reclassifyUnits,
  removeFromTrip,
  reserveForTrip,
  startTrip,
} from "./domain.mjs";

// Lista cerrada: un asistente no puede eliminar modelos ni tocar los catálogos.
const ACTIONS = {
  moveUnits: [moveUnits, "Mover"],
  changeUsage: [changeUsage, "Cambiar uso"],
  changeStatus: [changeStatus, "Cambiar estado"],
  reclassifyUnits: [reclassifyUnits, "Reclasificar"],
  addUnits: [addUnits, "Añadir"],
  startTrip: [startTrip, "Iniciar viaje"],
  reserveForTrip: [reserveForTrip, "Añadir al viaje"],
  removeFromTrip: [removeFromTrip, "Quitar del viaje"],
  finishTrip: [finishTrip, "Finalizar viaje"],
};
const STATUS_TEXT = { good: "buen estado", broken: "rota", retired: "retirada" };
const CATALOG_OF = { locationId: "locations", usageId: "usages", typeId: "types", brandId: "brands" };

const nameOf = (items, id) => items.find((item) => item.id === id)?.name ?? "?";

// Sirve para repartos y entradas de viaje: ambos llevan modelo, ubicación, uso y estado.
function garment(state, item) {
  const model = state.models.find((candidate) => candidate.id === item.modelId);
  return [
    `${nameOf(state.types, model?.typeId)} ${model?.colorStyle ?? "?"} (${nameOf(state.brands, model?.brandId)})`,
    nameOf(state.locations, item.locationId),
    nameOf(state.usages, item.usageId),
    STATUS_TEXT[item.status] ?? item.status,
  ].join(" · ");
}

export function findAllocations(state, query = "") {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
  return state.allocations
    .map((allocation) => ({
      allocationId: allocation.id,
      garment: garment(state, allocation),
      notes: state.models.find((model) => model.id === allocation.modelId)?.notes ?? "",
      quantity: allocation.quantity,
      available: availableQuantity(state, allocation.id),
    }))
    .filter((row) => {
      const haystack = normalizeSearch(`${row.garment} ${row.notes}`);
      return words.every((word) => haystack.includes(word));
    });
}

export function describeInventory(state) {
  const catalog = (label, items) =>
    `${label}:\n${items.filter((item) => item.active).map((item) => `${item.id} = ${item.name}`).join("\n")}`;
  const trip = state.trips.find((candidate) => candidate.finishedAt === null);
  const entries = trip ? state.tripEntries.filter((entry) => entry.tripId === trip.id) : [];
  return [
    `Revisión: ${state.revision}`,
    catalog("Ubicaciones", state.locations),
    catalog("Usos", state.usages),
    catalog("Tipos de prenda", state.types),
    catalog("Marcas", state.brands),
    `Repartos (allocationId | prenda · ubicación base · uso · estado | unidades | disponibles):\n${findAllocations(state)
      .map((row) => `${row.allocationId} | ${row.garment} | ${row.quantity} | ${row.available}`)
      .join("\n")}`,
    trip
      ? `Viaje activo: ${trip.name}\nEn viaje (tripEntryId | prenda | unidades | equipaje):\n${entries
          .map((entry) => `${entry.id} | ${garment(state, entry)} | ${entry.quantity} | ${entry.equipment}`)
          .join("\n")}`
      : "Viaje activo: ninguno",
  ].join("\n\n");
}

export function agentPrompt(state) {
  return `Eres el asistente de mi armario. Debajo está el inventario actual. Cuando te diga qué hacer con mis prendas, localiza los repartos que encajan y responde SOLO con un bloque JSON como este:

{"revision": ${state.revision}, "actions": [{"action": "moveUnits", "allocationId": "…", "quantity": 1, "locationId": "…"}]}

Reglas:
- Usa únicamente ids que aparezcan en el inventario y mantén "revision" tal cual.
- Si una descripción encaja con varios repartos o con ninguno, pregúntame antes de responder con JSON.
- No encadenes dos acciones sobre las mismas unidades: los ids de reparto cambian al aplicarlas.

Acciones disponibles:
- moveUnits {allocationId, quantity, locationId}
- changeUsage {allocationId, quantity, usageId}
- changeStatus {allocationId o tripEntryId, quantity, status: "good" | "broken" | "retired"}
- reclassifyUnits {allocationId o tripEntryId, quantity, typeId, brandId, colorStyle}
- addUnits {typeId, brandId, colorStyle, quantity, locationId, usageId}
- startTrip {name, destination}
- reserveForTrip {allocationId, quantity, equipment}
- removeFromTrip {tripEntryId, quantity}
- finishTrip {}

${describeInventory(state)}`;
}

export function parsePlan(text) {
  const source = String(text).match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? String(text);
  const start = source.search(/[[{]/);
  const end = Math.max(source.lastIndexOf("}"), source.lastIndexOf("]"));
  if (start === -1 || end < start) throw new Error("No se encontró ningún JSON de acciones");
  let parsed;
  try {
    parsed = JSON.parse(source.slice(start, end + 1));
  } catch {
    throw new Error("El JSON de acciones no es válido");
  }
  const plan = Array.isArray(parsed) ? { actions: parsed } : parsed;
  if (!Array.isArray(plan?.actions) || !plan.actions.length) {
    throw new Error("El plan no contiene acciones");
  }
  return plan;
}

function describeAction(state, label, { allocationId, tripEntryId, quantity, ...rest }) {
  const source =
    state.allocations.find((allocation) => allocation.id === allocationId) ??
    state.tripEntries.find((entry) => entry.id === tripEntryId);
  const details = Object.entries(rest)
    .map(([key, value]) =>
      CATALOG_OF[key] ? nameOf(state[CATALOG_OF[key]], value) : String(STATUS_TEXT[value] ?? value),
    )
    .filter(Boolean);
  return [
    label,
    quantity && `${quantity} ×`,
    source && garment(state, source),
    details.length && `→ ${details.join(", ")}`,
  ]
    .filter(Boolean)
    .join(" ");
}

// Ensayo sin efectos: devuelve el resumen legible y el estado resultante.
export function previewPlan(state, plan) {
  if (plan.revision !== undefined && plan.revision !== state.revision) {
    throw new Error("El inventario ha cambiado desde que se copió; vuelve a copiarlo");
  }
  const draft = structuredClone(state);
  const lines = plan.actions.map((step, index) => {
    const { action, ...params } = Object(step);
    if (!Object.hasOwn(ACTIONS, action)) {
      throw new Error(`Acción ${index + 1}: «${action}» no está permitida`);
    }
    const [run, label] = ACTIONS[action];
    const line = describeAction(draft, label, params);
    try {
      run(draft, params);
    } catch (error) {
      throw new Error(`Acción ${index + 1} (${line}): ${error.message}`);
    }
    return line;
  });
  return { lines, state: draft };
}

// Todo o nada: si una acción falla, el estado queda intacto.
export function applyPlan(state, plan) {
  const { lines, state: next } = previewPlan(state, plan);
  for (const key of Object.keys(state)) delete state[key];
  Object.assign(state, next);
  return lines;
}
