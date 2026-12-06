"use strict";

const { app, BrowserWindow, shell } = require("electron");
const http = require("http");
const net = require("net");
const path = require("path");
const { spawn } = require("child_process");

const APP_URL_PATH = "/capture";
const HEALTH_PATH = "/api/health";
const HEALTH_TIMEOUT_MS = 30000;

let backendProcess = null;
let backendPort = null;
let mainWindow = null;

function pythonCommand() {
  if (process.env.MINUTEBUD_PYTHON) return process.env.MINUTEBUD_PYTHON;
  return process.platform === "win32" ? "python" : "python3";
}

function backendDir() {
  if (process.env.MINUTEBUD_BACKEND_DIR) return process.env.MINUTEBUD_BACKEND_DIR;
  const packaged = path.join(process.resourcesPath || "", "backend");
  if (require("fs").existsSync(path.join(packaged, "app", "main.py"))) return packaged;
  return path.join(__dirname, "..", "backend");
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

function healthCheck(port) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: HEALTH_PATH, timeout: 2000 }, (res) => {
      res.resume();
      res.statusCode === 200 ? resolve() : reject(new Error("HTTP " + res.statusCode));
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
  });
}

async function waitForBackend(port) {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      await healthCheck(port);
      return;
    } catch (err) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error("backend did not become healthy in time");
}

function startBackend(port) {
  backendProcess = spawn(
    pythonCommand(),
    ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(port)],
    { cwd: backendDir(), stdio: ["ignore", "pipe", "pipe"] }
  );
  backendProcess.stdout.on("data", (d) => process.stdout.write("[backend] " + d));
  backendProcess.stderr.on("data", (d) => process.stderr.write("[backend] " + d));
  backendProcess.on("exit", (code) => {
    backendProcess = null;
    if (code && code !== 0 && !app.isQuitting) {
      console.error("backend exited with code " + code);
    }
  });
}

function stopBackend() {
  if (!backendProcess) return;
  app.isQuitting = true;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(backendProcess.pid), "/f", "/t"]);
  } else {
    backendProcess.kill("SIGTERM");
  }
  backendProcess = null;
}

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    show: false,
    title: "minutebud",
  });
  mainWindow.loadURL("http://127.0.0.1:" + port + APP_URL_PATH);
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.on("closed", () => { mainWindow = null; });
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  try {
    backendPort = process.env.MINUTEBUD_PORT ? Number(process.env.MINUTEBUD_PORT) : await freePort();
    startBackend(backendPort);
    await waitForBackend(backendPort);
    createWindow(backendPort);
  } catch (err) {
    console.error("minutebud failed to start: " + err.message);
    stopBackend();
    app.quit();
  }
});

app.on("window-all-closed", () => {
  stopBackend();
  app.quit();
});
app.on("before-quit", stopBackend);
process.on("exit", stopBackend);
