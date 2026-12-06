"use strict";

const fs = require("fs");
const path = require("path");

const DESKTOP_ROOT = path.join(__dirname, "..");

function electronApp() {
  try {
    const electron = require("electron");
    if (electron.app && electron.app.getPath) return electron.app;
  } catch {}
  return null;
}

function packaged() {
  if (process.env.MINUTEBUD_FORCE_PACKAGED) return true;
  const app = electronApp();
  if (app && typeof app.isPackaged === "boolean") return app.isPackaged;
  return String(process.resourcesPath || "").includes("app.asar");
}

function settingsFile() {
  if (process.env.MINUTEBUD_SETTINGS_FILE) return process.env.MINUTEBUD_SETTINGS_FILE;
  const app = electronApp();
  if (app) return path.join(app.getPath("userData"), "settings.json");
  return path.join(DESKTOP_ROOT, "data", "settings.json");
}

function loadSettings() {
  try {
    const data = JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
    if (typeof data.data_dir === "string" && data.data_dir.trim()) {
      return { data_dir: data.data_dir.trim() };
    }
  } catch {}
  return { data_dir: null };
}

let appSettings = loadSettings();

function defaultDataRoot() {
  const app = electronApp();
  if (app) return app.getPath("userData");
  const home = process.env.HOME || process.env.XDG_DATA_HOME || ".";
  return path.join(home, ".local", "share", "minutebud");
}

function dataRoot() {
  if (process.env.MINUTEBUD_DATA_DIR) return process.env.MINUTEBUD_DATA_DIR;
  if (appSettings.data_dir) return appSettings.data_dir;
  if (packaged()) return defaultDataRoot();
  return path.join(DESKTOP_ROOT, "data");
}

const config = {
  get whisperBin() {
    if (process.env.MINUTEBUD_WHISPER_BIN) return process.env.MINUTEBUD_WHISPER_BIN;
    const resources = process.resourcesPath || "";
    const vendorBase = packaged() && fs.existsSync(path.join(resources, "vendor"))
      ? resources
      : DESKTOP_ROOT;
    return path.join(vendorBase, "vendor", "whisper.cpp", "build", "bin", "whisper-cli");
  },
  get modelsDir() { return process.env.MINUTEBUD_MODELS_DIR || path.join(dataRoot(), "models"); },
  get recordingsDir() { return process.env.MINUTEBUD_RECORDINGS_DIR || path.join(dataRoot(), "recordings"); },
  get openrouterKeyFile() {
    return process.env.MINUTEBUD_OPENROUTER_KEY_FILE || path.join(dataRoot(), ".openrouter_key");
  },
  hfRepoId: process.env.MINUTEBUD_HF_REPO_ID || "ggerganov/whisper.cpp",
  languages: ["en", "hu", "ro"],
  defaultLanguage: "en",
  defaultModel: "base",
  useGpu: process.env.MINUTEBUD_USE_GPU === undefined
    ? true : !/^(0|false|no|)$/i.test(process.env.MINUTEBUD_USE_GPU),
  threads: Number.isFinite(Number(process.env.MINUTEBUD_THREADS)) ? Number(process.env.MINUTEBUD_THREADS) : 4,
  downloadTimeoutS: 900,
  transcribeTimeoutS: 1800,
  notesModel: process.env.MINUTEBUD_NOTES_MODEL || "openai/gpt-4o-mini",
  get staticDir() {
    if (process.env.MINUTEBUD_STATIC_DIR) return process.env.MINUTEBUD_STATIC_DIR;
    const packagedStatic = path.join(process.resourcesPath || "", "static");
    if (packaged() && fs.existsSync(path.join(packagedStatic, "index.html"))) return packagedStatic;
    return path.join(DESKTOP_ROOT, "static");
  },
};

function moveEntry(from, to) {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch {
    fs.cpSync(from, to, { recursive: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function setDataDir(newDir, probeTimeoutMs) {
  const timeoutMs = probeTimeoutMs || 5000;
  const target = path.resolve(String(newDir).trim());
  await withTimeout(
    fs.promises.mkdir(target, { recursive: true }),
    timeoutMs, "timed out creating the folder"
  );
  const probe = path.join(target, ".minutebud-write-test");
  try {
    await withTimeout(
      fs.promises.writeFile(probe, "ok", "utf8"),
      timeoutMs, "folder is not writable"
    );
  } catch (err) {
    try { await fs.promises.unlink(probe); } catch {}
    throw err;
  }
  await fs.promises.unlink(probe);

  const envPinned = Boolean(process.env.MINUTEBUD_DATA_DIR);
  const oldRoot = dataRoot();
  if (!envPinned && path.resolve(oldRoot) !== target) {
    for (const name of ["models", "recordings"]) {
      moveEntry(path.join(oldRoot, name), path.join(target, name));
    }
    const oldKey = path.join(oldRoot, ".openrouter_key");
    if (fs.existsSync(oldKey) && !process.env.MINUTEBUD_OPENROUTER_KEY_FILE) {
      moveEntry(oldKey, path.join(target, ".openrouter_key"));
    }
  }

  appSettings = { data_dir: target };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(appSettings, null, 2), "utf8");
  return target;
}

function settingsSnapshot() {
  return {
    data_dir: appSettings.data_dir,
    effective: {
      data_root: dataRoot(),
      models_dir: config.modelsDir,
      recordings_dir: config.recordingsDir,
    },
    env_pinned: Boolean(process.env.MINUTEBUD_DATA_DIR),
    defaults_to_user_data: packaged(),
  };
}

module.exports = {
  config,
  DESKTOP_ROOT,
  setDataDir,
  settingsSnapshot,
  settingsFile,
  _moveEntry: moveEntry,
};
