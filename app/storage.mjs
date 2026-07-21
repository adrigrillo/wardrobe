const DATABASE = "wardrobe";
const VERSION = 1;
const STORE = "state";
const STATE_KEY = "current";
const channel = "BroadcastChannel" in globalThis ? new BroadcastChannel("wardrobe-state") : null;

let databasePromise;

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result), { once: true });
    request.addEventListener("error", () => reject(request.error), { once: true });
  });
}

function transactionFinished(transaction) {
  return new Promise((resolve, reject) => {
    transaction.addEventListener("complete", resolve, { once: true });
    transaction.addEventListener(
      "abort",
      () => reject(transaction.error ?? new Error("La transacción local se canceló")),
      { once: true },
    );
    transaction.addEventListener(
      "error",
      () => reject(transaction.error ?? new Error("Falló la transacción local")),
      { once: true },
    );
  });
}

function openDatabase() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, VERSION);
      request.addEventListener("upgradeneeded", () => {
        if (!request.result.objectStoreNames.contains(STORE)) {
          request.result.createObjectStore(STORE);
        }
      });
      request.addEventListener("success", () => resolve(request.result), { once: true });
      request.addEventListener("error", () => reject(request.error), { once: true });
      request.addEventListener("blocked", () => reject(new Error("Otra pestaña impide actualizar la base local")), {
        once: true,
      });
    });
  }
  return databasePromise;
}

export async function loadState() {
  const database = await openDatabase();
  const transaction = database.transaction(STORE, "readonly");
  const finished = transactionFinished(transaction);
  const state = await requestResult(transaction.objectStore(STORE).get(STATE_KEY));
  await finished;
  return state ?? null;
}

export async function initializeState(factory) {
  const existing = await loadState();
  if (existing) return existing;
  const initial = factory();
  await replaceState(initial, false);
  return initial;
}

export async function replaceState(state, announce = true) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE, "readwrite");
  const finished = transactionFinished(transaction);
  transaction.objectStore(STORE).put(structuredClone(state), STATE_KEY);
  await finished;
  if (announce) channel?.postMessage({ revision: state.revision ?? 0 });
  return state;
}

export async function transact(mutator) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE, "readwrite");
  const finished = transactionFinished(transaction);
  const store = transaction.objectStore(STORE);

  let next;
  try {
    next = await new Promise((resolve, reject) => {
      const request = store.get(STATE_KEY);
      request.addEventListener("error", () => reject(request.error), { once: true });
      request.addEventListener(
        "success",
        () => {
          try {
            const state = request.result;
            if (!state) throw new Error("El armario local todavía no existe");
            const previousRevision = Number(state.revision ?? 0);
            const result = mutator(state);
            if (result instanceof Promise) throw new Error("La operación local debe ser síncrona");
            if (state.revision === previousRevision) {
              state.revision = previousRevision + 1;
              state.updatedAt = new Date().toISOString();
            }
            store.put(state, STATE_KEY);
            resolve({ state, result });
          } catch (error) {
            transaction.abort();
            reject(error);
          }
        },
        { once: true },
      );
    });
  } catch (error) {
    try {
      await finished;
    } catch {
      // El error útil es el de la operación; el aborto esperado ya se ha consumido.
    }
    throw error;
  }

  await finished;
  channel?.postMessage({ revision: next.state.revision });
  return next;
}

export function onExternalChange(callback) {
  if (!channel) return () => {};
  const listener = () => callback();
  channel.addEventListener("message", listener);
  return () => channel.removeEventListener("message", listener);
}

export async function requestPersistentStorage() {
  if (!navigator.storage?.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}

export async function storageEstimate() {
  if (!navigator.storage?.estimate) return null;
  return navigator.storage.estimate();
}
