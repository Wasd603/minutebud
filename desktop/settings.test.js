"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "minutebud-settings-"));
process.env.MINUTEBUD_SETTINGS_FILE = path.join(tmp, "settings.json");
process.env.MINUTEBUD_DATA_DIR = path.join(tmp, "data0");
process.env.MINUTEBUD_MODELS_DIR = path.join(tmp, "data0", "models");
process.env.MINUTEBUD_RECORDINGS_DIR = path.join(tmp, "data0", "recordings");
process.env.MINUTEBUD_OPENROUTER_KEY_FILE = path.join(tmp, "data0", ".openrouter_key");
delete process.env.MINUTEBUD_WHISPER_BIN;

const api = require("./lib/api");
const { setDataDir, settingsSnapshot, _moveEntry } = require("./lib/config");

test("settings snapshot exposes effective paths and env pinning", () => {
  const snap = settingsSnapshot();
  assert.equal(snap.env_pinned, true);
  assert.equal(snap.effective.models_dir, path.join(tmp, "data0", "models"));
});

test("PUT app-settings persists a custom save location", async () => {
  const custom = path.join(tmp, "custom-data");
  const resp = await api.handle("PUT /api/app-settings", { json: { data_dir: custom } });
  assert.equal(resp.status, 200);
  assert.equal(resp.body.data_dir, custom);
  const stored = JSON.parse(fs.readFileSync(path.join(tmp, "settings.json"), "utf8"));
  assert.equal(stored.data_dir, custom);
  const snap = await api.handle("GET /api/app-settings");
  assert.equal(snap.body.data_dir, custom);
});

test("PUT app-settings rejects missing and unwritable locations", async () => {
  const missing = await api.handle("PUT /api/app-settings", { json: {} });
  assert.equal(missing.status, 400);

  const notADir = path.join(tmp, "a-file");
  fs.writeFileSync(notADir, "x", "utf8");
  const unwritable = await api.handle("PUT /api/app-settings", { json: { data_dir: notADir } });
  assert.ok([400, 500].includes(unwritable.status));
  assert.match(unwritable.body.detail, /EEXIST|ENOTDIR|not writable|timed out/);
});

test("moveEntry moves files between locations", () => {
  const from = path.join(tmp, "move-me", "a.txt");
  fs.mkdirSync(path.dirname(from), { recursive: true });
  fs.writeFileSync(from, "data", "utf8");
  const to = path.join(tmp, "moved", "a.txt");
  _moveEntry(from, to);
  assert.ok(fs.existsSync(to));
  assert.ok(!fs.existsSync(from));
});

test("recordings land in the configured custom location", async () => {
  const custom = path.join(tmp, "custom-data-2");
  await api.handle("PUT /api/app-settings", { json: { data_dir: custom } });
  process.env.MINUTEBUD_RECORDINGS_DIR = path.join(custom, "recordings");
  delete require.cache[require.resolve("./lib/config")];
  const saved = await api.handle("POST /api/meetings", {
    file: { data: Buffer.from("RIFF-x"), name: "custom.webm" },
  });
  assert.equal(saved.status, 201);
  const list = await api.handle("GET /api/meetings");
  assert.equal(list.body.meetings.length, 1);
  const file = path.join(custom, "recordings", list.body.meetings[0].id);
  assert.ok(fs.existsSync(file));
});
