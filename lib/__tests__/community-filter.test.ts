import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { restoreCommunitySelection, setCommunitySelection } from "../communityFilter";

const selectionKey = "isshoo:communities:selected:v1";
const availableIds = ["gasengi", "theqoo", "82cook"];

function installStorage(context: TestContext, storage: Pick<Storage, "getItem" | "setItem" | "removeItem">) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const browser = Object.assign(new EventTarget(), { localStorage: storage });
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  context.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });
}

test("persists unique active IDs and clears storage when all communities are selected", context => {
  const values = new Map<string, string>([[selectionKey, JSON.stringify(["gasengi", "retired-site"])]]);
  installStorage(context, {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: key => { values.delete(key); },
  });

  restoreCommunitySelection(availableIds);
  setCommunitySelection(["theqoo", "retired-site", "theqoo"]);
  assert.equal(values.get(selectionKey), JSON.stringify(["theqoo"]));

  setCommunitySelection(["82cook", "gasengi"]);
  assert.equal(values.get(selectionKey), JSON.stringify(["gasengi", "82cook"]));

  setCommunitySelection(["82cook", "gasengi", "theqoo"]);
  assert.equal(values.has(selectionKey), false);
});

test("denied storage does not throw during selection restoration or updates", context => {
  let attemptedRead = false;
  let attemptedWrite = false;
  installStorage(context, {
    getItem() {
      attemptedRead = true;
      throw new DOMException("Storage is blocked", "SecurityError");
    },
    setItem() {
      attemptedWrite = true;
      throw new DOMException("Storage is blocked", "SecurityError");
    },
    removeItem() {
      throw new DOMException("Storage is blocked", "SecurityError");
    },
  });

  assert.doesNotThrow(() => restoreCommunitySelection(availableIds));
  assert.doesNotThrow(() => setCommunitySelection(["gasengi"]));
  assert.equal(attemptedRead, true);
  assert.equal(attemptedWrite, true);
});
