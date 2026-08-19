const IDLE_FOCUS = Object.freeze({ status: "idle", accumulatedMs: 0, startedAt: 0 });
const IDLE_ALARM = Object.freeze({
  status: "idle",
  durationMs: 0,
  remainingMs: 0,
  endsAt: 0,
});

function finiteNonNegative(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function normalizeFocus(raw = {}) {
  const status = ["idle", "running", "paused"].includes(raw.status) ? raw.status : "idle";
  if (status === "idle") return { ...IDLE_FOCUS };
  return {
    status,
    accumulatedMs: finiteNonNegative(raw.accumulatedMs),
    startedAt: status === "running" ? finiteNonNegative(raw.startedAt) : 0,
  };
}

function normalizeAlarm(raw = {}) {
  const status = ["idle", "running", "paused"].includes(raw.status) ? raw.status : "idle";
  if (status === "idle") return { ...IDLE_ALARM };
  return {
    status,
    durationMs: finiteNonNegative(raw.durationMs),
    remainingMs: finiteNonNegative(raw.remainingMs),
    endsAt: status === "running" ? finiteNonNegative(raw.endsAt) : 0,
  };
}

class ProductivityState {
  constructor(initialState = {}, now = Date.now) {
    this.now = now;
    this.state = {
      version: 1,
      cumulativeFocusMs: finiteNonNegative(initialState.cumulativeFocusMs),
      focus: normalizeFocus(initialState.focus),
      alarm: normalizeAlarm(initialState.alarm),
    };
  }

  focusElapsedMs(at = this.now()) {
    const focus = this.state.focus;
    if (focus.status !== "running") return focus.accumulatedMs;
    return focus.accumulatedMs + Math.max(0, at - focus.startedAt);
  }

  alarmRemainingMs(at = this.now()) {
    const alarm = this.state.alarm;
    if (alarm.status === "running") return Math.max(0, alarm.endsAt - at);
    if (alarm.status === "paused") return alarm.remainingMs;
    return 0;
  }

  snapshot(at = this.now()) {
    return {
      version: 1,
      cumulativeFocusMs: this.state.cumulativeFocusMs,
      focus: {
        status: this.state.focus.status,
        elapsedMs: this.focusElapsedMs(at),
      },
      alarm: {
        status: this.state.alarm.status,
        durationMs: this.state.alarm.durationMs,
        remainingMs: this.alarmRemainingMs(at),
      },
    };
  }

  toJSON() {
    return JSON.parse(JSON.stringify(this.state));
  }

  startFocus() {
    this.state.focus = { status: "running", accumulatedMs: 0, startedAt: this.now() };
    return this.snapshot();
  }

  pauseFocus() {
    if (this.state.focus.status !== "running") return this.snapshot();
    this.state.focus = {
      status: "paused",
      accumulatedMs: this.focusElapsedMs(),
      startedAt: 0,
    };
    return this.snapshot();
  }

  resumeFocus() {
    if (this.state.focus.status !== "paused") return this.snapshot();
    this.state.focus = {
      ...this.state.focus,
      status: "running",
      startedAt: this.now(),
    };
    return this.snapshot();
  }

  finishFocus() {
    const sessionMs = this.state.focus.status === "idle" ? 0 : this.focusElapsedMs();
    this.state.cumulativeFocusMs += sessionMs;
    this.state.focus = { ...IDLE_FOCUS };
    return { sessionMs, snapshot: this.snapshot() };
  }

  clearFocusTotal() {
    this.state.cumulativeFocusMs = 0;
    return this.snapshot();
  }

  startAlarm(durationMs) {
    const duration = Number(durationMs);
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new RangeError("Alarm requires a positive duration");
    }
    this.state.alarm = {
      status: "running",
      durationMs: duration,
      remainingMs: duration,
      endsAt: this.now() + duration,
    };
    return this.snapshot();
  }

  pauseAlarm() {
    if (this.state.alarm.status !== "running") return this.snapshot();
    const remainingMs = this.alarmRemainingMs();
    this.state.alarm = {
      ...this.state.alarm,
      status: "paused",
      remainingMs,
      endsAt: 0,
    };
    return this.snapshot();
  }

  resumeAlarm() {
    if (this.state.alarm.status !== "paused" || this.state.alarm.remainingMs <= 0) {
      return this.snapshot();
    }
    this.state.alarm = {
      ...this.state.alarm,
      status: "running",
      endsAt: this.now() + this.state.alarm.remainingMs,
    };
    return this.snapshot();
  }

  cancelAlarm() {
    this.state.alarm = { ...IDLE_ALARM };
    return this.snapshot();
  }

  consumeAlarmCompletion() {
    if (this.state.alarm.status !== "running" || this.alarmRemainingMs() > 0) {
      return { completed: false, snapshot: this.snapshot() };
    }
    this.state.alarm = { ...IDLE_ALARM };
    return { completed: true, snapshot: this.snapshot() };
  }
}

module.exports = { ProductivityState };
