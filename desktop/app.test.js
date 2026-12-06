"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname);

test("UI files ship with the desktop app", () => {
  for (const name of ["index.html", "app.css", "app.js"]) {
    const file = path.join(ROOT, "static", name);
    assert.ok(fs.existsSync(file), name + " missing");
  }
});

test("UI is desktop-only (IPC, no fetch/localhost)", () => {
  const appJs = fs.readFileSync(path.join(ROOT, "static", "app.js"), "utf8");
  assert.ok(!appJs.includes("fetch("));
  assert.ok(!appJs.includes("localhost"));
  assert.ok(appJs.includes("window.minutebud.request"));
  const mainJs = fs.readFileSync(path.join(ROOT, "main.js"), "utf8");
  assert.ok(!mainJs.includes("uvicorn"));
  assert.ok(!mainJs.includes("127.0.0.1"));
  assert.ok(mainJs.includes("app://static/index.html"));
});

test("build script exists and targets desktop vendor dir", () => {
  const script = fs.readFileSync(path.join(ROOT, "scripts", "build_whisper.sh"), "utf8");
  assert.ok(script.includes('$APP_DIR/vendor/whisper.cpp'));
});

test("no python backend remains", () => {
  const repo = path.join(ROOT, "..");
  assert.ok(!fs.existsSync(path.join(repo, "backend")));
  assert.ok(!fs.existsSync(path.join(repo, "backend", "requirements.txt")));
});

test("display media handler and loopback flags are registered", () => {
  const mainJs = fs.readFileSync(path.join(ROOT, "main.js"), "utf8");
  assert.ok(mainJs.includes("setDisplayMediaRequestHandler"));
  assert.ok(mainJs.includes('audio: "loopback"'));
  assert.ok(mainJs.includes("PulseaudioLoopbackForScreenShare"));
});

test("UI offers desktop, mic and combined sources", () => {
  const html = fs.readFileSync(path.join(ROOT, "static", "index.html"), "utf8");
  assert.ok(html.includes('value="microphone"'));
  assert.ok(html.includes('value="device"'));
  assert.ok(html.includes('value="mic-device"'));
  const appJs = fs.readFileSync(path.join(ROOT, "static", "app.js"), "utf8");
  assert.ok(appJs.includes("createMediaStreamDestination"));
  assert.ok(appJs.includes("openDesktopAudioStream"));
});
