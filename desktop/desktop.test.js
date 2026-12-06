"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "minutebud-desktop-"));
process.env.MINUTEBUD_MODELS_DIR = path.join(tmp, "models");
process.env.MINUTEBUD_RECORDINGS_DIR = path.join(tmp, "recordings");
process.env.MINUTEBUD_OPENROUTER_KEY_FILE = path.join(tmp, ".openrouter_key");

const api = require("./lib/api");
const meetings = require("./lib/meetings");
const { getModel, MODEL_CATALOG } = require("./lib/catalog");

test("catalog matches python catalog shape", () => {
  const base = getModel("base");
  assert.equal(base.filename, "ggml-base.bin");
  assert.deepEqual(base.languages, ["en", "hu", "ro"]);
  assert.ok(MODEL_CATALOG.length >= 13);
  assert.equal(getModel("nope"), null);
});

test("meetings lifecycle: save, list, update, detail, delete", async () => {
  const saved = await api.handle("POST /api/meetings", {
    file: { data: Buffer.from("RIFF-test"), name: "meeting.webm" },
    name: "Weekly sync",
    tags: "team, weekly ,team",
  });
  assert.equal(saved.status, 201);
  assert.equal(saved.body.name, "Weekly sync");
  assert.deepEqual(saved.body.tags, ["team", "weekly"]);

  const list = await api.handle("GET /api/meetings");
  assert.equal(list.status, 200);
  assert.equal(list.body.meetings.length, 1);
  assert.equal(list.body.meetings[0].name, "Weekly sync");

  const patched = await api.handle("PATCH /api/meetings/" + saved.body.id, {
    json: { name: "Renamed", language: "hu", tags: ["x"] },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.name, "Renamed");
  assert.equal(patched.body.language, "hu");

  const detail = await api.handle("GET /api/meetings/" + saved.body.id);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.language, "hu");
  assert.equal(detail.body.notes_configured, false);
  assert.equal(detail.body.transcript, null);

  const audio = await api.handle("GET /api/meetings/" + saved.body.id + "/audio");
  assert.equal(audio.status, 200);
  assert.deepEqual(Buffer.from(audio.body.data), Buffer.from("RIFF-test"));

  const del = await api.handle("DELETE /api/meetings/" + saved.body.id);
  assert.equal(del.status, 200);
  assert.equal((await api.handle("GET /api/meetings")).body.meetings.length, 0);
  const leftovers = fs.readdirSync(path.join(tmp, "recordings"));
  assert.deepEqual(leftovers, []);
});

test("meeting rejects bad types and traversal", async () => {
  const bad = await api.handle("POST /api/meetings", {
    file: { data: Buffer.from("x"), name: "notes.txt" },
  });
  assert.equal(bad.status, 400);

  const traversal = await api.handle("GET /api/meetings/..%2F..%2Fetc%2Fpasswd/audio");
  assert.equal(traversal.status, 404);
});

test("notes config: key stored with 0600, never echoed, removable", async () => {
  assert.equal((await api.handle("GET /api/notes/config")).body.api_key_set, false);

  const put = await api.handle("PUT /api/notes/config/api-key", { json: { api_key: "sk-or-test" } });
  assert.equal(put.status, 200);
  const stat = fs.statSync(path.join(tmp, ".openrouter_key"));
  assert.equal(stat.mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(path.join(tmp, ".openrouter_key"), "utf8").trim(), "sk-or-test");

  const cfg = await api.handle("GET /api/notes/config");
  assert.equal(cfg.body.api_key_set, true);
  assert.ok(!JSON.stringify(cfg).includes("sk-or-test"));

  const del = await api.handle("DELETE /api/notes/config/api-key");
  assert.equal(del.body.api_key_set, false);
});

test("transcribe and notes require transcript / model", async () => {
  const saved = await api.handle("POST /api/meetings", {
    file: { data: Buffer.from("RIFF"), name: "m.webm" },
  });
  const id = saved.body.id;

  await api.handle("PUT /api/notes/config/api-key", { json: { api_key: "sk-or-test" } });
  const noTranscript = await api.handle("POST /api/meetings/" + id + "/notes", { json: {} });
  assert.equal(noTranscript.status, 400);
  assert.match(noTranscript.body.detail, /transcript/);

  const transcribe = await api.handle("POST /api/meetings/" + id + "/transcribe", {
    language: "hu", model: "base",
  });
  assert.equal(transcribe.status, 503);
  assert.match(transcribe.body.detail, /whisper-cli binary not found/);

  const badLang = await api.handle("POST /api/meetings/" + id + "/transcribe", {
    language: "de", model: "base",
  });
  assert.equal(badLang.status, 400);
});

test("languages endpoint", async () => {
  const langs = await api.handle("GET /api/languages");
  assert.deepEqual(langs.body, { languages: ["en", "hu", "ro"], default: "en" });
});
