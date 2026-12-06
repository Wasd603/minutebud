"use strict";

const path = require("path");

const BACKEND_ROOT = path.join(__dirname, "..", "..", "backend");

function packagedBackendDir() {
  try {
    return path.join(process.resourcesPath || "", "backend");
  } catch {
    return null;
  }
}

function packaged() {
  try {
    const electron = require("electron");
    if (electron.app && typeof electron.app.isPackaged === "boolean") {
      return electron.app.isPackaged;
    }
  } catch {}
  return String(process.resourcesPath || "").includes("app.asar");
}

function dataRoot() {
  if (process.env.MINUTEBUD_DATA_DIR) return process.env.MINUTEBUD_DATA_DIR;
  if (packaged()) {
    const electron = require("electron");
    const userData = (electron.app && electron.app.getPath) ? electron.app.getPath("userData") : null;
    if (userData) return userData;
    const home = process.env.HOME || process.env.XDG_DATA_HOME || ".";
    return path.join(home, ".local", "share", "minutebud");
  }
  return path.join(BACKEND_ROOT, "data");
}

function envBool(name, fallback) {
  const v = process.env[name];
  if (v === undefined) return fallback;
  return !/^(0|false|no|)$/i.test(v);
}

function envInt(name, fallback) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) ? v : fallback;
}

const DATA = dataRoot();

const config = {
  whisperBin: process.env.MINUTEBUD_WHISPER_BIN || (
    packaged() && packagedBackendDir()
      ? path.join(packagedBackendDir(), "vendor", "whisper.cpp", "build", "bin", "whisper-cli")
      : path.join(BACKEND_ROOT, "vendor", "whisper.cpp", "build", "bin", "whisper-cli")
  ),
  modelsDir: process.env.MINUTEBUD_MODELS_DIR || path.join(DATA, "models"),
  recordingsDir: process.env.MINUTEBUD_RECORDINGS_DIR || path.join(DATA, "recordings"),
  openrouterKeyFile: process.env.MINUTEBUD_OPENROUTER_KEY_FILE ||
    path.join(DATA, ".openrouter_key"),
  hfRepoId: process.env.MINUTEBUD_HF_REPO_ID || "ggerganov/whisper.cpp",
  languages: ["en", "hu", "ro"],
  defaultLanguage: "en",
  defaultModel: "base",
  useGpu: envBool("MINUTEBUD_USE_GPU", true),
  threads: envInt("MINUTEBUD_THREADS", 4),
  downloadTimeoutS: envInt("MINUTEBUD_DOWNLOAD_TIMEOUT_S", 900),
  transcribeTimeoutS: envInt("MINUTEBUD_TRANSCRIBE_TIMEOUT_S", 1800),
  notesModel: process.env.MINUTEBUD_NOTES_MODEL || "openai/gpt-4o-mini",
  staticDir: process.env.MINUTEBUD_STATIC_DIR || path.join(BACKEND_ROOT, "app", "static"),
};

module.exports = { config, BACKEND_ROOT };
