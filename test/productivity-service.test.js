const test = require("node:test");
const assert = require("node:assert/strict");

let ProductivityService;
try {
  ({ ProductivityService } = require("../src/productivity-service"));
} catch {
  ProductivityService = undefined;
}

function memoryStore(initial = {}) {
  return {
    value: initial,
    fail: false,
    load() {
      return this.value;
    },
    save(value) {
      if (this.fail) throw new Error("disk unavailable");
      this.value = JSON.parse(JSON.stringify(value));
    },
  };
}

test("a failed save does not commit a productivity action in memory", () => {
  assert.equal(typeof ProductivityService, "function", "ProductivityService must be implemented");
  const store = memoryStore();
  const service = new ProductivityService(store, () => 10_000);
  store.fail = true;

  assert.throws(() => service.dispatch("start-focus"), /disk unavailable/);
  assert.equal(service.snapshot().focus.status, "idle");

  store.fail = false;
  const result = service.dispatch("start-focus");
  assert.equal(result.snapshot.focus.status, "running");
});

test("an alarm completion is committed only after it is saved", () => {
  assert.equal(typeof ProductivityService, "function", "ProductivityService must be implemented");
  let now = 0;
  const store = memoryStore();
  const service = new ProductivityService(store, () => now);
  service.dispatch("start-alarm", { durationMs: 1_000 });
  now = 1_000;
  store.fail = true;

  assert.throws(() => service.checkAlarmCompletion(), /disk unavailable/);
  assert.equal(service.snapshot().alarm.status, "running");

  store.fail = false;
  const completed = service.checkAlarmCompletion();
  assert.equal(completed.completed, true);
  assert.equal(completed.snapshot.alarm.status, "idle");
  assert.equal(service.checkAlarmCompletion().completed, false);
});

test("finishing focus reports the exact completed session as an effect", () => {
  assert.equal(typeof ProductivityService, "function", "ProductivityService must be implemented");
  let now = 5_000;
  const service = new ProductivityService(memoryStore(), () => now);
  service.dispatch("start-focus");
  now = 70_000;

  const result = service.dispatch("finish-focus");
  assert.equal(result.effects.focusFinishedMs, 65_000);
  assert.equal(result.snapshot.cumulativeFocusMs, 65_000);
});
