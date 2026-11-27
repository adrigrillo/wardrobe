import test from "node:test";
import assert from "node:assert/strict";

// Fake mínimo de IndexedDB: una sola base y un solo almacén en memoria.
function fakeIndexedDB() {
  const data = new Map();
  const request = (run) => {
    const req = Object.assign(new EventTarget(), { result: undefined, error: null });
    queueMicrotask(() => {
      req.result = run();
      req.dispatchEvent(new Event("success"));
    });
    return req;
  };
  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore() {},
    transaction() {
      const writes = new Map();
      let aborted = false;
      const transaction = Object.assign(new EventTarget(), {
        error: null,
        abort() {
          aborted = true;
          writes.clear();
          queueMicrotask(() => transaction.dispatchEvent(new Event("abort")));
        },
        objectStore: () => ({
          get: (key) => request(() => structuredClone(writes.has(key) ? writes.get(key) : data.get(key))),
          put: (value, key) => request(() => writes.set(key, structuredClone(value))),
        }),
      });
      // Completa cuando se agotan las peticiones pendientes, salvo que se aborte.
      setTimeout(() => {
        if (aborted) return;
        for (const [key, value] of writes) data.set(key, value);
        transaction.dispatchEvent(new Event("complete"));
      }, 10);
      return transaction;
    },
  };
  return {
    open() {
      const req = Object.assign(new EventTarget(), { result: database, error: null });
      queueMicrotask(() => {
        req.dispatchEvent(new Event("upgradeneeded"));
        req.dispatchEvent(new Event("success"));
      });
      return req;
    },
  };
}

globalThis.indexedDB = fakeIndexedDB();
delete globalThis.BroadcastChannel;
const { loadState, replaceState, transact } = await import("../app/storage.mjs");

test("replaceState y loadState hacen ida y vuelta", async () => {
  await replaceState({ revision: 1, items: ["a"] });
  assert.deepEqual(await loadState(), { revision: 1, items: ["a"] });
});

test("transact persiste el cambio del mutador", async () => {
  await replaceState({ revision: 1 });
  const { result } = await transact((state) => {
    state.revision = 2;
    return "ok";
  });
  assert.equal(result, "ok");
  assert.deepEqual(await loadState(), { revision: 2 });
});

test("transact con un mutador que falla rechaza y no cambia lo guardado", async () => {
  await replaceState({ revision: 1 });
  await assert.rejects(
    transact((state) => {
      state.revision = 99;
      throw new Error("falla");
    }),
    /falla/,
  );
  assert.deepEqual(await loadState(), { revision: 1 });
});
