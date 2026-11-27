import test from "node:test";
import assert from "node:assert/strict";

import {
  SEASON,
  STATUS,
  addCatalogItem,
  addUnits,
  availableQuantity,
  changeStatus,
  changeUsage,
  createWardrobe,
  filterLocationAllocations,
  finishTrip,
  moveUnits,
  removeFromTrip,
  renameCatalogItem,
  reclassifyUnits,
  reserveForTrip,
  matchingModels,
  setIssueResolved,
  tripCandidates,
  updateModelDetails,
  startTrip,
  setCatalogItemActive,
  validateWardrobe,
} from "../app/domain.mjs";

const named = (items, name) => items.find((item) => item.name === name).id;

function ids(state) {
  return {
    typeId: named(state.types, "Zapatillas"),
    brandId: named(state.brands, "Sin marca"),
    locationId: addCatalogItem(state, { catalog: "locations", name: "Alcorcón" }),
    villageId: addCatalogItem(state, { catalog: "locations", name: "Pueblo" }),
    usageId: addCatalogItem(state, { catalog: "usages", name: "Salir" }),
  };
}

test("empieza sin ubicaciones ni usos", () => {
  const state = createWardrobe();
  assert.deepEqual(state.locations, []);
  assert.deepEqual(state.usages, []);
});

test("filtra los repartos de una ubicación por uso, estado y temporada", () => {
  const state = createWardrobe();
  const base = ids(state);
  const gymId = addCatalogItem(state, { catalog: "usages", name: "Gimnasio" });
  addUnits(state, { ...base, colorStyle: "Azules", season: SEASON.SUMMER, quantity: 2 });
  addUnits(state, { ...base, usageId: gymId, colorStyle: "Azules", season: SEASON.SUMMER, status: STATUS.BROKEN, quantity: 1 });
  addUnits(state, { ...base, colorStyle: "Botas", season: SEASON.WINTER, status: STATUS.RETIRED, quantity: 3 });
  addUnits(state, { ...base, locationId: base.villageId, colorStyle: "Fuera", quantity: 4 });

  const query = (filters = {}) =>
    filterLocationAllocations(state, { locationId: base.locationId, ...filters });

  assert.equal(query().reduce((sum, item) => sum + item.quantity, 0), 6);
  assert.deepEqual(query({ usageId: gymId }).map((item) => item.quantity), [1]);
  assert.deepEqual(query({ status: STATUS.RETIRED }).map((item) => item.quantity), [3]);
  assert.deepEqual(query({ season: SEASON.WINTER }).map((item) => item.quantity), [3]);
  assert.deepEqual(
    query({ usageId: gymId, status: STATUS.BROKEN, season: SEASON.SUMMER }).map((item) => item.quantity),
    [1],
  );
  assert.deepEqual(query({ usageId: gymId, season: SEASON.WINTER }), []);
});

test("suma identidades equivalentes y reclasifica sin crear duplicados", () => {
  const state = createWardrobe();
  const base = ids(state);
  const first = addUnits(state, { ...base, colorStyle: "  AZÚL   marino ", quantity: 3 });
  const second = addUnits(state, { ...base, colorStyle: "azul marino", quantity: 2 });

  assert.equal(first.modelId, second.modelId);
  assert.equal(state.models.length, 1);
  assert.equal(state.allocations[0].quantity, 5);

  const target = reclassifyUnits(state, {
    allocationId: first.allocationId,
    quantity: 1,
    typeId: base.typeId,
    brandId: base.brandId,
    colorStyle: "Negras trail",
  });
  reclassifyUnits(state, {
    allocationId: first.allocationId,
    quantity: 1,
    typeId: base.typeId,
    brandId: base.brandId,
    colorStyle: " negras   TRAIL ",
  });

  assert.equal(state.models.length, 2);
  assert.equal(state.allocations.find((item) => item.modelId === first.modelId).quantity, 3);
  assert.equal(state.allocations.find((item) => item.modelId === target.modelId).quantity, 2);
  assert.equal(validateWardrobe(state), state);
});

test("rechaza reclasificar hacia el mismo modelo sin tocar el estado", () => {
  const state = createWardrobe();
  const base = ids(state);
  const { allocationId } = addUnits(state, {
    ...base,
    colorStyle: "Azules",
    season: SEASON.SUMMER,
    notes: "Antes",
    quantity: 2,
  });
  const before = structuredClone(state);

  assert.throws(
    () =>
      reclassifyUnits(state, {
        allocationId,
        quantity: 1,
        typeId: base.typeId,
        brandId: base.brandId,
        colorStyle: "  AZULES ",
        season: SEASON.WINTER,
        notes: "Después",
      }),
    /Elige otro tipo, marca o color\/estilo/,
  );
  assert.deepEqual(state, before);
});

test("mantiene ubicación base mientras dos unidades están de viaje", () => {
  const state = createWardrobe();
  const base = ids(state);
  const { allocationId } = addUnits(state, {
    ...base,
    colorStyle: "Negras",
    quantity: 8,
  });
  moveUnits(state, { allocationId, quantity: 3, locationId: base.villageId });

  const alcorcon = state.allocations.find((item) => item.locationId === base.locationId);
  const village = state.allocations.find((item) => item.locationId === base.villageId);
  startTrip(state, { name: "Escapada", destination: "Pirineos" });
  reserveForTrip(state, { allocationId: alcorcon.id, quantity: 2, equipment: "Mochila" });
  changeStatus(state, { allocationId: village.id, quantity: 1, status: STATUS.BROKEN });

  assert.equal(alcorcon.quantity, 5);
  assert.equal(availableQuantity(state, alcorcon.id), 3);
  assert.throws(
    () => startTrip(state, { name: "Otro" }),
    /Ya hay un viaje activo/,
  );

  finishTrip(state);
  assert.equal(availableQuantity(state, alcorcon.id), 5);
  assert.equal(
    state.allocations.find(
      (item) => item.locationId === base.villageId && item.status === STATUS.GOOD,
    ).quantity,
    2,
  );
  assert.equal(
    state.allocations.find(
      (item) => item.locationId === base.villageId && item.status === STATUS.BROKEN,
    ).quantity,
    1,
  );
});

test("un cambio durante el viaje actualiza reserva y reparto base", () => {
  const state = createWardrobe();
  const base = ids(state);
  const { allocationId } = addUnits(state, {
    ...base,
    colorStyle: "Blancas",
    quantity: 3,
  });
  startTrip(state, { name: "Viaje" });
  const tripEntryId = reserveForTrip(state, { allocationId, quantity: 2 });

  changeStatus(state, { tripEntryId, quantity: 1, status: STATUS.BROKEN });
  const good = state.allocations.find((item) => item.status === STATUS.GOOD);
  const broken = state.allocations.find((item) => item.status === STATUS.BROKEN);
  assert.equal(good.quantity, 2);
  assert.equal(broken.quantity, 1);
  assert.equal(availableQuantity(state, good.id), 1);
  assert.equal(availableQuantity(state, broken.id), 0);

  const goodTripEntry = state.tripEntries.find((item) => item.status === STATUS.GOOD);
  const changed = reclassifyUnits(state, {
    tripEntryId: goodTripEntry.id,
    quantity: 1,
    typeId: base.typeId,
    brandId: base.brandId,
    colorStyle: "Blancas pintadas",
  });
  assert.equal(state.tripEntries.find((item) => item.id === changed.tripEntryId).modelId, changed.modelId);
  assert.equal(validateWardrobe(state), state);
});

test("devuelve parcial o totalmente una reserva sin alterar el reparto base", () => {
  const state = createWardrobe();
  const base = ids(state);
  const { allocationId } = addUnits(state, {
    ...base,
    colorStyle: "Verdes",
    quantity: 3,
  });
  startTrip(state, { name: "Viaje" });
  const tripEntryId = reserveForTrip(state, { allocationId, quantity: 2 });

  removeFromTrip(state, { tripEntryId, quantity: 1 });
  assert.equal(state.allocations[0].quantity, 3);
  assert.equal(state.tripEntries[0].quantity, 1);
  assert.equal(availableQuantity(state, allocationId), 2);

  assert.equal(removeFromTrip(state, { tripEntryId, quantity: 1 }), null);
  assert.equal(state.tripEntries.length, 0);
  assert.equal(state.allocations[0].quantity, 3);
  assert.equal(availableQuantity(state, allocationId), 3);
});

test("gestiona catálogos sin duplicados ni desactivar entradas referenciadas", () => {
  const state = createWardrobe();
  const brandId = addCatalogItem(state, { catalog: "brands", name: "Adidas" });
  assert.throws(
    () => addCatalogItem(state, { catalog: "brands", name: "  ADÍDAS  " }),
    /Ya existe/,
  );
  renameCatalogItem(state, { catalog: "brands", id: brandId, name: "Nike" });
  assert.equal(state.brands.find((brand) => brand.id === brandId).name, "Nike");

  const base = ids(state);
  addUnits(state, { ...base, brandId, colorStyle: "Negras", quantity: 1 });
  assert.throws(
    () => setCatalogItemActive(state, { catalog: "brands", id: brandId, active: false }),
    /referencias/,
  );

  const unusedId = addCatalogItem(state, { catalog: "locations", name: "Trastero" });
  setCatalogItemActive(state, { catalog: "locations", id: unusedId, active: false });
  assert.equal(state.locations.find((location) => location.id === unusedId).active, false);
});

test("guarda un icono opcional por ubicación sin romper ubicaciones antiguas", () => {
  const state = createWardrobe();
  const locationId = addCatalogItem(state, {
    catalog: "locations",
    name: "Casa",
    icon: "  🏠  ",
  });
  const location = () => state.locations.find((item) => item.id === locationId);
  assert.equal(location().icon, "🏠");

  renameCatalogItem(state, {
    catalog: "locations",
    id: locationId,
    name: "Casa principal",
    icon: "🛏️",
  });
  assert.equal(location().name, "Casa principal");
  assert.equal(location().icon, "🛏️");

  location().protected = true;
  renameCatalogItem(state, {
    catalog: "locations",
    id: locationId,
    name: location().name,
    icon: "🔒",
  });
  assert.equal(location().icon, "🔒");

  const before = structuredClone(state);
  assert.throws(
    () => renameCatalogItem(state, { catalog: "locations", id: locationId, name: location().name, icon: "x".repeat(17) }),
    /16 caracteres/,
  );
  assert.deepEqual(state, before);

  renameCatalogItem(state, { catalog: "locations", id: locationId, name: location().name, icon: "" });
  assert.equal("icon" in location(), false);
  assert.equal(validateWardrobe(state), state);
});

test("cambia parcialmente el uso y no considera disponibles las retiradas", () => {
  const state = createWardrobe();
  const base = ids(state);
  const gymId = addCatalogItem(state, { catalog: "usages", name: "Gimnasio" });
  const { allocationId } = addUnits(state, {
    ...base,
    colorStyle: "Grises",
    quantity: 4,
  });

  changeUsage(state, { allocationId, quantity: 1, usageId: gymId });
  assert.equal(state.allocations.find((item) => item.usageId === base.usageId).quantity, 3);
  assert.equal(state.allocations.find((item) => item.usageId === gymId).quantity, 1);

  changeStatus(state, { allocationId, quantity: 2, status: STATUS.RETIRED });
  const retired = state.allocations.find((item) => item.status === STATUS.RETIRED);
  assert.equal(availableQuantity(state, retired.id), 0);
  assert.throws(
    () => moveUnits(state, { allocationId: retired.id, quantity: 1, locationId: base.villageId }),
    /suficientes unidades disponibles/,
  );
  changeStatus(state, { allocationId: retired.id, quantity: 1, status: STATUS.GOOD });
  assert.equal(state.allocations.find((item) => item.status === STATUS.RETIRED).quantity, 1);
});

test("permite desactivar una ubicación sin unidades aunque permanezca en el historial", () => {
  const state = createWardrobe();
  const base = ids(state);
  const temporaryId = addCatalogItem(state, { catalog: "locations", name: "Temporal" });
  const { allocationId } = addUnits(state, {
    ...base,
    locationId: temporaryId,
    colorStyle: "Históricas",
    quantity: 1,
  });
  startTrip(state, { name: "Viaje antiguo" });
  reserveForTrip(state, { allocationId, quantity: 1 });
  finishTrip(state);
  moveUnits(state, { allocationId, quantity: 1, locationId: base.locationId });

  setCatalogItemActive(state, { catalog: "locations", id: temporaryId, active: false });
  assert.equal(findByIdForTest(state.locations, temporaryId).active, false);
  assert.equal(state.tripEntries[0].locationId, temporaryId);
  assert.equal(validateWardrobe(state), state);
});

test("la búsqueda ignora acentos y mayúsculas y los filtros de reparto excluyen modelos", () => {
  const state = createWardrobe();
  const base = ids(state);
  addUnits(state, { ...base, colorStyle: "Azul Cielo", quantity: 1, notes: "Algodón" });
  addUnits(state, { ...base, locationId: base.villageId, colorStyle: "Rojas", quantity: 1 });

  assert.deepEqual(
    matchingModels(state, { search: "ALGODON" }).map((model) => model.colorStyle),
    ["Azul Cielo"],
  );
  assert.deepEqual(
    matchingModels(state, { location: base.villageId }).map((model) => model.colorStyle),
    ["Rojas"],
  );
});

test("la búsqueda de viaje devuelve vacío sin texto y excluye reservadas y retiradas", () => {
  const state = createWardrobe();
  const base = ids(state);
  const { allocationId } = addUnits(state, { ...base, colorStyle: "Negras", quantity: 1 });
  addUnits(state, { ...base, colorStyle: "Negras", quantity: 1, status: STATUS.RETIRED });
  assert.deepEqual(tripCandidates(state, "  "), []);
  assert.equal(tripCandidates(state, "NEGRAS zapatillas").length, 1);

  startTrip(state, { name: "Viaje" });
  reserveForTrip(state, { allocationId, quantity: 1 });
  assert.deepEqual(tripCandidates(state, "negras"), []);
});

test("actualiza detalles del modelo y la revisión de incidencias desde el dominio", () => {
  const state = createWardrobe();
  const base = ids(state);
  const { modelId } = addUnits(state, { ...base, colorStyle: "Negras", quantity: 1 });
  updateModelDetails(state, { modelId, season: SEASON.WINTER, notes: "  abrigo  " });
  assert.equal(state.models[0].season, SEASON.WINTER);
  assert.equal(state.models[0].notes, "abrigo");
  assert.throws(() => updateModelDetails(state, { modelId, season: "x", notes: "" }), /Temporada/);

  state.reviewIssues.push({ id: "issue-1", resolved: false });
  setIssueResolved(state, { issueId: "issue-1", resolved: true });
  assert.equal(state.reviewIssues[0].resolved, true);
  assert.throws(() => setIssueResolved(state, { issueId: "nope", resolved: true }), /no existe/);
});

test("rechaza ids con caracteres que rompen el HTML", () => {
  const state = createWardrobe();
  state.types[0].id = 'a"b';
  assert.throws(() => validateWardrobe(state), /id inválido/);
});

function findByIdForTest(items, id) {
  return items.find((item) => item.id === id);
}
