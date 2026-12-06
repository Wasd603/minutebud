"use strict";

const { app, BrowserWindow, desktopCapturer, dialog, ipcMain, protocol, session, shell } = require("electron");
const fs = require("fs");
const path = require("path");
const url = require("url");

const { config } = require("./lib/config");
const api = require("./lib/api");

const MIME = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

let mainWindow = null;

// Chromium feature flags: system-audio loopback for screen capture
// (required on Electron 31-39; harmless on 39+)
app.commandLine.appendSwitch(
  "enable-features",
  "PulseaudioLoopbackForScreenShare,MacSckSystemAudioLoopbackOverride,MacLoopbackAudioForScreenShare"
);

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true } },
]);

function staticDir() {
  return config.staticDir;
}

function registerAppProtocol() {
  protocol.handle("app", (request) => {
    const parsed = url.parse(request.url);
    let rel = decodeURIComponent(parsed.pathname || "/index.html");
    if (rel === "/" || rel === "/capture") rel = "/index.html";
    const filePath = path.join(staticDir(), rel.replace(/^\/static\/?|^\/+/, ""));
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      return new Response("not found: " + rel, { status: 404 });
    }
    if (!stat.isFile()) return new Response("not found: " + rel, { status: 404 });
    return new Response(fs.readFileSync(filePath), {
      headers: { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream" },
    });
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    show: false,
    title: "minutebud",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.loadURL("app://static/index.html");
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target.startsWith("http")) shell.openExternal(target);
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

function registerDisplayMediaHandler() {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    let answered = false;
    const reply = (arg) => {
      if (answered) return;
      answered = true;
      try { callback(arg); } catch (err) { /* request already cancelled */ }
    };
    desktopCapturer.getSources({ types: ["screen"] }).then((sources) => {
      if (!sources.length) {
        reply({});
        return;
      }
      reply({ video: sources[0], audio: "loopback" });
    }).catch(() => reply({}));
  });
}

app.whenReady().then(() => {
  registerAppProtocol();
  registerDisplayMediaHandler();
  ipcMain.handle("minutebud:request", (_ev, route, payload) => api.handle(route, payload));
  ipcMain.handle("minutebud:pickFolder", async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Choose minutebud save location",
      properties: ["openDirectory", "createDirectory"],
    });
    return result.canceled ? null : result.filePaths[0];
  });
  createWindow();
});

app.on("window-all-closed", () => app.quit());
