let timerId = null;
let nextAlertAt = null;

function stopTimer() {
  if (timerId) {
    clearInterval(timerId);
    timerId = null;
  }
  nextAlertAt = null;
}

function checkTimer() {
  if (!nextAlertAt) return;

  const remaining = Math.ceil((nextAlertAt - Date.now()) / 1000);
  if (remaining <= 0) {
    self.postMessage({ type: "expired" });
    stopTimer();
    return;
  }

  self.postMessage({ type: "tick", remaining });
}

self.addEventListener("message", (event) => {
  const message = event.data || {};

  if (message.type === "stop") {
    stopTimer();
    return;
  }

  if (message.type === "start") {
    nextAlertAt = Number(message.nextAlertAt) || null;
    if (!nextAlertAt) return;

    if (!timerId) {
      timerId = setInterval(checkTimer, 500);
    }
    checkTimer();
  }
});
