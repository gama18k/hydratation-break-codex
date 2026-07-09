const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const port = Number(process.env.PORT || 4173);
const host = "127.0.0.1";
const root = path.join(__dirname, "public");
const reminders = new Map();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png"
};

const server = http.createServer((request, response) => {
  const url = new URL(request.url, `http://${host}:${port}`);

  if (url.pathname.startsWith("/api/")) {
    handleApiRequest(request, response, url);
    return;
  }

  const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.resolve(root, `.${requestedPath}`);
  const relativePath = path.relative(root, filePath);

  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      response.writeHead(error.code === "ENOENT" ? 404 : 500);
      response.end(error.code === "ENOENT" ? "Not found" : "Server error");
      return;
    }

    response.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream"
    });
    response.end(content);
  });
});

function handleApiRequest(request, response, url) {
  if (request.method === "POST" && url.pathname === "/api/reminder") {
    readJson(request, response, (body) => {
      const id = String(body.id || "hydration-break");
      const title = String(body.title || "Hora de beber água!");
      const message = String(body.message || "Faça uma pausa para se hidratar.");
      const at = Number(body.at);
      const delay = at - Date.now();

      clearReminder(id);
      if (!Number.isFinite(at) || delay <= 0) {
        sendSystemNotification(title, message, (result) => {
          sendJson(response, result.ok ? 200 : 500, { ...result, scheduled: false });
        });
        return;
      }

      const timeout = setTimeout(() => {
        reminders.delete(id);
        sendSystemNotification(title, message);
      }, Math.min(delay, 2147483647));

      reminders.set(id, timeout);
      sendJson(response, 200, { ok: true, scheduled: true, at });
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/reminder/cancel") {
    readJson(request, response, (body) => {
      clearReminder(String(body.id || "hydration-break"));
      sendJson(response, 200, { ok: true });
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/notify-test") {
    readJson(request, response, (body) => {
      sendSystemNotification(
        String(body.title || "Hydration Break"),
        String(body.message || "Notificação do sistema funcionando."),
        (result) => sendJson(response, result.ok ? 200 : 500, result)
      );
    });
    return;
  }

  sendJson(response, 404, { ok: false, error: "Not found" });
}

function readJson(request, response, callback) {
  let raw = "";
  request.on("data", (chunk) => {
    raw += chunk;
    if (raw.length > 10000) request.destroy();
  });
  request.on("end", () => {
    try {
      callback(raw ? JSON.parse(raw) : {});
    } catch (error) {
      sendJson(response, 400, { ok: false, error: "Invalid JSON" });
    }
  });
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

function clearReminder(id) {
  const timeout = reminders.get(id);
  if (timeout) {
    clearTimeout(timeout);
    reminders.delete(id);
  }
}

function sendSystemNotification(title, message, callback = () => {}) {
  if (process.platform === "darwin") {
    execFile("osascript", [
      "-e",
      `display notification ${quoteAppleScript(message)} with title ${quoteAppleScript(title)} sound name "Glass"`
    ]);
    execFile("osascript", [
      "-e",
      `display dialog ${quoteAppleScript(message)} with title ${quoteAppleScript(title)} buttons {"OK"} default button "OK" giving up after 30`
    ], (error, stdout, stderr) => {
      callback({
        ok: !error,
        platform: process.platform,
        notifier: "osascript-dialog",
        error: error ? error.message : null,
        stderr: stderr || null
      });
    });
    return;
  }

  if (process.platform === "linux") {
    sendLinuxModal(title, message, callback);
    return;
  }

  if (process.platform === "win32") {
    execFile("powershell.exe", [
      "-NoProfile",
      "-Command",
      `Add-Type -AssemblyName PresentationFramework;[System.Windows.MessageBox]::Show(${quotePowerShell(message)},${quotePowerShell(title)})`
    ], (error, stdout, stderr) => {
      callback({
        ok: !error,
        platform: process.platform,
        notifier: "powershell",
        error: error ? error.message : null,
        stderr: stderr || null
      });
    });
    return;
  }

  callback({
    ok: false,
    platform: process.platform,
    notifier: null,
    error: "Unsupported platform",
    stderr: null
  });
}

function sendLinuxModal(title, message, callback) {
  execFile("zenity", [
    "--warning",
    "--title",
    title,
    "--text",
    message,
    "--width",
    "360"
  ], (zenityError, stdout, zenityStderr) => {
    if (!zenityError || zenityError.code !== "ENOENT") {
      callback({
        ok: !zenityError,
        platform: process.platform,
        notifier: "zenity",
        error: zenityError ? zenityError.message : null,
        stderr: zenityStderr || null
      });
      return;
    }

    execFile("kdialog", [
      "--title",
      title,
      "--msgbox",
      message
    ], (kdialogError, kdialogStdout, kdialogStderr) => {
      if (!kdialogError || kdialogError.code !== "ENOENT") {
        callback({
          ok: !kdialogError,
          platform: process.platform,
          notifier: "kdialog",
          error: kdialogError ? kdialogError.message : null,
          stderr: kdialogStderr || null
        });
        return;
      }

      execFile("notify-send", [title, message], (notifyError, notifyStdout, notifyStderr) => {
        callback({
          ok: !notifyError,
          platform: process.platform,
          notifier: "notify-send",
          error: notifyError ? notifyError.message : null,
          stderr: notifyStderr || null
        });
      });
    });
  });
}

function quoteAppleScript(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function quotePowerShell(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

server.listen(port, host, () => {
  console.log(`Pausa Hidratacao rodando em http://${host}:${port}`);
});

server.on("error", (error) => {
  console.error(`Erro ao iniciar servidor: ${error.message}`);
  process.exit(1);
});
