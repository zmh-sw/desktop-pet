const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

let ProductivityStore;
try {
  ({ ProductivityStore } = require("../src/productivity-store"));
} catch {
  ProductivityStore = undefined;
}

function validData(cumulativeFocusMs = 0) {
  return {
    version: 1,
    cumulativeFocusMs,
    focus: { status: "idle", accumulatedMs: 0, startedAt: 0 },
    alarm: { status: "idle", durationMs: 0, remainingMs: 0, endsAt: 0 },
  };
}

test("productivity data persists and reloads from disk", () => {
  assert.equal(typeof ProductivityStore, "function", "ProductivityStore must be implemented");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-pet-productivity-"));
  const file = path.join(directory, "productivity.json");
  const store = new ProductivityStore(file);
  const expected = {
    version: 1,
    cumulativeFocusMs: 42_000,
    focus: { status: "running", accumulatedMs: 2_000, startedAt: 10_000 },
    alarm: { status: "paused", durationMs: 60_000, remainingMs: 30_000, endsAt: 0 },
  };

  store.save(expected);
  assert.deepEqual(store.load(), expected);
});

test("invalid productivity data falls back to an empty object", () => {
  assert.equal(typeof ProductivityStore, "function", "ProductivityStore must be implemented");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-pet-productivity-"));
  const file = path.join(directory, "productivity.json");
  fs.writeFileSync(file, "not-json");

  assert.deepEqual(new ProductivityStore(file).load(), {});
});

test("a corrupted primary file recovers from the last valid backup", () => {
  assert.equal(typeof ProductivityStore, "function", "ProductivityStore must be implemented");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-pet-productivity-"));
  const file = path.join(directory, "productivity.json");
  const store = new ProductivityStore(file);
  const first = validData(60_000);
  const second = validData(120_000);

  store.save(first);
  store.save(second);
  fs.writeFileSync(file, "truncated-json");

  assert.deepEqual(store.load(), first);
  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak`, "utf8")), first);
});

test("saving over a corrupted primary file preserves an existing valid backup", () => {
  assert.equal(typeof ProductivityStore, "function", "ProductivityStore must be implemented");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-pet-productivity-"));
  const file = path.join(directory, "productivity.json");
  const store = new ProductivityStore(file);
  const first = validData(60_000);

  store.save(first);
  store.save(validData(120_000));
  fs.writeFileSync(file, "truncated-json");
  store.save(validData(180_000));

  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak`, "utf8")), first);
  assert.equal(store.load().cumulativeFocusMs, 180_000);
});

test("schema-invalid JSON recovers without replacing a valid backup", () => {
  assert.equal(typeof ProductivityStore, "function", "ProductivityStore must be implemented");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-pet-productivity-"));
  const file = path.join(directory, "productivity.json");
  const store = new ProductivityStore(file);
  const first = validData(60_000);

  store.save(first);
  store.save(validData(120_000));
  fs.writeFileSync(file, JSON.stringify({ version: 1, cumulativeFocusMs: "broken" }));

  assert.deepEqual(store.load(), first);
  store.save(validData(180_000));
  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak`, "utf8")), first);
});
