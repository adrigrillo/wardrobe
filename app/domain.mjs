export const SCHEMA_VERSION = 1;

export const STATUS = Object.freeze({
  GOOD: "good",
  BROKEN: "broken",
  RETIRED: "retired",
});

export const SEASON = Object.freeze({
  SUMMER: "summer",
  WINTER: "winter",
  ALL_YEAR: "all-year",
  UNSPECIFIED: "unspecified",
});

const STATUSES = new Set(Object.values(STATUS));
const SEASONS = new Set(Object.values(SEASON));

const TYPE_NAMES = [
  "Sin especificar",
  "Chándal",
  "Camiseta",
  "Polo",
  "Bañador",
  "Pantalón",
  "Leggings",
  "Culot",
  "Maillot",
  "Polar",
  "Sudadera",
  "Cortavientos",
  "Chaqueta",
  "Sobrecamisa",
  "Jersey",
  "Calcetín",
  "Calzoncillo",
  "Zapatillas",
  "Camisa",
  "Gorro",
  "Braga de cuello",
  "Guantes",
];
const now = () => new Date().toISOString();
const newId = () => globalThis.crypto.randomUUID();
const CATALOGS = new Set(["types", "brands", "locations", "usages"]);
const LOCATION_ICON_MAX_LENGTH = 16;

export function normalizeIdentity(value) {
  if (typeof value !== "string") throw new TypeError("La identidad debe ser texto");
  return value
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("es");
}

function cleanText(value, label, allowEmpty = false) {
  if (typeof value !== "string") throw new TypeError(`${label} debe ser texto`);
  const cleaned = value.trim().replace(/\s+/g, " ");
  if (!allowEmpty && !cleaned) throw new Error(`${label} es obligatorio`);
  return cleaned;
}

export function normalizeSearch(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("es")
    .trim();
}

function cleanLocationIcon(value = "") {
  const icon = cleanText(value ?? "", "Icono", true);
  if (icon.length > LOCATION_ICON_MAX_LENGTH) {
    throw new Error(`El icono no puede superar ${LOCATION_ICON_MAX_LENGTH} caracteres`);
  }
  return icon;
}

function quantity(value) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error("La cantidad debe ser un entero positivo");
  }
  return value;
}

function itemById(items, id, label) {
  const item = items.find((candidate) => candidate.id === id);
  if (!item) throw new Error(`${label} no existe`);
  return item;
}

function activeItem(items, id, label) {
  const item = itemById(items, id, label);
  if (!item.active) throw new Error(`${label} está desactivado`);
  return item;
}

function selectedCatalog(state, catalogName) {
  if (!CATALOGS.has(catalogName)) throw new Error("Catálogo desconocido");
  return state[catalogName];
}

function catalog(names, protectedName) {
  return names.map((name) => ({
    id: newId(),
    name,
    active: true,
    ...(name === protectedName ? { protected: true } : {}),
  }));
}

export function createWardrobe({ wardrobeId = newId() } = {}) {
  const state = {
    schemaVersion: SCHEMA_VERSION,
    wardrobeId,
    revision: 0,
    updatedAt: now(),
    types: catalog(TYPE_NAMES, "Sin especificar"),
    brands: catalog(["Sin marca"], "Sin marca"),
    locations: [],
    usages: [],
    models: [],
    allocations: [],
    trips: [],
    tripEntries: [],
    reviewIssues: [],
  };
  return validateWardrobe(state);
}

function assertUniqueIds(items, label) {
  const ids = new Set();
  for (const item of items) {
    if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.id) {
      throw new Error(`${label}: id inválido`);
    }
    if (!/^[\w-]+$/.test(item.id)) throw new Error(`${label}: id inválido`);
    if (ids.has(item.id)) throw new Error(`${label}: id duplicado`);
    ids.add(item.id);
  }
}

function validateCatalog(items, label) {
  assertUniqueIds(items, label);
  const names = new Set();
  for (const item of items) {
    const name = normalizeIdentity(item.name);
    if (!name) throw new Error(`${label}: nombre vacío`);
    if (names.has(name)) throw new Error(`${label}: nombre duplicado`);
    if (typeof item.active !== "boolean") throw new Error(`${label}: active inválido`);
    if (item.protected !== undefined && typeof item.protected !== "boolean") {
      throw new Error(`${label}: protected inválido`);
    }
    names.add(name);
  }
}

function modelKey(model) {
  return `${model.typeId}\u0000${model.brandId}\u0000${normalizeIdentity(model.colorStyle)}`;
}

function allocationKey(allocation) {
  return [
    allocation.modelId,
    allocation.locationId,
    allocation.usageId,
    allocation.status,
  ].join("\u0000");
}

function validDate(value) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

export function validateWardrobe(state) {
  if (!state || typeof state !== "object") throw new Error("Backup inválido");
  if (state.schemaVersion !== SCHEMA_VERSION) throw new Error("Versión de backup desconocida");
  if (typeof state.wardrobeId !== "string" || !state.wardrobeId) {
    throw new Error("wardrobeId inválido");
  }
  if (!Number.isInteger(state.revision) || state.revision < 0) {
    throw new Error("revision inválida");
  }
  if (!validDate(state.updatedAt)) throw new Error("updatedAt inválido");

  for (const field of [
    "types",
    "brands",
    "locations",
    "usages",
    "models",
    "allocations",
    "trips",
    "tripEntries",
    "reviewIssues",
  ]) {
    if (!Array.isArray(state[field])) throw new Error(`${field} debe ser una lista`);
  }

  validateCatalog(state.types, "Tipos");
  validateCatalog(state.brands, "Marcas");
  validateCatalog(state.locations, "Ubicaciones");
  validateCatalog(state.usages, "Usos");
  for (const location of state.locations) {
    if (
      location.icon !== undefined &&
      (!location.icon || cleanLocationIcon(location.icon) !== location.icon)
    ) {
      throw new Error("Ubicaciones: icono inválido");
    }
  }
  assertUniqueIds(state.models, "Modelos");
  assertUniqueIds(state.allocations, "Repartos");
  assertUniqueIds(state.trips, "Viajes");
  assertUniqueIds(state.tripEntries, "Entradas de viaje");
  assertUniqueIds(state.reviewIssues, "Incidencias");

  const identities = new Set();
  for (const model of state.models) {
    itemById(state.types, model.typeId, "Tipo");
    itemById(state.brands, model.brandId, "Marca");
    if (!normalizeIdentity(model.colorStyle)) throw new Error("Color/estilo vacío");
    if (!SEASONS.has(model.season)) throw new Error("Temporada inválida");
    if (typeof model.notes !== "string") throw new Error("Notas de modelo inválidas");
    const key = modelKey(model);
    if (identities.has(key)) throw new Error("Modelo duplicado");
    identities.add(key);
  }

  const allocationKeys = new Set();
  for (const allocation of state.allocations) {
    itemById(state.models, allocation.modelId, "Modelo");
    itemById(state.locations, allocation.locationId, "Ubicación");
    itemById(state.usages, allocation.usageId, "Uso");
    if (!STATUSES.has(allocation.status)) throw new Error("Estado inválido");
    quantity(allocation.quantity);
    const key = allocationKey(allocation);
    if (allocationKeys.has(key)) throw new Error("Reparto duplicado");
    allocationKeys.add(key);
  }

  let activeTrips = 0;
  for (const trip of state.trips) {
    cleanText(trip.name, "Nombre del viaje");
    cleanText(trip.destination, "Destino", true);
    cleanText(trip.notes, "Notas", true);
    if (!validDate(trip.startedAt)) throw new Error("Fecha de inicio inválida");
    if (trip.finishedAt !== null && !validDate(trip.finishedAt)) {
      throw new Error("Fecha de fin inválida");
    }
    if (trip.finishedAt === null) activeTrips += 1;
  }
  if (activeTrips > 1) throw new Error("Solo puede haber un viaje activo");

  const activeTripIds = new Set(
    state.trips.filter((trip) => trip.finishedAt === null).map((trip) => trip.id),
  );
  const reservations = new Map();
  const activeEntryKeys = new Set();
  for (const entry of state.tripEntries) {
    itemById(state.trips, entry.tripId, "Viaje");
    itemById(state.models, entry.modelId, "Modelo");
    itemById(state.locations, entry.locationId, "Ubicación");
    itemById(state.usages, entry.usageId, "Uso");
    if (!STATUSES.has(entry.status)) throw new Error("Estado de viaje inválido");
    quantity(entry.quantity);
    cleanText(entry.equipment, "Equipaje", true);

    if (activeTripIds.has(entry.tripId)) {
      const allocation = itemById(state.allocations, entry.allocationId, "Reparto reservado");
      if (
        entry.modelId !== allocation.modelId ||
        entry.locationId !== allocation.locationId ||
        entry.usageId !== allocation.usageId ||
        entry.status !== allocation.status
      ) {
        throw new Error("La reserva no coincide con su reparto");
      }
      const entryKey = `${entry.tripId}\u0000${entry.allocationId}\u0000${entry.equipment}`;
      if (activeEntryKeys.has(entryKey)) throw new Error("Reserva duplicada");
      activeEntryKeys.add(entryKey);
      reservations.set(
        entry.allocationId,
        (reservations.get(entry.allocationId) ?? 0) + entry.quantity,
      );
    }
  }
  for (const [allocationId, reserved] of reservations) {
    if (reserved > itemById(state.allocations, allocationId, "Reparto").quantity) {
      throw new Error("La reserva supera la cantidad del reparto");
    }
  }
  return state;
}

function touch(state) {
  state.revision += 1;
  state.updatedAt = now();
}

function mutate(state, operation) {
  validateWardrobe(state);
  const draft = structuredClone(state);
  const result = operation(draft);
  touch(draft);
  validateWardrobe(draft);
  for (const key of Object.keys(state)) delete state[key];
  Object.assign(state, draft);
  return result;
}

export function addCatalogItem(state, { catalog, name, icon = "" }) {
  return mutate(state, (draft) => {
    const items = selectedCatalog(draft, catalog);
    const cleaned = cleanText(name, "Nombre");
    const normalized = normalizeIdentity(cleaned);
    if (items.some((item) => normalizeIdentity(item.name) === normalized)) {
      throw new Error("Ya existe una entrada con ese nombre");
    }
    const item = { id: newId(), name: cleaned, active: true };
    const cleanedIcon = catalog === "locations" ? cleanLocationIcon(icon) : "";
    if (cleanedIcon) item.icon = cleanedIcon;
    items.push(item);
    return item.id;
  });
}

export function renameCatalogItem(state, { catalog, id, name, icon }) {
  return mutate(state, (draft) => {
    const items = selectedCatalog(draft, catalog);
    const item = itemById(items, id, "Entrada de catálogo");
    const cleaned = cleanText(name, "Nombre");
    const editsProtectedLocationIcon =
      catalog === "locations" && icon !== undefined && cleaned === item.name;
    if (item.protected && !editsProtectedLocationIcon) {
      throw new Error("Una entrada protegida no se puede renombrar");
    }
    const normalized = normalizeIdentity(cleaned);
    if (
      items.some(
        (candidate) =>
          candidate.id !== id && normalizeIdentity(candidate.name) === normalized,
      )
    ) {
      throw new Error("Ya existe una entrada con ese nombre");
    }
    item.name = cleaned;
    if (catalog === "locations" && icon !== undefined) {
      const cleanedIcon = cleanLocationIcon(icon);
      if (cleanedIcon) item.icon = cleanedIcon;
      else delete item.icon;
    }
    return item.id;
  });
}

function catalogItemIsReferenced(state, catalog, id) {
  if (catalog === "types") return state.models.some((model) => model.typeId === id);
  if (catalog === "brands") return state.models.some((model) => model.brandId === id);
  const field = catalog === "locations" ? "locationId" : "usageId";
  return state.allocations.some((allocation) => allocation[field] === id);
}

export function setCatalogItemActive(state, { catalog, id, active }) {
  if (typeof active !== "boolean") throw new Error("active debe ser booleano");
  return mutate(state, (draft) => {
    const item = itemById(selectedCatalog(draft, catalog), id, "Entrada de catálogo");
    if (!active && item.protected) {
      throw new Error("Una entrada protegida no se puede desactivar");
    }
    if (!active && catalogItemIsReferenced(draft, catalog, id)) {
      throw new Error("La entrada sigue teniendo referencias");
    }
    item.active = active;
    return item.id;
  });
}

function activeTrip(state) {
  return state.trips.find((trip) => trip.finishedAt === null);
}

function reservedQuantity(state, allocationId) {
  const trip = activeTrip(state);
  if (!trip) return 0;
  return state.tripEntries
    .filter((entry) => entry.tripId === trip.id && entry.allocationId === allocationId)
    .reduce((total, entry) => total + entry.quantity, 0);
}

function unreservedQuantity(state, allocationId) {
  const allocation = itemById(state.allocations, allocationId, "Reparto");
  return allocation.quantity - reservedQuantity(state, allocationId);
}

export function availableQuantity(state, allocationId) {
  const allocation = itemById(state.allocations, allocationId, "Reparto");
  return allocation.status === STATUS.RETIRED ? 0 : unreservedQuantity(state, allocationId);
}

export function filterLocationAllocations(
  state,
  { locationId, usageId = "", status = "", season = "" },
) {
  return state.allocations.filter((allocation) => {
    if (allocation.locationId !== locationId) return false;
    if (usageId && allocation.usageId !== usageId) return false;
    if (status && allocation.status !== status) return false;
    return !season || itemById(state.models, allocation.modelId, "Modelo").season === season;
  });
}

function addToAllocation(state, attributes, amount) {
  const existing = state.allocations.find(
    (allocation) => allocationKey(allocation) === allocationKey(attributes),
  );
  if (existing) {
    existing.quantity += amount;
    return existing;
  }
  const allocation = { id: newId(), ...attributes, quantity: amount };
  state.allocations.push(allocation);
  return allocation;
}

function removeEmptyAllocation(state, allocation) {
  if (allocation.quantity === 0) {
    state.allocations.splice(state.allocations.indexOf(allocation), 1);
  }
}

function findModel(state, typeId, brandId, colorStyle) {
  const key = modelKey({ typeId, brandId, colorStyle });
  return state.models.find((model) => modelKey(model) === key);
}

function resolveModel(state, spec, defaults = {}) {
  const explicitModelId = spec.targetModelId ?? spec.modelId;
  if (explicitModelId) {
    return { model: itemById(state.models, explicitModelId, "Modelo"), created: false };
  }

  activeItem(state.types, spec.typeId, "Tipo");
  activeItem(state.brands, spec.brandId, "Marca");
  const colorStyle = cleanText(spec.colorStyle, "Color/estilo");
  const existing = findModel(state, spec.typeId, spec.brandId, colorStyle);
  if (existing) return { model: existing, created: false };

  const season = spec.season ?? defaults.season ?? SEASON.UNSPECIFIED;
  if (!SEASONS.has(season)) throw new Error("Temporada inválida");
  const model = {
    id: newId(),
    typeId: spec.typeId,
    brandId: spec.brandId,
    colorStyle,
    season,
    notes: cleanText(spec.notes ?? defaults.notes ?? "", "Notas", true),
  };
  state.models.push(model);
  return { model, created: true };
}

export function addUnits(state, spec) {
  return mutate(state, (draft) => {
    const amount = quantity(spec.quantity);
    activeItem(draft.locations, spec.locationId, "Ubicación");
    activeItem(draft.usages, spec.usageId, "Uso");
    const status = spec.status ?? STATUS.GOOD;
    if (!STATUSES.has(status)) throw new Error("Estado inválido");
    const { model, created } = resolveModel(draft, spec);
    const allocation = addToAllocation(
      draft,
      { modelId: model.id, locationId: spec.locationId, usageId: spec.usageId, status },
      amount,
    );
    return { modelId: model.id, allocationId: allocation.id, createdModel: created };
  });
}

function transferAvailable(state, allocationId, amount, changes, allowRetired = false) {
  const source = itemById(state.allocations, allocationId, "Reparto");
  quantity(amount);
  const transferable = allowRetired
    ? unreservedQuantity(state, allocationId)
    : availableQuantity(state, allocationId);
  if (amount > transferable) {
    throw new Error("No hay suficientes unidades disponibles");
  }
  const targetAttributes = {
    modelId: changes.modelId ?? source.modelId,
    locationId: changes.locationId ?? source.locationId,
    usageId: changes.usageId ?? source.usageId,
    status: changes.status ?? source.status,
  };
  if (allocationKey(source) === allocationKey(targetAttributes)) return source;
  source.quantity -= amount;
  const target = addToAllocation(state, targetAttributes, amount);
  removeEmptyAllocation(state, source);
  return target;
}

export function moveUnits(state, { allocationId, quantity: amount, locationId }) {
  return mutate(state, (draft) => {
    activeItem(draft.locations, locationId, "Ubicación");
    return transferAvailable(draft, allocationId, amount, { locationId }).id;
  });
}

export function changeUsage(state, { allocationId, quantity: amount, usageId }) {
  return mutate(state, (draft) => {
    activeItem(draft.usages, usageId, "Uso");
    return transferAvailable(draft, allocationId, amount, { usageId }).id;
  });
}

function activeEntry(state, tripEntryId) {
  const entry = itemById(state.tripEntries, tripEntryId, "Entrada de viaje");
  const trip = activeTrip(state);
  if (!trip || entry.tripId !== trip.id) throw new Error("La entrada no pertenece al viaje activo");
  return entry;
}

function transferReserved(state, tripEntryId, amount, changes) {
  const entry = activeEntry(state, tripEntryId);
  quantity(amount);
  if (amount > entry.quantity) throw new Error("La reserva no contiene tantas unidades");
  const source = itemById(state.allocations, entry.allocationId, "Reparto reservado");
  const targetAttributes = {
    modelId: changes.modelId ?? source.modelId,
    locationId: source.locationId,
    usageId: source.usageId,
    status: changes.status ?? source.status,
  };
  if (allocationKey(source) === allocationKey(targetAttributes)) return entry;

  source.quantity -= amount;
  const target = addToAllocation(state, targetAttributes, amount);
  removeEmptyAllocation(state, source);
  const targetEntry = state.tripEntries.find(
    (candidate) =>
      candidate.id !== entry.id &&
      candidate.tripId === entry.tripId &&
      candidate.allocationId === target.id &&
      candidate.equipment === entry.equipment,
  );
  const snapshot = {
    allocationId: target.id,
    modelId: target.modelId,
    locationId: target.locationId,
    usageId: target.usageId,
    status: target.status,
  };

  if (amount === entry.quantity) {
    if (targetEntry) {
      targetEntry.quantity += amount;
      state.tripEntries.splice(state.tripEntries.indexOf(entry), 1);
      return targetEntry;
    }
    Object.assign(entry, snapshot);
    return entry;
  }

  entry.quantity -= amount;
  if (targetEntry) {
    targetEntry.quantity += amount;
    return targetEntry;
  }
  const splitEntry = { ...entry, id: newId(), ...snapshot, quantity: amount };
  state.tripEntries.push(splitEntry);
  return splitEntry;
}

export function changeStatus(
  state,
  { allocationId, tripEntryId, quantity: amount, status },
) {
  if (!STATUSES.has(status)) throw new Error("Estado inválido");
  return mutate(state, (draft) =>
    tripEntryId
      ? transferReserved(draft, tripEntryId, amount, { status }).id
      : transferAvailable(draft, allocationId, amount, { status }, true).id,
  );
}

export function reclassifyUnits(state, spec) {
  return mutate(state, (draft) => {
    const sourceAllocation = spec.tripEntryId
      ? itemById(
          draft.allocations,
          activeEntry(draft, spec.tripEntryId).allocationId,
          "Reparto reservado",
        )
      : itemById(draft.allocations, spec.allocationId, "Reparto");
    const sourceModel = itemById(draft.models, sourceAllocation.modelId, "Modelo");
    const { model, created } = resolveModel(draft, spec, sourceModel);
    if (model.id === sourceModel.id) {
      throw new Error("Elige otro tipo, marca o color/estilo para reclasificar");
    }
    const target = spec.tripEntryId
      ? transferReserved(draft, spec.tripEntryId, spec.quantity, { modelId: model.id })
      : transferAvailable(draft, spec.allocationId, spec.quantity, { modelId: model.id });
    return {
      modelId: model.id,
      allocationId: target.allocationId ?? target.id,
      tripEntryId: target.tripId ? target.id : null,
      createdModel: created,
    };
  });
}

export function startTrip(state, { name, destination = "", notes = "" }) {
  return mutate(state, (draft) => {
    if (activeTrip(draft)) throw new Error("Ya hay un viaje activo");
    const trip = {
      id: newId(),
      name: cleanText(name, "Nombre del viaje"),
      destination: cleanText(destination, "Destino", true),
      notes: cleanText(notes, "Notas", true),
      startedAt: now(),
      finishedAt: null,
    };
    draft.trips.push(trip);
    return trip.id;
  });
}

export function reserveForTrip(
  state,
  { allocationId, quantity: amount, equipment = "" },
) {
  return mutate(state, (draft) => {
    const trip = activeTrip(draft);
    if (!trip) throw new Error("No hay ningún viaje activo");
    const allocation = itemById(draft.allocations, allocationId, "Reparto");
    quantity(amount);
    if (allocation.status === STATUS.RETIRED) throw new Error("Una prenda retirada no puede viajar");
    if (amount > availableQuantity(draft, allocationId)) {
      throw new Error("No hay suficientes unidades disponibles");
    }
    const cleanEquipment = cleanText(equipment, "Equipaje", true);
    const existing = draft.tripEntries.find(
      (entry) =>
        entry.tripId === trip.id &&
        entry.allocationId === allocation.id &&
        entry.equipment === cleanEquipment,
    );
    if (existing) {
      existing.quantity += amount;
      return existing.id;
    }
    const entry = {
      id: newId(),
      tripId: trip.id,
      allocationId: allocation.id,
      modelId: allocation.modelId,
      locationId: allocation.locationId,
      usageId: allocation.usageId,
      status: allocation.status,
      quantity: amount,
      equipment: cleanEquipment,
    };
    draft.tripEntries.push(entry);
    return entry.id;
  });
}

export function removeFromTrip(state, { tripEntryId, quantity: amount }) {
  return mutate(state, (draft) => {
    const entry = activeEntry(draft, tripEntryId);
    quantity(amount);
    if (amount > entry.quantity) throw new Error("La reserva no contiene tantas unidades");
    if (amount === entry.quantity) {
      draft.tripEntries.splice(draft.tripEntries.indexOf(entry), 1);
      return null;
    }
    entry.quantity -= amount;
    return entry.id;
  });
}

export function finishTrip(state) {
  return mutate(state, (draft) => {
    const trip = activeTrip(draft);
    if (!trip) throw new Error("No hay ningún viaje activo");
    trip.finishedAt = now();
    return trip.id;
  });
}

export function deleteModel(state, modelId) {
  return mutate(state, (draft) => {
    const model = itemById(draft.models, modelId, "Modelo");
    if (draft.tripEntries.some((entry) => entry.modelId === model.id)) {
      throw new Error("No se puede eliminar un modelo con historial de viajes");
    }
    draft.allocations = draft.allocations.filter((allocation) => allocation.modelId !== model.id);
    draft.reviewIssues = draft.reviewIssues.filter((issue) => issue.modelId !== model.id);
    draft.models.splice(draft.models.indexOf(model), 1);
  });
}

export function updateModelDetails(state, { modelId, season, notes }) {
  return mutate(state, (draft) => {
    const model = itemById(draft.models, modelId, "Modelo");
    if (!SEASONS.has(season)) throw new Error("Temporada inválida");
    model.season = season;
    model.notes = cleanText(notes, "Notas", true);
    return model.id;
  });
}

export function setIssueResolved(state, { issueId, resolved }) {
  if (typeof resolved !== "boolean") throw new Error("resolved debe ser booleano");
  return mutate(state, (draft) => {
    const issue = itemById(draft.reviewIssues, issueId, "Incidencia");
    issue.resolved = resolved;
    return issue.id;
  });
}

export function matchesAllocationFilters(allocation, filters) {
  return (
    (!filters.location || allocation.locationId === filters.location) &&
    (!filters.usage || allocation.usageId === filters.usage) &&
    (!filters.status || allocation.status === filters.status)
  );
}

function nameOf(items, id) {
  return items.find((item) => item.id === id)?.name ?? "";
}

export function matchingModels(state, filters) {
  const search = normalizeSearch(filters.search);
  return state.models
    .filter((model) => {
      const haystack = normalizeSearch(
        `${model.colorStyle} ${nameOf(state.types, model.typeId)} ${nameOf(state.brands, model.brandId)} ${model.notes}`,
      );
      if (search && !haystack.includes(search)) return false;
      if (filters.type && model.typeId !== filters.type) return false;
      if (filters.brand && model.brandId !== filters.brand) return false;
      if (filters.season && model.season !== filters.season) return false;
      return state.allocations.some(
        (allocation) =>
          allocation.modelId === model.id && matchesAllocationFilters(allocation, filters),
      );
    })
    .sort((a, b) => a.colorStyle.localeCompare(b.colorStyle, "es", { sensitivity: "base" }));
}

export function tripCandidates(state, search) {
  const needle = normalizeSearch(search);
  if (!needle) return [];
  return state.allocations
    .filter((allocation) => allocation.status !== STATUS.RETIRED && availableQuantity(state, allocation.id) > 0)
    .filter((allocation) => {
      const model = itemById(state.models, allocation.modelId, "Modelo");
      const value = `${model.colorStyle} ${nameOf(state.types, model.typeId)} ${nameOf(state.brands, model.brandId)} ${nameOf(state.locations, allocation.locationId)} ${nameOf(state.usages, allocation.usageId)}`;
      return normalizeSearch(value).includes(needle);
    })
    .sort((left, right) =>
      itemById(state.models, left.modelId, "Modelo").colorStyle.localeCompare(
        itemById(state.models, right.modelId, "Modelo").colorStyle,
        "es",
      ),
    );
}
