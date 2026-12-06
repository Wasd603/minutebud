"use strict";

const { app, BrowserWindow, dialog, ipcMain, protocol, shell } = require("electron");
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

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true } },
]);

function staticDir() {
  if (process.env.MINUTEBUD_STATIC_DIR) return process.env.MINUTEBUD_STATIC_DIR;
  const packaged = path.join(process.resourcesPath || "", "backend", "app", "static");
  if (fs.existsSync(path.join(packaged, "index.html"))) return packaged;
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

app.whenReady().then(() => {
  registerAppProtocol();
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
