import {
  SEASON,
  STATUS,
  addCatalogItem,
  addUnits,
  availableQuantity,
  changeStatus,
  changeUsage,
  createWardrobe,
  deleteModel,
  filterLocationAllocations,
  finishTrip,
  matchesAllocationFilters,
  matchingModels,
  moveUnits,
  normalizeSearch,
  reclassifyUnits,
  removeFromTrip,
  renameCatalogItem,
  reserveForTrip,
  setCatalogItemActive,
  setIssueResolved,
  startTrip,
  tripCandidates,
  updateModelDetails,
  validateWardrobe,
} from "./domain.mjs";
import { agentPrompt, applyPlan, parsePlan, previewPlan } from "./agent.mjs";
import {
  initializeState,
  loadState,
  onExternalChange,
  replaceState,
  requestPersistentStorage,
  storageEstimate,
  transact,
} from "./storage.mjs";

const app = document.querySelector("#app");
const dialog = document.querySelector("#app-dialog");
const dialogForm = document.querySelector("#dialog-form");
const dialogBody = document.querySelector("#dialog-body");
const dialogError = document.querySelector("#dialog-error");
const importInput = document.querySelector("#import-file");
const installButton = document.querySelector("#install-button");
const storageStatus = document.querySelector("#storage-status");
const toastElement = document.querySelector("#toast");
const wideLayout = window.matchMedia("(min-width: 761px)");
document.documentElement.dataset.appState = "loading";

const STATUS_LABEL = {
  [STATUS.GOOD]: "Buen estado",
  [STATUS.BROKEN]: "Rota",
  [STATUS.RETIRED]: "Retirada",
};
const STATUS_CLASS = {
  [STATUS.GOOD]: "good",
  [STATUS.BROKEN]: "broken",
  [STATUS.RETIRED]: "retired",
};
const SEASON_LABEL = {
  [SEASON.SUMMER]: "Verano",
  [SEASON.WINTER]: "Invierno",
  [SEASON.ALL_YEAR]: "Todo el año",
  [SEASON.UNSPECIFIED]: "Sin especificar",
};
const CATALOG_LABEL = {
  types: "Tipos de prenda",
  brands: "Marcas",
  locations: "Ubicaciones",
  usages: "Usos",
};

let wardrobe;
let dialogAction = null;
let dialogAfterSubmit = null;
let deferredInstall = null;
let toastTimer;
let deferRenderUntilDialogCloses = false;
let dialogReturnFocus = null;
const filters = { search: "", type: "", brand: "", location: "", usage: "", status: "", season: "" };
const locationFilters = { usageId: "", status: "", season: "" };
let filteredLocationId = "";
let tripSearch = "";
let storagePersistent = false;
const LAST_EXPORT_KEY = "wardrobe-last-export-revision";

function escapeHtml(value) {
  return String(value ?? "").replace(
    /[&<>"]/g,
    (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character],
  );
}

function byName(left, right) {
  return left.name.localeCompare(right.name, "es", { sensitivity: "base" });
}

function findById(items, id) {
  return items.find((item) => item.id === id);
}

function catalogName(catalog, id) {
  return findById(wardrobe[catalog], id)?.name ?? "Desconocido";
}

function modelById(id) {
  return findById(wardrobe.models, id);
}

function modelNames(model) {
  return {
    type: catalogName("types", model.typeId),
    brand: catalogName("brands", model.brandId),
    style: model.colorStyle,
  };
}

function activeTrip() {
  return wardrobe.trips.find((trip) => trip.finishedAt === null) ?? null;
}

function tripEntries(trip = activeTrip()) {
  return trip ? wardrobe.tripEntries.filter((entry) => entry.tripId === trip.id) : [];
}

function total(items, selector = (item) => item.quantity) {
  return items.reduce((sum, item) => sum + selector(item), 0);
}

function formatDate(value, withTime = false) {
  if (!value) return "Sin fecha";
  return new Intl.DateTimeFormat("es-ES", {
    dateStyle: "medium",
    ...(withTime ? { timeStyle: "short" } : {}),
  }).format(new Date(value));
}

function typeIcon(typeName) {
  const name = normalizeSearch(typeName);
  if (name.includes("zapat") || name.includes("calcet")) return "👟";
  if (name.includes("pantal") || name.includes("legging") || name.includes("culot")) return "👖";
  if (name.includes("chaqueta") || name.includes("sudadera") || name.includes("jersey")) return "🧥";
  if (name.includes("gorro") || name.includes("guante") || name.includes("braga")) return "🧣";
  return "👕";
}

function locationIcon(location) {
  return location.icon || "📍";
}

function locationIconField(value = "", fallback = "📍") {
  return `<label>Icono<input name="icon" value="${escapeHtml(value)}" maxlength="16" placeholder="${escapeHtml(fallback)}" /><small>Emoji o símbolo breve; vacío usa el automático.</small></label>`;
}

function options(items, selected = "", includeInactive = false) {
  return [...items]
    .filter((item) => includeInactive || item.active || item.id === selected)
    .sort(byName)
    .map(
      (item) =>
        `<option value="${escapeHtml(item.id)}" ${item.id === selected ? "selected" : ""}>${escapeHtml(item.name)}${item.active ? "" : " (inactivo)"}</option>`,
    )
    .join("");
}

function enumOptions(labels, selected = "", anyLabel = "") {
  const first = anyLabel ? `<option value="">${escapeHtml(anyLabel)}</option>` : "";
  return (
    first +
    Object.entries(labels)
      .map(
        ([value, label]) =>
          `<option value="${escapeHtml(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(label)}</option>`,
      )
      .join("")
  );
}

function route() {
  const raw = location.hash.replace(/^#/, "") || "ubicaciones";
  const [section, detail] = raw.split("/");
  try {
    return { section, detail: detail ? decodeURIComponent(detail) : "" };
  } catch {
    return { section, detail: "" };
  }
}

function setCurrentNavigation(section) {
  for (const link of document.querySelectorAll("[data-route]")) {
    if (link.dataset.route === section) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

function pageHeading(title, description, action = "") {
  return `<header class="page-heading">
    <div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></div>
    ${action}
  </header>`;
}

function quantityLabel(quantity) {
  return `${quantity} ${quantity === 1 ? "unidad" : "unidades"}`;
}

function allocationContext(allocation, entry = null) {
  const source = allocation ?? findById(wardrobe.allocations, entry.allocationId);
  const snapshot = entry ?? source;
  const names = modelNames(modelById(snapshot.modelId));
  const reserved = entry ? 0 : reservedFor(source);
  const available = entry ? 0 : availableFor(source);
  const quantities = entry
    ? `${quantityLabel(entry.quantity)} en este viaje`
    : `${quantityLabel(source.quantity)} en este reparto · ${available} ${available === 1 ? "disponible" : "disponibles"}${reserved ? ` · ${reserved} en viaje` : ""}`;
  return `<section class="dialog-context" aria-label="Prenda seleccionada">
    <div class="dialog-context-heading">
      <span class="type-icon" aria-hidden="true">${typeIcon(names.type)}</span>
      <div><strong>${escapeHtml(names.style)}</strong><p>${escapeHtml(names.type)} · ${escapeHtml(names.brand)}</p></div>
    </div>
    <p><strong>Ubicación base:</strong> ${escapeHtml(catalogName("locations", snapshot.locationId))} · <strong>Uso:</strong> ${escapeHtml(catalogName("usages", snapshot.usageId))} · <strong>Estado:</strong> ${escapeHtml(STATUS_LABEL[snapshot.status])}</p>
    <p class="muted small">${quantities}</p>
  </section>`;
}

function setupReady() {
  return wardrobe.locations.some((item) => item.active) && wardrobe.usages.some((item) => item.active);
}

function availableFor(allocation) {
  return availableQuantity(wardrobe, allocation.id);
}

function reservedFor(allocation) {
  const trip = activeTrip();
  if (!trip) return 0;
  return total(
    wardrobe.tripEntries.filter(
      (entry) => entry.tripId === trip.id && entry.allocationId === allocation.id,
    ),
  );
}

function changeableFor(allocation) {
  return allocation.quantity - reservedFor(allocation);
}

function renderLocations() {
  if (!setupReady()) {
    return `${pageHeading(
      "¿Dónde está cada cosa?",
      "Configura el armario o recupera una copia para empezar a localizar tus prendas.",
    )}
    <section class="empty-state panel">
      <h2>Prepara tu armario</h2>
      <p>Importa una copia existente o crea al menos una ubicación y un uso.</p>
      <div class="empty-actions">
        <button class="button primary" type="button" data-action="import">Importar copia</button>
        <button class="button subtle" type="button" data-action="setup">Configurar armario</button>
      </div>
    </section>`;
  }
  const active = activeTrip();
  const onTrip = total(tripEntries(active));
  const available = total(
    wardrobe.allocations.filter((allocation) => allocation.status !== STATUS.RETIRED),
    (allocation) => availableFor(allocation),
  );
  const broken = total(wardrobe.allocations.filter((allocation) => allocation.status === STATUS.BROKEN));
  const retired = total(wardrobe.allocations.filter((allocation) => allocation.status === STATUS.RETIRED));

  const cards = [...wardrobe.locations]
    .filter((item) => item.active)
    .sort(byName)
    .map((locationItem) => {
      const allocations = wardrobe.allocations.filter((item) => item.locationId === locationItem.id);
      const base = total(allocations.filter((item) => item.status !== STATUS.RETIRED));
      const here = total(
        allocations.filter((item) => item.status !== STATUS.RETIRED),
        (allocation) => availableFor(allocation),
      );
      const away = base - here;
      const modelCount = new Set(allocations.map((item) => item.modelId)).size;
      return `<article class="location-card">
        <button type="button" data-action="open-location" data-id="${escapeHtml(locationItem.id)}">
          <div class="card-content">
            <span class="location-icon" aria-hidden="true">${escapeHtml(locationIcon(locationItem))}</span>
            <h2>${escapeHtml(locationItem.name)}</h2>
            <p>${quantityLabel(here)} disponibles · ${modelCount} modelos</p>
            <div class="badge-list">
              ${away ? `<span class="badge trip">${away} en viaje</span>` : ""}
              ${allocations.some((item) => item.status === STATUS.BROKEN) ? `<span class="badge broken">${total(allocations.filter((item) => item.status === STATUS.BROKEN))} rotas</span>` : ""}
              ${allocations.some((item) => item.status === STATUS.RETIRED) ? `<span class="badge retired">${total(allocations.filter((item) => item.status === STATUS.RETIRED))} retiradas</span>` : ""}
            </div>
          </div>
        </button>
      </article>`;
    })
    .join("");

  return `${pageHeading(
    "¿Dónde está cada cosa?",
    "Las prendas de viaje siguen perteneciendo a su ubicación base, pero no cuentan como disponibles allí.",
  )}
    <section class="stats-grid" aria-label="Resumen del armario">
      <article class="stat"><strong>${available}</strong><span>disponibles</span></article>
      <article class="stat"><strong>${onTrip}</strong><span>en viaje</span></article>
      <article class="stat"><strong>${broken}</strong><span>rotas pero usables</span></article>
      <article class="stat"><strong>${retired}</strong><span>retiradas</span></article>
    </section>
    ${active ? `<aside class="notice good"><p><strong>${escapeHtml(active.name)}</strong> está activo${active.destination ? ` en ${escapeHtml(active.destination)}` : ""}. <a class="notice-action" href="#viaje">Gestionar viaje</a></p></aside>` : ""}
    <section class="location-grid" aria-label="Ubicaciones">${cards || `<p class="empty-state">No hay ubicaciones activas.</p>`}</section>`;
}

function allocationHtml(allocation, { tripActive = Boolean(activeTrip()) } = {}) {
  const available = availableFor(allocation);
  const reserved = reservedFor(allocation);
  const changeable = changeableFor(allocation);
  const canMove = wardrobe.locations.some((item) => item.active && item.id !== allocation.locationId);
  const canChangeUsage = wardrobe.usages.some((item) => item.active && item.id !== allocation.usageId);
  const managementActions = available
    ? `${canMove ? `<button class="button subtle small" type="button" data-action="move" data-id="${allocation.id}">Mover</button>` : ""}
      ${canChangeUsage ? `<button class="button subtle small" type="button" data-action="change-usage" data-id="${allocation.id}">Cambiar uso</button>` : ""}
      <button class="button subtle small" type="button" data-action="change-status" data-id="${allocation.id}">Estado</button>
      <button class="button subtle small" type="button" data-action="reclassify" data-id="${allocation.id}">Reclasificar</button>`
    : allocation.status === STATUS.RETIRED && changeable
      ? `<button class="button subtle small" type="button" data-action="change-status" data-id="${allocation.id}">Corregir estado</button>`
      : "";
  return `<div class="allocation">
    <div class="allocation-heading">
      <strong>${quantityLabel(allocation.quantity)}</strong>
      <span class="badge ${STATUS_CLASS[allocation.status]}">${escapeHtml(STATUS_LABEL[allocation.status])}</span>
    </div>
    <p>${escapeHtml(catalogName("locations", allocation.locationId))} · ${escapeHtml(catalogName("usages", allocation.usageId))}</p>
    ${reserved ? `<p><span class="badge trip">${reserved} en viaje</span> ${available} disponibles</p>` : ""}
    ${tripActive && available && allocation.status !== STATUS.RETIRED ? `<div class="allocation-actions"><button class="button primary small" type="button" data-action="reserve" data-id="${allocation.id}">Al viaje</button></div>` : ""}
    ${managementActions ? `<details class="allocation-controls"><summary>Gestionar</summary><div class="allocation-actions">${managementActions}</div></details>` : ""}
  </div>`;
}

function renderModelCard(model, { locationId = "", allocationFilter = null } = {}) {
  const allocations = wardrobe.allocations.filter(
    (allocation) =>
      allocation.modelId === model.id &&
      (!locationId || allocation.locationId === locationId) &&
      (!allocationFilter || allocationFilter(allocation)),
  );
  if (!allocations.length) return "";
  const names = modelNames(model);
  const retired = allocations.every((allocation) => allocation.status === STATUS.RETIRED);
  const modelTotal = total(allocations);
  return `<article class="model-card ${retired ? "retired" : ""}">
    <div class="card-content">
      <header>
        <span class="type-icon" aria-hidden="true">${typeIcon(names.type)}</span>
        <div><h2>${escapeHtml(names.style)}</h2><p>${escapeHtml(names.type)} · ${escapeHtml(names.brand)}</p></div>
      </header>
      <div class="badge-list">
        <span class="badge">${quantityLabel(modelTotal)}</span>
        <span class="badge">${escapeHtml(SEASON_LABEL[model.season])}</span>
      </div>
      ${model.notes ? `<p class="small">${escapeHtml(model.notes)}</p>` : ""}
      <div class="allocation-list">${allocations.map((item) => allocationHtml(item)).join("")}</div>
    </div>
    <footer>
      <button class="button subtle small" type="button" data-action="edit-model" data-id="${model.id}">Detalles</button>
      <details class="model-controls"><summary>Más acciones</summary><div class="allocation-actions"><button class="button danger small" type="button" data-action="delete-model" data-id="${model.id}">Eliminar error</button></div></details>
    </footer>
  </article>`;
}

function renderLocationDetail(locationId) {
  const locationItem = findById(wardrobe.locations, locationId);
  if (!locationItem) return `<p class="empty-state">Esa ubicación no existe. <a href="#ubicaciones">Volver</a></p>`;
  const allAllocations = wardrobe.allocations.filter((item) => item.locationId === locationId);
  const usageIds = new Set(allAllocations.map((item) => item.usageId));
  if (locationFilters.usageId && !usageIds.has(locationFilters.usageId)) {
    locationFilters.usageId = "";
  }
  const available = total(
    allAllocations.filter((item) => item.status !== STATUS.RETIRED),
    (allocation) => availableFor(allocation),
  );
  const filtersOpen = filterOptionsOpen(Object.values(locationFilters).some(Boolean));
  return `${pageHeading(
    locationItem.name,
    `${quantityLabel(available)} disponibles ahora. Las reservas de viaje se muestran dentro de cada reparto.`,
    `<a class="button subtle" href="#ubicaciones">← Todas las ubicaciones</a>`,
  )}
  <section class="panel" aria-label="Filtrar prendas de esta ubicación">
    <div class="section-heading"><h2>Filtrar prendas</h2><button class="button subtle small" type="button" data-action="clear-location-filters">Limpiar filtros</button></div>
    <details class="filter-options"${filtersOpen}>
      <summary>Uso, estado y temporada</summary>
      <div class="form-grid filter-options-body">
        ${filterSelect("Uso", "usageId", `<option value="">Todos</option>${options(wardrobe.usages.filter((item) => usageIds.has(item.id)), locationFilters.usageId, true)}`, "location-filter")}
        ${filterSelect("Estado", "status", enumOptions(STATUS_LABEL, locationFilters.status, "Todos"), "location-filter")}
        ${filterSelect("Temporada", "season", enumOptions(SEASON_LABEL, locationFilters.season, "Todas"), "location-filter")}
      </div>
    </details>
  </section>
  <div id="location-results">${locationResultsHtml(locationId)}</div>`;
}

function locationResultsHtml(locationId) {
  const hasAny = wardrobe.allocations.some((item) => item.locationId === locationId);
  const allocations = filterLocationAllocations(wardrobe, { locationId, ...locationFilters });
  const allocationIds = new Set(allocations.map((item) => item.id));
  const modelIds = new Set(allocations.map((item) => item.modelId));
  const models = wardrobe.models.filter((model) => modelIds.has(model.id));
  return `<p class="muted small" aria-live="polite" aria-atomic="true">${models.length} ${models.length === 1 ? "modelo" : "modelos"} · ${quantityLabel(total(allocations))}</p>
  <section class="model-grid">${
    models.sort((a, b) => a.colorStyle.localeCompare(b.colorStyle, "es")).map((model) => renderModelCard(model, { locationId, allocationFilter: (allocation) => allocationIds.has(allocation.id) })).join("") ||
    `<p class="empty-state">${hasAny ? "No hay prendas que coincidan con los filtros." : "Todavía no hay prendas en esta ubicación."}</p>`
  }</section>`;
}

function filterSelect(label, name, content, scope = "filter") {
  return `<label>${escapeHtml(label)}<select data-${scope}="${name}">${content}</select></label>`;
}

function filterOptionsOpen(hasActiveFilters) {
  return hasActiveFilters || wideLayout.matches ? " open" : "";
}

function modelResultsHtml() {
  const models = matchingModels(wardrobe, filters);
  return `<p class="muted small" aria-live="polite" aria-atomic="true">${models.length} ${models.length === 1 ? "modelo" : "modelos"}</p>
    <section class="model-grid">${
      models.map((model) => renderModelCard(model, { allocationFilter: (allocation) => matchesAllocationFilters(allocation, filters) })).join("") ||
      `<p class="empty-state">No hay prendas que coincidan con los filtros.</p>`
    }</section>`;
}

function renderGarments() {
  const filtersOpen = filterOptionsOpen([filters.type, filters.brand, filters.location, filters.usage, filters.status, filters.season].some(Boolean));
  return `${pageHeading(
    "Tus prendas",
    "El color o estilo es el dato principal; junto al tipo y la marca forma una identidad única.",
  )}
  <section class="panel" aria-label="Buscar y filtrar prendas">
    <div class="toolbar">
      <label class="search"><span class="skip-link">Buscar</span><input id="garment-search" type="search" value="${escapeHtml(filters.search)}" placeholder="Buscar por color, estilo, tipo o marca…" autocomplete="off" /></label>
      <button class="button subtle" type="button" data-action="clear-filters">Limpiar filtros</button>
    </div>
    <details class="filter-options"${filtersOpen}>
      <summary>Más filtros</summary>
      <div class="form-grid filter-options-body">
        ${filterSelect("Tipo", "type", `<option value="">Todos</option>${options(wardrobe.types, filters.type, true)}`)}
        ${filterSelect("Marca", "brand", `<option value="">Todas</option>${options(wardrobe.brands, filters.brand, true)}`)}
        ${filterSelect("Ubicación", "location", `<option value="">Todas</option>${options(wardrobe.locations, filters.location, true)}`)}
        ${filterSelect("Uso", "usage", `<option value="">Todos</option>${options(wardrobe.usages, filters.usage, true)}`)}
        ${filterSelect("Estado", "status", enumOptions(STATUS_LABEL, filters.status, "Todos"))}
        ${filterSelect("Temporada", "season", enumOptions(SEASON_LABEL, filters.season, "Todas"))}
      </div>
    </details>
  </section>
  <div id="model-results">${modelResultsHtml()}</div>`;
}

function tripEntryHtml(entry) {
  const model = modelById(entry.modelId);
  const names = model ? modelNames(model) : { type: "Modelo eliminado", brand: "", style: "Desconocido" };
  return `<article class="allocation">
    <div class="allocation-heading">
      <div><strong>${escapeHtml(names.style)}</strong><p>${escapeHtml(names.type)} · ${escapeHtml(names.brand)}</p></div>
      <strong>${entry.quantity}</strong>
    </div>
    <div class="badge-list">
      <span class="badge ${STATUS_CLASS[entry.status]}">${escapeHtml(STATUS_LABEL[entry.status])}</span>
      <span class="badge">Base: ${escapeHtml(catalogName("locations", entry.locationId))}</span>
      <span class="badge">${escapeHtml(catalogName("usages", entry.usageId))}</span>
      ${entry.equipment ? `<span class="badge trip">${escapeHtml(entry.equipment)}</span>` : ""}
    </div>
    <div class="allocation-actions">
      <button class="button subtle small" type="button" data-action="trip-status" data-id="${entry.id}">Estado</button>
      <button class="button subtle small" type="button" data-action="trip-reclassify" data-id="${entry.id}">Reclasificar</button>
      <button class="button danger small" type="button" data-action="trip-remove" data-id="${entry.id}">Quitar del viaje</button>
    </div>
  </article>`;
}

function travelCandidatesHtml(search = "") {
  if (!normalizeSearch(search)) return `<p class="empty-state">Escribe para buscar prendas disponibles.</p>`;
  const candidates = tripCandidates(wardrobe, search);
  return candidates.length
    ? candidates
        .map((allocation) => {
          const names = modelNames(modelById(allocation.modelId));
          return `<article class="allocation">
            <div class="allocation-heading">
              <div><strong>${escapeHtml(names.style)}</strong><p>${escapeHtml(names.type)} · ${escapeHtml(names.brand)}</p></div>
              <span class="badge good">${availableFor(allocation)} disponibles</span>
            </div>
            <p>${escapeHtml(catalogName("locations", allocation.locationId))} · ${escapeHtml(catalogName("usages", allocation.usageId))}, ${escapeHtml(STATUS_LABEL[allocation.status])}</p>
            <div class="allocation-actions"><button class="button primary small" type="button" data-action="reserve" data-id="${allocation.id}">Añadir al viaje</button></div>
          </article>`;
        })
        .join("")
    : `<p class="empty-state">No hay prendas disponibles que coincidan.</p>`;
}

function renderTrip() {
  const trip = activeTrip();
  const history = [...wardrobe.trips]
    .filter((item) => item.finishedAt !== null)
    .sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  if (!trip) {
    return `${pageHeading(
      "Viajes",
      "Solo puede haber uno activo. Las prendas conservan su ubicación base y vuelven a estar disponibles al finalizarlo.",
      `<button class="button primary" type="button" data-action="start-trip">Iniciar un viaje</button>`,
    )}
    <section class="panel">
      <h2>Historial</h2>
      ${historyHtml(history)}
    </section>`;
  }

  const entries = tripEntries(trip);
  return `${pageHeading(
    trip.name,
    trip.destination ? `Destino: ${trip.destination}` : "Sin destino indicado.",
  )}
  <section class="trip-hero">
    <div class="trip-heading">
      <div><h2>${quantityLabel(total(entries))} en viaje</h2><p class="trip-date">Desde ${escapeHtml(formatDate(trip.startedAt))}</p><p class="muted">${trip.notes ? escapeHtml(trip.notes) : "Los cambios de estado o identidad hechos aquí se conservarán al volver."}</p></div>
      <button class="button subtle" type="button" data-action="finish-trip">Finalizar viaje</button>
    </div>
  </section>
  <section>
    <div class="section-heading"><h2>En el viaje</h2><span class="muted">${entries.length} repartos</span></div>
    <div class="allocation-list">${entries.map(tripEntryHtml).join("") || `<p class="empty-state">Aún no has añadido prendas.</p>`}</div>
  </section>
  <section>
    <div class="section-heading"><h2>Añadir prendas</h2></div>
    <label class="search"><span class="skip-link">Buscar prendas disponibles</span><input id="trip-search" type="search" value="${escapeHtml(tripSearch)}" placeholder="Buscar para el viaje…" autocomplete="off" /></label>
    <div id="trip-candidates" class="allocation-list">${travelCandidatesHtml(tripSearch)}</div>
  </section>
  ${history.length ? `<section class="panel"><h2>Historial anterior</h2>${historyHtml(history)}</section>` : ""}`;
}

function historyHtml(history) {
  if (!history.length) return `<p class="empty-state">Todavía no hay viajes terminados.</p>`;
  return `<ul class="history-list">${history
    .map((trip) => {
      const entries = wardrobe.tripEntries.filter((entry) => entry.tripId === trip.id);
      return `<li><div class="card-row"><div><strong>${escapeHtml(trip.name)}</strong><div class="muted small">${escapeHtml(trip.destination || "Sin destino")} · ${formatDate(trip.startedAt)} - ${formatDate(trip.finishedAt)}</div></div><span class="badge">${quantityLabel(total(entries))}</span></div></li>`;
    })
    .join("")}</ul>`;
}

function catalogPanel(catalog) {
  const entries = [...wardrobe[catalog]].sort(byName);
  return `<section class="panel">
    <div class="section-heading"><h2>${escapeHtml(CATALOG_LABEL[catalog])}</h2><button class="button subtle small" type="button" data-action="catalog-add" data-catalog="${catalog}">+ Añadir</button></div>
    <div class="setting-list">${entries
      .map(
        (item) => `<div class="setting-row">
          <span>${catalog === "locations" ? `<span aria-hidden="true">${escapeHtml(locationIcon(item))}</span> ` : ""}${escapeHtml(item.name)} ${item.active ? "" : `<span class="badge retired">Inactivo</span>`}</span>
          <span class="actions">
            <button class="button subtle small" type="button" data-action="catalog-rename" data-catalog="${catalog}" data-id="${item.id}">${catalog === "locations" ? "Editar" : "Renombrar"}</button>
            ${item.protected ? "" : `<button class="button ${item.active ? "danger" : "subtle"} small" type="button" data-action="catalog-toggle" data-catalog="${catalog}" data-id="${item.id}" data-active="${item.active ? "false" : "true"}">${item.active ? "Desactivar" : "Activar"}</button>`}
          </span>
        </div>`,
      )
      .join("")}</div>
  </section>`;
}

function reviewIssuesHtml() {
  const open = wardrobe.reviewIssues.filter((issue) => !issue.resolved);
  const resolved = wardrobe.reviewIssues.length - open.length;
  if (!wardrobe.reviewIssues.length) return `<aside class="notice good"><p>No hay dudas pendientes de la importación.</p></aside>`;
  return `<section class="panel">
    <div class="section-heading"><h2>Revisión de la importación</h2><span class="badge broken">${open.length} pendientes</span></div>
    <p class="muted small">El importador fue conservador: estos datos no se adivinaron. Corrige la prenda si hace falta y marca la observación como revisada.</p>
    <div class="setting-list">${wardrobe.reviewIssues
      .map(
        (issue) => `<div class="setting-row">
          <div><strong>${escapeHtml(issue.sourceName || "Dato importado")}</strong><div class="muted small">${issue.row ? `Fila ${escapeHtml(issue.row)} · ` : ""}${escapeHtml(issue.message || issue.kind)}${issue.value ? `: “${escapeHtml(issue.value)}”` : ""}</div></div>
          <button class="button ${issue.resolved ? "subtle" : "primary"} small" type="button" data-action="issue-toggle" data-id="${issue.id}">${issue.resolved ? "Reabrir" : "Revisada"}</button>
        </div>`,
      )
      .join("")}</div>
    ${resolved ? `<p class="muted small">${resolved} ya revisadas.</p>` : ""}
  </section>`;
}

function renderSettings() {
  const needsSetup = !setupReady();
  return `${pageHeading(
    "Ajustes",
    "El inventario vive únicamente en este navegador. Exporta una copia antes de cambiar de dispositivo.",
  )}
  ${needsSetup ? `<aside class="notice"><p><strong>Completa la preparación:</strong> crea al menos una ubicación y un uso, o importa una copia de seguridad.</p></aside>
  <div class="settings-grid">${catalogPanel("locations")}${catalogPanel("usages")}</div>` : ""}
  <section class="panel">
    <div class="section-heading"><h2>Copias de seguridad</h2><span class="badge good">Privadas y locales</span></div>
    <p>GitHub Pages contiene la aplicación, nunca tu inventario. Guarda el JSON exportado en Nextcloud y usa un solo dispositivo como copia autoritativa.</p>
    <div class="allocation-actions">
      <button class="button primary" type="button" data-action="export">Exportar JSON</button>
      <button class="button subtle" type="button" data-action="import">Importar JSON</button>
    </div>
    <p class="muted small">Revisión ${wardrobe.revision} · Actualizado ${escapeHtml(formatDate(wardrobe.updatedAt, true))}</p>
    <p id="backup-warning" class="muted small">${escapeHtml(backupWarning())}</p>
    <p id="storage-estimate" class="muted small">Calculando almacenamiento local…</p>
  </section>
  <section class="panel">
    <div class="section-heading"><h2>Asistente de IA</h2></div>
    <p>Copia el inventario, pégalo en tu asistente y dile qué hacer con tus prendas. Después pega aquí su respuesta para revisarla antes de aplicarla.</p>
    <div class="allocation-actions">
      <button class="button primary" type="button" data-action="agent-copy">Copiar inventario para IA</button>
      <button class="button subtle" type="button" data-action="agent-paste">Pegar acciones</button>
    </div>
    <p class="muted small">El texto copiado contiene todo tu inventario: pégalo solo en un asistente de tu confianza.</p>
  </section>
  ${reviewIssuesHtml()}
  <div class="settings-grid">
    ${needsSetup ? "" : `${catalogPanel("locations")}${catalogPanel("usages")}`}
    ${catalogPanel("types")}
    ${catalogPanel("brands")}
  </div>`;
}

function render() {
  const current = route();
  const supported = new Set(["ubicaciones", "prendas", "viaje", "ajustes"]);
  if (!supported.has(current.section)) {
    location.hash = "#ubicaciones";
    return;
  }
  const currentLocationId = current.section === "ubicaciones" ? current.detail : "";
  if (currentLocationId !== filteredLocationId) {
    for (const key of Object.keys(locationFilters)) locationFilters[key] = "";
    filteredLocationId = currentLocationId;
  }
  setCurrentNavigation(current.section);
  app.setAttribute("aria-busy", "false");
  if (current.section === "ubicaciones") {
    app.innerHTML = current.detail ? renderLocationDetail(current.detail) : renderLocations();
  } else if (current.section === "prendas") {
    app.innerHTML = renderGarments();
  } else if (current.section === "viaje") {
    app.innerHTML = renderTrip();
  } else {
    app.innerHTML = renderSettings();
    updateStorageEstimate();
  }
  updateStorageStatus();
}

function handleRouteChange() {
  render();
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  document.querySelector("#contenido").focus({ preventScroll: true });
}

function showToast(message) {
  clearTimeout(toastTimer);
  toastElement.textContent = message;
  toastElement.hidden = false;
  toastTimer = setTimeout(() => {
    toastElement.hidden = true;
  }, 3800);
}

function showDialog({ title, submitLabel = "Guardar", body, action, afterSubmit = null }) {
  dialogReturnFocus = document.activeElement;
  document.querySelector("#dialog-title").textContent = title;
  document.querySelector("#dialog-submit").textContent = submitLabel;
  dialogBody.innerHTML = body;
  dialogError.hidden = true;
  dialogError.textContent = "";
  dialogAction = action;
  dialogAfterSubmit = afterSubmit;
  dialog.showModal();
  dialogBody.querySelector("input, select, textarea")?.focus();
}

async function mutate(action, successMessage) {
  const result = await transact(action);
  wardrobe = result.state;
  if (dialog.open) deferRenderUntilDialogCloses = true;
  else render();
  if (successMessage) showToast(successMessage);
  return result.result;
}

function quantityField(max, value = 1) {
  return `<label>Cantidad<input name="quantity" type="number" min="1" max="${max}" step="1" value="${Math.min(value, max)}" required /><small>Máximo: ${max}</small></label>`;
}

function openSetup() {
  const needsLocation = !wardrobe.locations.some((item) => item.active);
  const needsUsage = !wardrobe.usages.some((item) => item.active);
  if (!needsLocation && !needsUsage) {
    openAddUnits();
    return;
  }
  showDialog({
    title: "Prepara tu armario",
    submitLabel: "Continuar",
    body: `<p class="muted small">Para añadir prendas necesitas una ubicación base y un uso principal.</p>
      <div class="form-grid">
        ${needsLocation ? `<label>Primera ubicación<input name="location" required maxlength="100" placeholder="Casa" /></label>${locationIconField()}` : ""}
        ${needsUsage ? `<label>Primer uso<input name="usage" required maxlength="100" placeholder="Diario" /></label>` : ""}
      </div>`,
    action: (data) =>
      mutate((state) => {
        if (needsLocation) addCatalogItem(state, { catalog: "locations", name: data.get("location"), icon: data.get("icon") });
        if (needsUsage) addCatalogItem(state, { catalog: "usages", name: data.get("usage") });
      }, "Armario preparado"),
    afterSubmit: openAddUnits,
  });
}

function openAddUnits() {
  if (!setupReady()) {
    openSetup();
    return;
  }
  const defaultBrand = wardrobe.brands.find((item) => item.name === "Sin marca" && item.active) ?? wardrobe.brands.find((item) => item.active);
  showDialog({
    title: "Añadir prendas",
    submitLabel: "Añadir",
    body: `<div class="form-grid">
      <label>Tipo de prenda<select name="typeId" required><option value="" selected disabled>Selecciona un tipo</option>${options(wardrobe.types)}</select><small>Usa el nombre base, por ejemplo “Pantalón”.</small></label>
      <label>Marca<select name="brandId" required>${options(wardrobe.brands, defaultBrand?.id)}</select></label>
      <label class="field-full">Color o estilo<input name="colorStyle" required maxlength="120" placeholder="Azul marino, corto, de montaña…" /><small>Es el dato principal. Tipo + color/estilo + marca no puede repetirse.</small></label>
      <label>Temporada<select name="season">${enumOptions(SEASON_LABEL, SEASON.UNSPECIFIED)}</select></label>
      ${quantityField(999)}
      <label>Ubicación base<select name="locationId" required><option value="" selected disabled>Selecciona una ubicación</option>${options(wardrobe.locations)}</select></label>
      <label>Uso principal<select name="usageId" required><option value="" selected disabled>Selecciona un uso</option>${options(wardrobe.usages)}</select></label>
      <label>Estado<select name="status">${enumOptions(STATUS_LABEL, STATUS.GOOD)}</select></label>
      <label class="field-full">Notas<textarea name="notes" maxlength="500" placeholder="Opcional"></textarea></label>
    </div>`,
    action: async (data) => {
      const result = await mutate(
        (state) =>
          addUnits(state, {
            typeId: data.get("typeId"),
            brandId: data.get("brandId"),
            colorStyle: data.get("colorStyle"),
            season: data.get("season"),
            quantity: Number(data.get("quantity")),
            locationId: data.get("locationId"),
            usageId: data.get("usageId"),
            status: data.get("status"),
            notes: data.get("notes"),
          }),
        "Prendas añadidas",
      );
      if (!result.createdModel) showToast("Ya existía ese modelo: se ha sumado la cantidad");
    },
  });
}

function openMove(allocation) {
  const max = availableFor(allocation);
  showDialog({
    title: "Mover prendas",
    submitLabel: "Mover",
    body: `${allocationContext(allocation)}<div class="form-grid">${quantityField(max, max)}<label>Nueva ubicación<select name="locationId" required><option value="" selected disabled>Selecciona otra ubicación</option>${options(wardrobe.locations.filter((item) => item.id !== allocation.locationId))}</select></label></div>`,
    action: (data) =>
      mutate(
        (state) => moveUnits(state, { allocationId: allocation.id, quantity: Number(data.get("quantity")), locationId: data.get("locationId") }),
        "Ubicación actualizada",
      ),
  });
}

function openUsage(allocation) {
  const max = availableFor(allocation);
  showDialog({
    title: "Cambiar uso",
    body: `${allocationContext(allocation)}<div class="form-grid">${quantityField(max, max)}<label>Nuevo uso<select name="usageId" required><option value="" selected disabled>Selecciona otro uso</option>${options(wardrobe.usages.filter((item) => item.id !== allocation.usageId))}</select></label></div>`,
    action: (data) =>
      mutate(
        (state) => changeUsage(state, { allocationId: allocation.id, quantity: Number(data.get("quantity")), usageId: data.get("usageId") }),
        "Uso actualizado",
      ),
  });
}

function openStatus({ allocation = null, entry = null }) {
  const current = entry?.status ?? allocation.status;
  const max = entry?.quantity ?? changeableFor(allocation);
  const statusOptions = Object.fromEntries(Object.entries(STATUS_LABEL).filter(([value]) => value !== current));
  showDialog({
    title: "Cambiar estado",
    body: `${allocationContext(allocation, entry)}<div class="form-grid">${quantityField(max, max)}<label>Nuevo estado<select name="status" required><option value="" selected disabled>Selecciona otro estado</option>${enumOptions(statusOptions)}</select></label></div>
      <aside class="notice"><p><strong>Rota</strong> sigue siendo usable. <strong>Retirada</strong> queda archivada y deja de estar disponible.</p></aside>`,
    action: (data) =>
      mutate(
        (state) =>
          changeStatus(state, {
            ...(entry ? { tripEntryId: entry.id } : { allocationId: allocation.id }),
            quantity: Number(data.get("quantity")),
            status: data.get("status"),
          }),
        "Estado actualizado",
      ),
  });
}

function openReclassify({ allocation = null, entry = null }) {
  const sourceAllocation = allocation ?? findById(wardrobe.allocations, entry.allocationId);
  const model = modelById(sourceAllocation.modelId);
  const max = entry?.quantity ?? availableFor(sourceAllocation);
  showDialog({
    title: "Reclasificar prendas",
    submitLabel: "Reclasificar",
    body: `${allocationContext(sourceAllocation, entry)}<p class="muted small">Separa las unidades seleccionadas en otro modelo. Si la combinación ya existe, se sumarán allí. Para cambiar temporada o notas del modelo actual, usa “Detalles”.</p>
      <div class="form-grid">
        ${quantityField(max, max)}
        <label>Tipo<select name="typeId" required>${options(wardrobe.types, model.typeId)}</select></label>
        <label>Marca<select name="brandId" required>${options(wardrobe.brands, model.brandId)}</select></label>
        <label class="field-full">Color o estilo<input name="colorStyle" value="${escapeHtml(model.colorStyle)}" maxlength="120" required /></label>
      </div>`,
    action: (data) =>
      mutate(
        (state) =>
          reclassifyUnits(state, {
            ...(entry ? { tripEntryId: entry.id } : { allocationId: sourceAllocation.id }),
            quantity: Number(data.get("quantity")),
            typeId: data.get("typeId"),
            brandId: data.get("brandId"),
            colorStyle: data.get("colorStyle"),
          }),
        "Prendas reclasificadas",
      ),
  });
}

function openReserve(allocation) {
  const max = availableFor(allocation);
  showDialog({
    title: `Añadir a ${activeTrip()?.name ?? "viaje"}`,
    submitLabel: "Añadir",
    body: `${allocationContext(allocation)}<div class="form-grid">${quantityField(max, Math.min(max, 1))}<label>Equipaje<input name="equipment" maxlength="80" placeholder="Mochila, maleta… (opcional)" /></label></div>
      <p class="muted small">La ubicación base no cambia, pero estas unidades dejarán de aparecer como disponibles allí.</p>`,
    action: (data) =>
      mutate(
        (state) => reserveForTrip(state, { allocationId: allocation.id, quantity: Number(data.get("quantity")), equipment: data.get("equipment") }),
        "Prendas añadidas al viaje",
      ),
  });
}

function openRemoveTrip(entry) {
  showDialog({
    title: "Quitar del viaje",
    submitLabel: "Quitar",
    body: `${allocationContext(null, entry)}<p>Dejarán de estar asignadas al viaje y conservarán su ubicación base y su estado.</p>${quantityField(entry.quantity, entry.quantity)}`,
    action: (data) =>
      mutate(
        (state) => removeFromTrip(state, { tripEntryId: entry.id, quantity: Number(data.get("quantity")) }),
        "Prendas quitadas del viaje",
      ),
  });
}

function openStartTrip() {
  showDialog({
    title: "Iniciar viaje",
    submitLabel: "Iniciar",
    body: `<div class="form-grid">
      <label>Nombre del viaje<input name="name" required maxlength="100" placeholder="Escapada de agosto" /></label>
      <label>Destino<input name="destination" maxlength="120" placeholder="Pirineos" /></label>
      <label class="field-full">Notas<textarea name="notes" maxlength="500" placeholder="Opcional"></textarea></label>
    </div>`,
    action: (data) =>
      mutate(
        (state) => startTrip(state, { name: data.get("name"), destination: data.get("destination"), notes: data.get("notes") }),
        "Viaje iniciado",
      ),
  });
}

function openFinishTrip() {
  const trip = activeTrip();
  showDialog({
    title: `Finalizar ${trip.name}`,
    submitLabel: "Finalizar",
    body: `<p>Las ${quantityLabel(total(tripEntries(trip)))} dejarán de estar asignadas al viaje. Las que no estén retiradas volverán a estar disponibles en sus ubicaciones base; todos los cambios se conservarán.</p>`,
    action: async () => {
      await mutate((state) => finishTrip(state), "Viaje finalizado");
      tripSearch = "";
    },
  });
}

function openEditModel(model) {
  showDialog({
    title: `Editar ${model.colorStyle}`,
    body: `<div class="form-grid">
      <label>Temporada<select name="season">${enumOptions(SEASON_LABEL, model.season)}</select></label>
      <label class="field-full">Notas<textarea name="notes" maxlength="500">${escapeHtml(model.notes)}</textarea></label>
    </div>
    <p class="muted small">Para cambiar tipo, marca o color/estilo utiliza “Reclasificar” en el reparto correspondiente.</p>`,
    action: (data) =>
      mutate(
        (state) => updateModelDetails(state, { modelId: model.id, season: data.get("season"), notes: data.get("notes") }),
        "Detalles actualizados",
      ),
  });
}

function openDeleteModel(model) {
  const units = total(wardrobe.allocations.filter((item) => item.modelId === model.id));
  showDialog({
    title: `Eliminar ${model.colorStyle}`,
    submitLabel: "Eliminar",
    body: `<aside class="notice"><p>Esto borrará ${quantityLabel(units)} y sus repartos. Para conservar el historial normal, cambia su estado a “Retirada”.</p></aside>
      <label>Escribe ELIMINAR para confirmar<input name="confirmation" required pattern="ELIMINAR" autocomplete="off" /></label>`,
    action: () => mutate((state) => deleteModel(state, model.id), "Modelo eliminado"),
  });
}

function openCatalogAdd(catalog) {
  const isLocation = catalog === "locations";
  showDialog({
    title: `Añadir a ${CATALOG_LABEL[catalog].toLocaleLowerCase("es")}`,
    submitLabel: "Añadir",
    body: isLocation
      ? `<div class="form-grid"><label>Nombre<input name="name" required maxlength="100" /></label>${locationIconField()}</div>`
      : `<label>Nombre<input name="name" required maxlength="100" /></label>`,
    action: (data) =>
      mutate(
        (state) => addCatalogItem(state, { catalog, name: data.get("name"), ...(isLocation ? { icon: data.get("icon") } : {}) }),
        "Elemento añadido",
      ),
  });
}

function openCatalogRename(catalog, item) {
  const isLocation = catalog === "locations";
  showDialog({
    title: `${isLocation ? "Editar" : "Renombrar"} ${item.name}`,
    body: isLocation
      ? `<div class="form-grid"><label>Nombre<input name="name" value="${escapeHtml(item.name)}" required maxlength="100" ${item.protected ? "readonly" : ""} /></label>${locationIconField(item.icon ?? "", locationIcon(item))}</div>`
      : `<label>Nombre<input name="name" value="${escapeHtml(item.name)}" required maxlength="100" /></label>`,
    action: (data) =>
      mutate(
        (state) => renameCatalogItem(state, { catalog, id: item.id, name: data.get("name"), ...(isLocation ? { icon: data.get("icon") } : {}) }),
        isLocation ? "Ubicación actualizada" : "Nombre actualizado",
      ),
  });
}

async function copyForAgent() {
  const prompt = agentPrompt(wardrobe);
  try {
    await navigator.clipboard.writeText(prompt);
    showToast("Inventario copiado; pégalo en tu asistente");
  } catch {
    // El navegador puede denegar el portapapeles: se ofrece el texto para copiarlo a mano.
    showDialog({
      title: "Copia el inventario",
      submitLabel: "Cerrar",
      body: `<label>Selecciona todo el texto y cópialo<textarea rows="10" readonly>${escapeHtml(prompt)}</textarea></label>`,
      action: () => {},
    });
  }
}

function openPastePlan() {
  let plan;
  let lines;
  showDialog({
    title: "Pegar acciones del asistente",
    submitLabel: "Revisar",
    body: `<label>Respuesta del asistente<textarea name="plan" required rows="8" autocomplete="off" spellcheck="false"></textarea></label>
      <p class="muted small">Todavía no se aplica nada: primero verás un resumen.</p>`,
    action: (data) => {
      plan = parsePlan(data.get("plan"));
      lines = previewPlan(wardrobe, plan).lines;
    },
    afterSubmit: () =>
      showDialog({
        title: "Aplicar acciones",
        submitLabel: "Aplicar",
        body: `<p>Se aplicarán todas o ninguna:</p><ol>${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ol>`,
        action: () =>
          mutate(
            (state) => applyPlan(state, plan),
            lines.length === 1 ? "1 acción aplicada" : `${lines.length} acciones aplicadas`,
          ),
      }),
  });
}

function downloadJson(filename, data) {
  const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function lastExportedRevision() {
  try {
    const value = localStorage.getItem(LAST_EXPORT_KEY);
    return value === null ? null : Number(value);
  } catch {
    return null;
  }
}

function markExported() {
  try {
    localStorage.setItem(LAST_EXPORT_KEY, String(wardrobe.revision));
  } catch {
    // Sin localStorage el aviso de cambios pendientes simplemente no se actualiza.
  }
  updateStorageStatus();
}

function pendingText() {
  const lastExported = lastExportedRevision();
  if (lastExported === null) return wardrobe.revision > 0 ? "Sin copia exportada" : "";
  const pending = wardrobe.revision - lastExported;
  if (pending <= 0) return "";
  return `${pending} ${pending === 1 ? "cambio" : "cambios"} sin copia`;
}

function backupWarning() {
  return [
    storagePersistent ? "" : "El navegador puede borrar estos datos si no usas la app: exporta copias a menudo.",
    pendingText(),
  ]
    .filter(Boolean)
    .join(" ");
}

function updateStorageStatus() {
  if (!wardrobe) return;
  storageStatus.textContent =
    pendingText() || (storagePersistent ? "Guardado local permanente" : "Guardado solo en este dispositivo");
  const warning = document.querySelector("#backup-warning");
  if (warning) warning.textContent = backupWarning();
}

function exportBackup() {
  downloadJson(`wardrobe-backup-${new Date().toISOString().slice(0, 10)}.json`, {
    format: "WardrobeBackupV1",
    exportedAt: new Date().toISOString(),
    state: wardrobe,
  });
  markExported();
  showToast("Copia exportada; guárdala en Nextcloud");
}

async function exportRaw() {
  try {
    downloadJson(`wardrobe-raw-${new Date().toISOString().slice(0, 10)}.json`, await loadState());
  } catch (error) {
    showToast(`No se pudieron exportar los datos: ${error.message}`);
  }
}

function confirmImport(candidate, exportedAt = "") {
  validateWardrobe(candidate);
  const units = total(candidate.allocations);
  const older = Date.parse(candidate.updatedAt) < Date.parse(wardrobe.updatedAt);
  showDialog({
    title: "Importar copia",
    submitLabel: "Importar",
    body: `<p>La copia contiene <strong>${quantityLabel(units)}</strong> en ${candidate.models.length} modelos${exportedAt ? ` y fue exportada el ${escapeHtml(formatDate(exportedAt, true))}` : ""}.</p>
      <p class="small">Actual: revisión ${wardrobe.revision}, actualizado ${escapeHtml(formatDate(wardrobe.updatedAt, true))}. Copia: revisión ${candidate.revision}, actualizada ${escapeHtml(formatDate(candidate.updatedAt, true))}.</p>
      <aside class="notice"><p>${older ? "<strong>La copia es más antigua que el inventario actual.</strong> " : ""}Exporta primero el inventario actual si puedes necesitarlo. Esta operación no fusiona dos dispositivos.</p></aside>
      <label>Escribe IMPORTAR para confirmar<input name="confirmation" required pattern="IMPORTAR" autocomplete="off" /></label>`,
    action: async () => {
      await replaceState(structuredClone(candidate));
      wardrobe = await loadState();
      markExported();
      if (dialog.open) deferRenderUntilDialogCloses = true;
      else render();
      showToast("Copia importada correctamente");
    },
  });
}

async function readImport(file) {
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) throw new Error("La copia supera el límite de 20 MB");
  const parsed = JSON.parse(await file.text());
  const candidate = parsed?.format === "WardrobeBackupV1" ? parsed.state : parsed;
  confirmImport(candidate, parsed?.exportedAt ?? "");
}

async function updateStorageEstimate() {
  const element = document.querySelector("#storage-estimate");
  if (!element) return;
  const estimate = await storageEstimate();
  if (!estimate || !document.contains(element)) return;
  const used = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 }).format((estimate.usage ?? 0) / 1024);
  element.textContent = `El navegador usa aproximadamente ${used} KB para esta aplicación.`;
}

function updateModelResults() {
  const results = document.querySelector("#model-results");
  if (results) results.innerHTML = modelResultsHtml();
}

app.addEventListener("input", (event) => {
  if (event.target.id === "garment-search") {
    filters.search = event.target.value;
    updateModelResults();
  }
  if (event.target.id === "trip-search") {
    const candidates = document.querySelector("#trip-candidates");
    tripSearch = event.target.value;
    if (candidates) candidates.innerHTML = travelCandidatesHtml(tripSearch);
  }
});

app.addEventListener("change", (event) => {
  if (event.target.dataset.locationFilter) {
    locationFilters[event.target.dataset.locationFilter] = event.target.value;
    const results = document.querySelector("#location-results");
    if (results) results.innerHTML = locationResultsHtml(filteredLocationId);
    return;
  }
  if (event.target.dataset.filter) {
    filters[event.target.dataset.filter] = event.target.value;
    updateModelResults();
  }
});

app.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "export-raw") {
    await exportRaw();
    return;
  }
  const allocation = findById(wardrobe.allocations, button.dataset.id);
  const entry = findById(wardrobe.tripEntries, button.dataset.id);
  const model = modelById(button.dataset.id);

  try {
    if (action === "open-location") location.hash = `#ubicaciones/${encodeURIComponent(button.dataset.id)}`;
    else if (action === "setup") openSetup();
    else if (action === "move") openMove(allocation);
    else if (action === "change-usage") openUsage(allocation);
    else if (action === "change-status") openStatus({ allocation });
    else if (action === "reclassify") openReclassify({ allocation });
    else if (action === "reserve") openReserve(allocation);
    else if (action === "trip-status") openStatus({ entry });
    else if (action === "trip-reclassify") openReclassify({ entry });
    else if (action === "trip-remove") openRemoveTrip(entry);
    else if (action === "start-trip") openStartTrip();
    else if (action === "finish-trip") openFinishTrip();
    else if (action === "edit-model") openEditModel(model);
    else if (action === "delete-model") openDeleteModel(model);
    else if (action === "clear-filters") {
      for (const key of Object.keys(filters)) filters[key] = "";
      app.innerHTML = renderGarments();
    } else if (action === "clear-location-filters") {
      for (const key of Object.keys(locationFilters)) locationFilters[key] = "";
      render();
    } else if (action === "catalog-add") openCatalogAdd(button.dataset.catalog);
    else if (action === "catalog-rename") openCatalogRename(button.dataset.catalog, findById(wardrobe[button.dataset.catalog], button.dataset.id));
    else if (action === "catalog-toggle") {
      await mutate(
        (state) => setCatalogItemActive(state, { catalog: button.dataset.catalog, id: button.dataset.id, active: button.dataset.active === "true" }),
        button.dataset.active === "true" ? "Elemento activado" : "Elemento desactivado",
      );
    } else if (action === "issue-toggle") {
      await mutate(
        (state) => setIssueResolved(state, { issueId: button.dataset.id, resolved: !findById(state.reviewIssues, button.dataset.id)?.resolved }),
        "Revisión actualizada",
      );
    } else if (action === "export") exportBackup();
    else if (action === "import") importInput.click();
    else if (action === "agent-copy") await copyForAgent();
    else if (action === "agent-paste") openPastePlan();
  } catch (error) {
    showToast(error.message);
  }
});

dialogForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!dialogForm.reportValidity()) return;
  const submit = document.querySelector("#dialog-submit");
  submit.disabled = true;
  dialogError.hidden = true;
  try {
    await dialogAction?.(new FormData(dialogForm));
    const returnFocus = dialogReturnFocus;
    const afterSubmit = dialogAfterSubmit;
    if (afterSubmit) dialog.addEventListener("close", afterSubmit, { once: true });
    dialog.close("confirm");
    if (deferRenderUntilDialogCloses) {
      deferRenderUntilDialogCloses = false;
      render();
    }
    if (!afterSubmit) {
      setTimeout(() => {
        if (returnFocus?.isConnected) returnFocus.focus();
        else document.querySelector("#contenido").focus();
      }, 0);
    }
  } catch (error) {
    dialogError.textContent = error.message || "No se pudo guardar el cambio";
    dialogError.hidden = false;
  } finally {
    submit.disabled = false;
  }
});

dialog.addEventListener("click", (event) => {
  if (event.target.closest('button[value="cancel"]')) dialog.close("cancel");
});

dialog.addEventListener("close", () => {
  dialogAction = null;
  dialogAfterSubmit = null;
  dialogReturnFocus = null;
});

document.querySelector("#quick-add-button").addEventListener("click", openAddUnits);
window.addEventListener("hashchange", handleRouteChange);
wideLayout.addEventListener("change", () => wardrobe && render());
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstall = event;
  installButton.hidden = false;
});
installButton.addEventListener("click", async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  await deferredInstall.userChoice;
  deferredInstall = null;
  installButton.hidden = true;
});
importInput.addEventListener("change", async () => {
  try {
    await readImport(importInput.files?.[0]);
  } catch (error) {
    showToast(`No se pudo importar: ${error.message}`);
  } finally {
    importInput.value = "";
  }
});

async function boot() {
  try {
    wardrobe = await initializeState(createWardrobe);
    document.documentElement.dataset.appState = "rendering";
    validateWardrobe(wardrobe);
    render();
  } catch (error) {
    document.documentElement.dataset.appState = "error";
    app.setAttribute("aria-busy", "false");
    app.innerHTML = `<section class="panel"><h1>No se pudo abrir el armario</h1><p>${escapeHtml(error.message)}</p><p>Prueba a recargar la página. No borres los datos del navegador si no tienes una copia exportada.</p><button class="button subtle" type="button" data-action="export-raw">Exportar datos sin validar</button></section>`;
    return;
  }

  document.documentElement.dataset.appState = "ready";
  try {
    storagePersistent = await requestPersistentStorage();
  } catch {
    storagePersistent = false;
  }
  updateStorageStatus();
  onExternalChange(async () => {
    try {
      wardrobe = await loadState();
      validateWardrobe(wardrobe);
      render();
      showToast("Inventario actualizado desde otra pestaña");
    } catch (error) {
      showToast(`No se pudo leer el cambio de otra pestaña: ${error.message}`);
    }
  });
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    try {
      await navigator.serviceWorker.register("./sw.js");
    } catch {
      showToast("La app funciona, pero no se pudo activar el modo offline");
    }
  }
}

boot();
