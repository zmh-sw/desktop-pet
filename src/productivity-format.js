(function exposeProductivityFormat(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ProductivityFormat = api;
}(typeof window === "object" ? window : null, () => {
  function wholeSeconds(milliseconds) {
    const value = Number(milliseconds);
    if (!Number.isFinite(value) || value <= 0) return 0;
    return Math.floor(value / 1000);
  }

  function clockFromSeconds(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainingSeconds = seconds % 60;
    return [hours, minutes, remainingSeconds]
      .map((part) => String(part).padStart(2, "0"))
      .join(":");
  }

  function formatClock(milliseconds) {
    return clockFromSeconds(wholeSeconds(milliseconds));
  }

  function formatCountdown(milliseconds) {
    const value = Number(milliseconds);
    const seconds = Number.isFinite(value) && value > 0 ? Math.ceil(value / 1000) : 0;
    return clockFromSeconds(seconds);
  }

  function formatTotal(milliseconds) {
    const value = Number(milliseconds);
    if (!Number.isFinite(value) || value <= 0) return "0 分钟";
    const totalMinutes = Math.floor(value / 60000);
    if (totalMinutes === 0) return "少于 1 分钟";
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours === 0) return `${minutes} 分钟`;
    if (minutes === 0) return `${hours} 小时`;
    return `${hours} 小时 ${minutes} 分钟`;
  }

  return { formatClock, formatCountdown, formatTotal };
}));
