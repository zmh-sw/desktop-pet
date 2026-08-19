const test = require("node:test");
const assert = require("node:assert/strict");

let formatClock;
let formatCountdown;
let formatTotal;
try {
  ({ formatClock, formatCountdown, formatTotal } = require("../src/productivity-format"));
} catch {
  formatClock = undefined;
  formatCountdown = undefined;
  formatTotal = undefined;
}

test("clock formatting rounds down and supports more than 24 hours", () => {
  assert.equal(typeof formatClock, "function", "formatClock must be implemented");
  assert.equal(formatClock(0), "00:00:00");
  assert.equal(formatClock(3_661_999), "01:01:01");
  assert.equal(formatClock(100 * 3_600_000), "100:00:00");
});

test("total formatting uses concise Simplified Chinese", () => {
  assert.equal(typeof formatTotal, "function", "formatTotal must be implemented");
  assert.equal(formatTotal(0), "0 分钟");
  assert.equal(formatTotal(59_999), "少于 1 分钟");
  assert.equal(formatTotal(60_000), "1 分钟");
  assert.equal(formatTotal(5_460_000), "1 小时 31 分钟");
  assert.equal(formatTotal(7_200_000), "2 小时");
});

test("countdown formatting does not show zero before time expires", () => {
  assert.equal(typeof formatCountdown, "function", "formatCountdown must be implemented");
  assert.equal(formatCountdown(0), "00:00:00");
  assert.equal(formatCountdown(1), "00:00:01");
  assert.equal(formatCountdown(999), "00:00:01");
  assert.equal(formatCountdown(1_001), "00:00:02");
});
