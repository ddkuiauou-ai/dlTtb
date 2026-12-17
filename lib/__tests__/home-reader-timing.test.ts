import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  endFailedReaderTiming, noteReaderSource, observeReaderContent, recordReaderJson, startReaderTiming,
} from "../home-reader-timing";

function browser(t: TestContext) {
  const samples: { name: string; start: number; end: number; detail: Record<string, unknown> }[] = [];
  const frames: (() => void)[] = [];
  let intersect: IntersectionObserverCallback;
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const metrics = {
    getEntriesByName: () => [{ responseStart: 12, startTime: 10, transferSize: 2345 }],
    measure: (name: string, options: PerformanceMeasureOptions) => samples.push({
      name: name.replace("mobom:reader:", ""), start: Number(options.start), end: Number(options.end), detail: options.detail,
    }),
  };
  const globals = {
    window: { performance: metrics, innerWidth: 390 },
    document: doc,
    requestAnimationFrame: (fn: () => void) => frames.push(fn),
    IntersectionObserver: class {
      constructor(cb: IntersectionObserverCallback) { intersect = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return {
    samples, doc, metrics,
    show(target: Element, isIntersecting: boolean) {
      intersect([{ target, isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
    },
    paint() { frames.splice(0).forEach(frame => frame()); },
  };
}

test("only a matching tap records visible text and decoded photo, each once", async (t) => {
  const { samples, show, paint } = browser(t);
  const text = { isConnected: true } as HTMLElement;
  const { promise, resolve } = Promise.withResolvers<void>();
  const photo = { isConnected: true, currentSrc: "private-url", decode: () => promise } as HTMLImageElement;
  startReaderTiming("private-id", "/read/?post=private-id&visit=private-visit", 1);
  noteReaderSource("private-id", "prefetch");
  assert.equal(observeReaderContent("other-visit", text, photo), undefined);
  const clean = observeReaderContent("private-visit", text, photo);
  show(text, false);
  show(photo, true);
  paint();
  assert.equal(samples.length, 1);
  resolve();
  await promise;
  paint();
  assert.equal(samples.length, 1);
  paint();
  show(text, true);
  show(photo, true);
  paint();
  paint();
  assert.deepEqual(samples.map(s => s.name), ["tap", "first-image", "text"]);
  assert.equal(samples[1].detail.initiallyVisible, true);
  assert.equal(samples[2].detail.initiallyVisible, false);
  assert.equal(samples[2].detail.source, "prefetch");
  assert.ok(samples.every(s => s.start === 1));
  assert.ok(!JSON.stringify(samples).includes("private-"));
  clean?.();
});

test("unmounted and failed reads do not count as successful views", (t) => {
  const { samples, show, paint } = browser(t);
  const text = { isConnected: true } as HTMLElement;
  startReaderTiming("one", "/read/?visit=one", 1);
  const clean = observeReaderContent("one", text, null);
  show(text, true);
  clean?.();
  paint();
  paint();
  startReaderTiming("two", "/read/?visit=two", 2);
  endFailedReaderTiming("one", "missing");
  endFailedReaderTiming("two", "error");
  assert.equal(observeReaderContent("two", text, null), undefined);
  assert.deepEqual(samples.map(s => s.name), ["tap", "tap", "error"]);
});

test("JSON durations are split, stale transfer sizes are never reused", (t) => {
  const { samples, metrics } = browser(t);
  recordReaderJson("private-url", true, 9, 24, 25);
  recordReaderJson("private-url", false, 31, 35, 36);
  assert.deepEqual(samples.map(s => [s.name, s.end - s.start]), [
    ["json-fetch", 15], ["json-parse", 1], ["json-fetch", 4], ["json-parse", 1],
  ]);
  assert.equal(samples[0].detail.transferBytes, 2345);
  assert.equal(samples[2].detail.transferBytes, null);
  assert.ok(!JSON.stringify(samples).includes("private-"));
  metrics.measure = () => { throw Error("unsupported"); };
  assert.doesNotThrow(() => recordReaderJson("private-url", false, 36, 38, 40));
});

test("leaving the visible tab invalidates the tap", (t) => {
  const { samples, doc } = browser(t);
  startReaderTiming("one", "/read/?visit=one", 1);
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  doc.visibilityState = "visible";
  assert.equal(observeReaderContent("one", null, null), undefined);
  assert.deepEqual(samples.map(s => s.name), ["tap"]);
});
