const test = require("node:test");
const assert = require("node:assert/strict");

let ProductivityState;
try {
  ({ ProductivityState } = require("../src/productivity-state"));
} catch {
  ProductivityState = undefined;
}

test("focus sessions accumulate only active elapsed time", () => {
  assert.equal(typeof ProductivityState, "function", "ProductivityState must be implemented");
  let now = 1_000;
  const state = new ProductivityState({}, () => now);

  state.startFocus();
  now = 61_000;
  state.pauseFocus();
  now = 121_000;
  state.resumeFocus();
  now = 151_000;

  const result = state.finishFocus();
  assert.equal(result.sessionMs, 90_000);
  assert.equal(result.snapshot.cumulativeFocusMs, 90_000);
  assert.equal(result.snapshot.focus.status, "idle");
});

test("running focus survives reconstruction and can be cleared explicitly", () => {
  assert.equal(typeof ProductivityState, "function", "ProductivityState must be implemented");
  let now = 5_000;
  const first = new ProductivityState({}, () => now);
  first.startFocus();
  now = 35_000;

  const restored = new ProductivityState(first.toJSON(), () => now);
  now = 65_000;
  const finished = restored.finishFocus();
  assert.equal(finished.sessionMs, 60_000);
  assert.equal(finished.snapshot.cumulativeFocusMs, 60_000);

  const cleared = restored.clearFocusTotal();
  assert.equal(cleared.cumulativeFocusMs, 0);
});

test("countdown alarm pauses, resumes, and completes once", () => {
  assert.equal(typeof ProductivityState, "function", "ProductivityState must be implemented");
  let now = 10_000;
  const state = new ProductivityState({}, () => now);
  state.startAlarm(120_000);

  now = 40_000;
  let snapshot = state.pauseAlarm();
  assert.equal(snapshot.alarm.status, "paused");
  assert.equal(snapshot.alarm.remainingMs, 90_000);

  now = 100_000;
  snapshot = state.resumeAlarm();
  assert.equal(snapshot.alarm.remainingMs, 90_000);

  now = 189_999;
  assert.equal(state.consumeAlarmCompletion().completed, false);
  now = 190_000;
  const completed = state.consumeAlarmCompletion();
  assert.equal(completed.completed, true);
  assert.equal(completed.snapshot.alarm.status, "idle");
  assert.equal(state.consumeAlarmCompletion().completed, false);
});

test("countdown alarm survives reconstruction and rejects invalid durations", () => {
  assert.equal(typeof ProductivityState, "function", "ProductivityState must be implemented");
  let now = 0;
  const first = new ProductivityState({}, () => now);
  assert.throws(() => first.startAlarm(0), /positive duration/);
  first.startAlarm(30_000);

  now = 35_000;
  const restored = new ProductivityState(first.toJSON(), () => now);
  const completed = restored.consumeAlarmCompletion();
  assert.equal(completed.completed, true);
});

test("countdown alarm can be cancelled without completing", () => {
  assert.equal(typeof ProductivityState, "function", "ProductivityState must be implemented");
  let now = 2_000;
  const state = new ProductivityState({}, () => now);
  state.startAlarm(10_000);
  const cancelled = state.cancelAlarm();
  assert.equal(cancelled.alarm.status, "idle");
  now = 20_000;
  assert.equal(state.consumeAlarmCompletion().completed, false);
});
