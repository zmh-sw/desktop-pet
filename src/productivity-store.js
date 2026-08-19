const fs = require("node:fs");
const path = require("node:path");

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isNonNegativeFinite(value) {
  return Number.isFinite(value) && value >= 0;
}

function isProductivityData(value) {
  if (!isRecord(value) || value.version !== 1 || !isNonNegativeFinite(value.cumulativeFocusMs)) return false;
  const focus = value.focus;
  const alarm = value.alarm;
  return (
    isRecord(focus)
    && ["idle", "running", "paused"].includes(focus.status)
    && isNonNegativeFinite(focus.accumulatedMs)
    && isNonNegativeFinite(focus.startedAt)
    && isRecord(alarm)
    && ["idle", "running", "paused"].includes(alarm.status)
    && isNonNegativeFinite(alarm.durationMs)
    && isNonNegativeFinite(alarm.remainingMs)
    && isNonNegativeFinite(alarm.endsAt)
  );
}

function readObject(filePath) {
  const value = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (!isProductivityData(value)) {
    throw new TypeError("Productivity data does not match schema version 1");
  }
  return value;
}

function containsValidObject(filePath) {
  try {
    readObject(filePath);
    return true;
  } catch {
    return false;
  }
}

function syncDirectory(directory) {
  let descriptor;
  try {
    descriptor = fs.openSync(directory, "r");
    fs.fsyncSync(descriptor);
  } catch {
    // Windows may not allow opening a directory handle; the file itself is already synced.
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

class ProductivityStore {
  constructor(filePath) {
    this.filePath = filePath;
  }

  load() {
    try {
      return readObject(this.filePath);
    } catch {
      try {
        return readObject(`${this.filePath}.bak`);
      } catch {
        return {};
      }
    }
  }

  save(value) {
    if (!isProductivityData(value)) {
      throw new TypeError("Refusing to save invalid productivity data");
    }
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
    let descriptor;
    try {
      descriptor = fs.openSync(tempPath, "wx");
      fs.writeFileSync(descriptor, JSON.stringify(value, null, 2), "utf8");
      fs.fsyncSync(descriptor);
      fs.closeSync(descriptor);
      descriptor = undefined;

      if (containsValidObject(this.filePath)) {
        fs.copyFileSync(this.filePath, `${this.filePath}.bak`);
      }
      fs.renameSync(tempPath, this.filePath);
      syncDirectory(path.dirname(this.filePath));
    } catch (error) {
      if (descriptor !== undefined) fs.closeSync(descriptor);
      try {
        fs.rmSync(tempPath, { force: true });
      } catch {
        // Keep the original storage error; temporary cleanup is best-effort.
      }
      throw error;
    }
  }
}

module.exports = { isProductivityData, ProductivityStore };
