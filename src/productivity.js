const { formatClock, formatCountdown, formatTotal } = window.ProductivityFormat;

const elements = {
  focusClock: document.querySelector("#focus-clock"),
  focusStatus: document.querySelector("#focus-status"),
  focusBadge: document.querySelector("#focus-badge"),
  focusStart: document.querySelector("#focus-start"),
  focusPause: document.querySelector("#focus-pause"),
  focusResume: document.querySelector("#focus-resume"),
  focusFinish: document.querySelector("#focus-finish"),
  focusTotal: document.querySelector("#focus-total"),
  focusTotalClock: document.querySelector("#focus-total-clock"),
  focusClear: document.querySelector("#focus-clear"),
  alarmBadge: document.querySelector("#alarm-badge"),
  alarmInputs: document.querySelector("#alarm-inputs"),
  alarmHours: document.querySelector("#alarm-hours"),
  alarmMinutes: document.querySelector("#alarm-minutes"),
  alarmSeconds: document.querySelector("#alarm-seconds"),
  alarmClock: document.querySelector("#alarm-clock"),
  alarmStatus: document.querySelector("#alarm-status"),
  alarmStart: document.querySelector("#alarm-start"),
  alarmPause: document.querySelector("#alarm-pause"),
  alarmResume: document.querySelector("#alarm-resume"),
  alarmCancel: document.querySelector("#alarm-cancel"),
  testNotification: document.querySelector("#test-notification"),
  feedback: document.querySelector("#feedback"),
};

let currentState = null;

function setVisible(element, visible) {
  element.hidden = !visible;
}

function setBadge(element, status) {
  const label = status === "running" ? "进行中" : status === "paused" ? "已暂停" : "未开始";
  element.textContent = label;
  element.classList.toggle("is-running", status === "running");
  element.classList.toggle("is-paused", status === "paused");
}

function renderFocus(state) {
  const focus = state.focus;
  elements.focusClock.textContent = formatClock(focus.elapsedMs);
  elements.focusTotal.textContent = formatTotal(state.cumulativeFocusMs);
  elements.focusTotalClock.textContent = formatClock(state.cumulativeFocusMs);
  elements.focusClear.disabled = state.cumulativeFocusMs <= 0;
  setBadge(elements.focusBadge, focus.status);

  setVisible(elements.focusStart, focus.status === "idle");
  setVisible(elements.focusPause, focus.status === "running");
  setVisible(elements.focusResume, focus.status === "paused");
  setVisible(elements.focusFinish, focus.status !== "idle");

  if (focus.status === "running") {
    elements.focusStatus.textContent = "正在专注。本次计时只在你结束后加入累计。";
  } else if (focus.status === "paused") {
    elements.focusStatus.textContent = "计时已暂停，可以继续或结束并记录。";
  } else {
    elements.focusStatus.textContent = "准备好后开始，本次时间会在结束时加入累计。";
  }
}

function inputNumber(element, maximum) {
  const value = Number.parseInt(element.value, 10);
  if (!Number.isFinite(value)) return 0;
  return Math.min(maximum, Math.max(0, value));
}

function alarmInputDurationMs() {
  const hours = inputNumber(elements.alarmHours, 999);
  const minutes = inputNumber(elements.alarmMinutes, 59);
  const seconds = inputNumber(elements.alarmSeconds, 59);
  return ((hours * 60 * 60) + (minutes * 60) + seconds) * 1000;
}

function normalizeAlarmInputs() {
  elements.alarmHours.value = String(inputNumber(elements.alarmHours, 999));
  elements.alarmMinutes.value = String(inputNumber(elements.alarmMinutes, 59));
  elements.alarmSeconds.value = String(inputNumber(elements.alarmSeconds, 59));
}

function renderAlarm(state) {
  const alarm = state.alarm;
  const isIdle = alarm.status === "idle";
  const displayedMs = isIdle ? alarmInputDurationMs() : alarm.remainingMs;
  elements.alarmClock.textContent = formatCountdown(displayedMs);
  setBadge(elements.alarmBadge, alarm.status);

  for (const input of elements.alarmInputs.querySelectorAll("input")) input.disabled = !isIdle;
  setVisible(elements.alarmStart, isIdle);
  setVisible(elements.alarmPause, alarm.status === "running");
  setVisible(elements.alarmResume, alarm.status === "paused");
  setVisible(elements.alarmCancel, !isIdle);

  if (alarm.status === "running") {
    elements.alarmStatus.textContent = "倒计时进行中，结束后会通过系统通知和桌宠提醒你。";
  } else if (alarm.status === "paused") {
    elements.alarmStatus.textContent = "倒计时已暂停，可以继续或取消。";
  } else {
    elements.alarmStatus.textContent = "设置时长，结束时会发送系统通知并提醒桌宠。";
  }
}

function render(state) {
  if (!state) return;
  currentState = state;
  renderFocus(state);
  renderAlarm(state);
}

function showFeedback(message, isError = false) {
  elements.feedback.textContent = message;
  elements.feedback.style.color = isError ? "var(--danger)" : "var(--ink-muted)";
  window.clearTimeout(showFeedback.timeoutId);
  showFeedback.timeoutId = window.setTimeout(() => {
    elements.feedback.textContent = "";
  }, 3500);
}

async function perform(action, payload) {
  try {
    const state = await window.desktopPet.productivityAction(action, payload);
    render(state);
    return state;
  } catch (error) {
    showFeedback(error?.message || "操作没有成功，请重试。", true);
    return null;
  }
}

elements.focusStart.addEventListener("click", () => perform("start-focus"));
elements.focusPause.addEventListener("click", () => perform("pause-focus"));
elements.focusResume.addEventListener("click", () => perform("resume-focus"));
elements.focusFinish.addEventListener("click", () => perform("finish-focus"));
elements.focusClear.addEventListener("click", async () => {
  if (!currentState || currentState.cumulativeFocusMs <= 0) return;
  if (!window.confirm("确定清空全部累计专注时间吗？此操作无法撤销。")) return;
  await perform("clear-focus-total");
});

for (const input of elements.alarmInputs.querySelectorAll("input")) {
  input.addEventListener("change", () => {
    normalizeAlarmInputs();
    if (currentState?.alarm?.status === "idle") renderAlarm(currentState);
  });
  input.addEventListener("input", () => {
    if (currentState?.alarm?.status === "idle") {
      elements.alarmClock.textContent = formatCountdown(alarmInputDurationMs());
    }
  });
}

elements.alarmStart.addEventListener("click", async () => {
  normalizeAlarmInputs();
  const durationMs = alarmInputDurationMs();
  if (durationMs <= 0) {
    showFeedback("请先设置大于 0 秒的倒计时时长。", true);
    return;
  }
  await perform("start-alarm", { durationMs });
});
elements.alarmPause.addEventListener("click", () => perform("pause-alarm"));
elements.alarmResume.addEventListener("click", () => perform("resume-alarm"));
elements.alarmCancel.addEventListener("click", () => perform("cancel-alarm"));
elements.testNotification.addEventListener("click", async () => {
  const state = await perform("test-notification");
  if (!state) return;
  showFeedback(
    state.systemNotificationSent ? "系统通知已发送。" : "当前系统不支持通知，已显示桌宠提示。",
    false,
  );
});

window.desktopPet.onProductivityStateUpdated(render);
window.desktopPet.getProductivityState()
  .then(render)
  .catch(() => showFeedback("无法读取计时状态，请重新打开窗口。", true));
