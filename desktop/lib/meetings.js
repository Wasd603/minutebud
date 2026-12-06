"use strict";

const fs = require("fs");
const path = require("path");

const { config } = require("./config");

const ALLOWED_AUDIO_SUFFIXES = [".wav", ".mp3", ".m4a", ".flac", ".ogg", ".opus", ".webm", ".mp4"];
const MAX_TAGS = 12;
const MAX_TAG_LEN = 32;

function slugify(name) {
  const slug = name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "");
  return slug || "recording";
}

function safePath(meetingId) {
  const candidate = path.join(config.recordingsDir, meetingId);
  const suffix = path.extname(meetingId).toLowerCase();
  if (path.dirname(candidate) !== config.recordingsDir || !ALLOWED_AUDIO_SUFFIXES.includes(suffix)) {
    return null;
  }
  return candidate;
}

function sidecar(meetingId, ext) {
  const stem = meetingId.slice(0, meetingId.length - path.extname(meetingId).length);
  return path.join(config.recordingsDir, stem + ext);
}

function readJsonOrNull(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function loadMeta(meetingId) {
  const meta = readJsonOrNull(sidecar(meetingId, ".meta.json")) || {};
  return {
    name: meta.name || null,
    language: meta.language || null,
    tags: Array.isArray(meta.tags) ? meta.tags : [],
  };
}

function saveMeta(meetingId, meta) {
  fs.mkdirSync(config.recordingsDir, { recursive: true });
  fs.writeFileSync(sidecar(meetingId, ".meta.json"), JSON.stringify(meta, null, 2), "utf8");
}

function loadTranscript(meetingId) {
  return readJsonOrNull(sidecar(meetingId, ".transcript.json"));
}

function saveTranscript(meetingId, result) {
  fs.writeFileSync(sidecar(meetingId, ".transcript.json"), JSON.stringify(result), "utf8");
  fs.writeFileSync(sidecar(meetingId, ".txt"), result.text || "", "utf8");
}

function loadNotes(meetingId) {
  return readJsonOrNull(sidecar(meetingId, ".notes.json"));
}

function saveNotes(meetingId, notes) {
  fs.writeFileSync(sidecar(meetingId, ".notes.json"), JSON.stringify(notes, null, 2), "utf8");
}

function normalizeTags(tags) {
  const seen = new Set();
  const out = [];
  for (const tag of tags.slice(0, MAX_TAGS)) {
    const t = String(tag).trim().slice(0, MAX_TAG_LEN);
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

function statMeeting(meetingId) {
  const filePath = safePath(meetingId);
  if (!filePath || !fs.existsSync(filePath)) return null;
  const st = fs.statSync(filePath);
  return {
    id: meetingId,
    filename: meetingId,
    size_bytes: st.size,
    created_at: new Date(st.mtimeMs).toISOString(),
  };
}

function listMeetings() {
  const out = [];
  if (!fs.existsSync(config.recordingsDir)) return out;
  for (const name of fs.readdirSync(config.recordingsDir).sort().reverse()) {
    if (!ALLOWED_AUDIO_SUFFIXES.includes(path.extname(name).toLowerCase())) continue;
    const filePath = path.join(config.recordingsDir, name);
    if (!fs.statSync(filePath).isFile()) continue;
    const meta = loadMeta(name);
    const st = fs.statSync(filePath);
    out.push({
      id: name,
      filename: name,
      name: meta.name || name,
      language: meta.language,
      tags: meta.tags,
      size_bytes: st.size,
      created_at: new Date(st.mtimeMs).toISOString(),
    });
  }
  return out;
}

function saveRecording({ file, name, language, tags }) {
  const suffix = path.extname(file.name).toLowerCase();
  if (!ALLOWED_AUDIO_SUFFIXES.includes(suffix)) {
    throw Object.assign(new Error("unsupported file type " + suffix), { status: 400 });
  }
  if (language && !config.languages.includes(language)) {
    throw Object.assign(new Error("unsupported language " + language), { status: 400 });
  }
  fs.mkdirSync(config.recordingsDir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const meetingId = stamp + "-" + slugify(path.basename(file.name, suffix)).slice(0, 64) + suffix;
  fs.writeFileSync(path.join(config.recordingsDir, meetingId), Buffer.from(file.data));
  const meta = {
    name: (name || "").trim() || null,
    language: language || null,
    tags: normalizeTags(String(tags || "").split(",")),
  };
  saveMeta(meetingId, meta);
  const st = fs.statSync(path.join(config.recordingsDir, meetingId));
  return {
    id: meetingId,
    filename: meetingId,
    name: meta.name || meetingId,
    language: meta.language,
    tags: meta.tags,
    size_bytes: st.size,
    created_at: new Date(st.mtimeMs).toISOString(),
  };
}

function getMeeting(meetingId, extra) {
  const info = statMeeting(meetingId);
  if (!info) return null;
  const meta = loadMeta(meetingId);
  return {
    ...info,
    name: meta.name || info.filename,
    language: meta.language,
    tags: meta.tags,
    ...extra,
  };
}

function updateMeeting(meetingId, { name, language, tags }) {
  if (!statMeeting(meetingId)) return null;
  if (language && !config.languages.includes(language)) {
    throw Object.assign(new Error("unsupported language " + language), { status: 400 });
  }
  const meta = loadMeta(meetingId);
  if (name !== undefined) meta.name = String(name).trim() || null;
  if (language !== undefined) meta.language = language;
  if (tags !== undefined) meta.tags = normalizeTags(tags);
  saveMeta(meetingId, meta);
  return { id: meetingId, ...meta };
}

function deleteMeeting(meetingId) {
  const filePath = safePath(meetingId);
  if (!filePath || !fs.existsSync(filePath)) return null;
  fs.unlinkSync(filePath);
  for (const ext of [".txt", ".meta.json", ".transcript.json", ".notes.json"]) {
    try { fs.unlinkSync(sidecar(meetingId, ext)); } catch {}
  }
  return meetingId;
}

function readAudio(meetingId) {
  const filePath = safePath(meetingId);
  if (!filePath || !fs.existsSync(filePath)) return null;
  return fs.readFileSync(filePath);
}

module.exports = {
  listMeetings,
  saveRecording,
  getMeeting,
  updateMeeting,
  deleteMeeting,
  readAudio,
  loadMeta,
  loadTranscript,
  saveTranscript,
  loadNotes,
  saveNotes,
  safePath,
};
