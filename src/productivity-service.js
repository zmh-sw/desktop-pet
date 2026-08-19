const { ProductivityState } = require("./productivity-state");

const MAX_ALARM_MS = ((999 * 60 * 60) + (59 * 60) + 59) * 1000;

class ProductivityService {
  constructor(store, now = Date.now) {
    this.store = store;
    this.now = now;
    this.state = new ProductivityState(store.load(), now);
  }

  snapshot() {
    return this.state.snapshot();
  }

  draft() {
    return new ProductivityState(this.state.toJSON(), this.now);
  }

  commit(draft) {
    this.store.save(draft.toJSON());
    this.state = draft;
  }

  dispatch(action, payload = {}) {
    const draft = this.draft();
    const effects = {};

    switch (action) {
      case "start-focus":
        draft.startFocus();
        break;
      case "pause-focus":
        draft.pauseFocus();
        break;
      case "resume-focus":
        draft.resumeFocus();
        break;
      case "finish-focus": {
        const finished = draft.finishFocus();
        effects.focusFinishedMs = finished.sessionMs;
        break;
      }
      case "clear-focus-total":
        draft.clearFocusTotal();
        break;
      case "start-alarm": {
        const durationMs = Number(payload.durationMs);
        if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > MAX_ALARM_MS) {
          throw new RangeError("倒计时时长必须在 1 秒到 999 小时 59 分 59 秒之间");
        }
        draft.startAlarm(durationMs);
        break;
      }
      case "pause-alarm":
        draft.pauseAlarm();
        break;
      case "resume-alarm":
        draft.resumeAlarm();
        break;
      case "cancel-alarm":
        draft.cancelAlarm();
        break;
      default:
        throw new Error("未知的专注与提醒操作");
    }

    this.commit(draft);
    return { snapshot: draft.snapshot(), effects };
  }

  checkAlarmCompletion() {
    const draft = this.draft();
    const result = draft.consumeAlarmCompletion();
    if (!result.completed) return { completed: false, snapshot: this.snapshot() };
    this.commit(draft);
    return { completed: true, snapshot: draft.snapshot() };
  }
}

module.exports = { MAX_ALARM_MS, ProductivityService };
