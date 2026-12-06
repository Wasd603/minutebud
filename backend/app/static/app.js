"use strict";

const sourceRadios = document.querySelectorAll('input[name="source"]');
const languageSelect = document.getElementById("language");
const modelSelect = document.getElementById("model");
const gpuCheckbox = document.getElementById("use-gpu");
const startBtn = document.getElementById("start");
const stopBtn = document.getElementById("stop");
const fileLabel = document.getElementById("file-label");
const fileInput = document.getElementById("file");
const saveFileBtn = document.getElementById("save-file");
const timerEl = document.getElementById("timer");
const statusEl = document.getElementById("status");
const errorEl = document.getElementById("error");
const resultEl = document.getElementById("result");
const resultTextEl = document.getElementById("result-text");
const resultSegmentsEl = document.getElementById("result-segments");
const meetingRowsEl = document.getElementById("meeting-rows");
const meetingRowTpl = document.getElementById("meeting-row-tpl");
const modelRowsEl = document.getElementById("model-rows");
const modelRowTpl = document.getElementById("model-row-tpl");

let recorder = null;
let chunks = [];
let activeStream = null;
let lastResult = null;
let timerInterval = null;
let recordStartedAt = null;
let modelPollTimer = null;

function $(sel) { return document.querySelector(sel); }
function selectedSource() {
  return document.querySelector('input[name="source"]:checked').value;
}
function setStatus(text) { statusEl.textContent = text; }
function setError(text) { errorEl.textContent = text || ""; }

function showTab(name) {
  for (const btn of document.querySelectorAll(".tab")) {
    btn.classList.toggle("active", btn.dataset.tab === name);
  }
  $("section#capture").hidden = name !== "capture";
  $("section#meetings").hidden = name !== "meetings";
  $("section#models").hidden = name !== "models";
  if (name === "models") refreshModels(); else stopModelPolling();
  if (name === "meetings") refreshMeetings();
}
function stopModelPolling() {
  if (modelPollTimer) { clearInterval(modelPollTimer); modelPollTimer = null; }
}

async function openStream(source) {
  if (source === "microphone") {
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  if (stream.getAudioTracks().length === 0) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error(
      "No audio track was shared. Select a tab or screen and enable 'Share audio'/'Share tab audio'."
    );
  }
  stream.getVideoTracks().forEach((t) => t.stop());
  return new MediaStream(stream.getAudioTracks());
}

function stopStream() {
  if (activeStream) {
    activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null;
  }
}

function updateSourceUI() {
  const isFile = selectedSource() === "file";
  fileLabel.hidden = !isFile;
  saveFileBtn.hidden = !isFile;
  startBtn.hidden = isFile;
  stopBtn.hidden = isFile;
}

async function refreshForm() {
  try {
    const [langs, models] = await Promise.all([
      fetch("/api/languages").then((r) => r.json()),
      fetch("/api/models").then((r) => r.json()),
    ]);
    if (!languageSelect.options.length) {
      for (const code of langs.languages) {
        languageSelect.append(new Option(code, code, false, code === langs.default));
      }
    }
    const installed = (models.models || []).filter((m) => m.installed);
    const usable = installed.length ? installed : models.models || [];
    modelSelect.textContent = "";
    for (const m of usable) {
      modelSelect.append(new Option(m.id, m.id));
    }
  } catch (err) {
    setError("Could not load languages/models: " + err);
  }
}

function startTimer() {
  recordStartedAt = Date.now();
  timerEl.textContent = "00:00";
  timerInterval = setInterval(() => {
    const elapsed = Math.floor((Date.now() - recordStartedAt) / 1000);
    const m = String(Math.floor(elapsed / 60)).padStart(2, "0");
    const s = String(elapsed % 60).padStart(2, "0");
    timerEl.textContent = m + ":" + s;
  }, 500);
}

function stopTimer() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
  timerEl.textContent = "00:00";
}

async function startRecording() {
  setError("");
  if (!window.isSecureContext) {
    setError("Audio capture requires HTTPS or localhost.");
    return;
  }
  try {
    activeStream = await openStream(selectedSource());
  } catch (err) {
    setError(String(err.message || err));
    return;
  }
  const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
    ? "audio/webm;codecs=opus"
    : "audio/webm";
  chunks = [];
  recorder = new MediaRecorder(activeStream, { mimeType });
  recorder.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
  recorder.onstop = saveRecording;
  recorder.start(1000);
  startBtn.disabled = true;
  stopBtn.disabled = false;
  sourceRadios.forEach((r) => (r.disabled = true));
  startTimer();
  setStatus("Recording from " + (selectedSource() === "microphone" ? "microphone" : "device audio") + "…");
}

function stopRecording() {
  if (recorder && recorder.state !== "inactive") recorder.stop();
  stopBtn.disabled = true;
  stopTimer();
}

async function saveRecording() {
  stopStream();
  startBtn.disabled = false;
  sourceRadios.forEach((r) => (r.disabled = false));
  if (!chunks.length) {
    setStatus("");
    return;
  }
  setStatus("Saving recording…");
  const form = new FormData();
  const name = new Date().toISOString().replace(/[:.]/g, "-") + ".webm";
  form.append("file", new Blob(chunks, { type: "audio/webm" }), name);
  try {
    const resp = await fetch("/api/meetings", { method: "POST", body: form });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(body.detail || ("HTTP " + resp.status));
    setStatus("Saved to Meetings: " + body.id);
  } catch (err) {
    setStatus("");
    setError("Saving recording failed: " + err.message);
  }
}

async function saveImportedFile() {
  const file = fileInput.files[0];
  if (!file) {
    setError("Select an audio file to save.");
    return;
  }
  setError("");
  setStatus("Saving " + file.name + "…");
  const form = new FormData();
  form.append("file", file, file.name);
  try {
    const resp = await fetch("/api/meetings", { method: "POST", body: form });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(body.detail || ("HTTP " + resp.status));
    setStatus("Saved to Meetings: " + body.id);
  } catch (err) {
    setStatus("");
    setError("Saving file failed: " + err.message);
  }
}

function hideResult() {
  resultEl.hidden = true;
  resultTextEl.textContent = "";
  resultSegmentsEl.textContent = "";
  lastResult = null;
}

function formatTime(seconds) {
  const t = Math.max(0, Math.floor(seconds));
  const h = String(Math.floor(t / 3600)).padStart(2, "0");
  const m = String(Math.floor((t % 3600) / 60)).padStart(2, "0");
  const s = String(t % 60).padStart(2, "0");
  return h + ":" + m + ":" + s;
}

function srtTime(seconds) {
  const ms = Math.round(seconds * 1000);
  const h = String(Math.floor(ms / 3600000)).padStart(2, "0");
  const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, "0");
  const s = String(Math.floor((ms % 60000) / 1000)).padStart(2, "0");
  return h + ":" + m + ":" + s + "," + String(ms % 1000).padStart(3, "0");
}

function showResult(body) {
  lastResult = body;
  resultTextEl.textContent = body.text || "";
  resultSegmentsEl.textContent = "";
  for (const seg of body.segments || []) {
    const div = document.createElement("div");
    div.className = "segment";
    const time = document.createElement("time");
    time.textContent = formatTime(seg.start);
    const text = document.createElement("span");
    text.textContent = seg.text;
    div.append(time, text);
    resultSegmentsEl.append(div);
  }
  resultEl.hidden = false;
}

function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function buildSrt(segments) {
  return (segments || []).map((seg, i) => {
    return (i + 1) + "\n" + srtTime(seg.start) + " --> " + srtTime(seg.end) + "\n" + seg.text + "\n";
  }).join("\n");
}

function exportResult(kind) {
  if (!lastResult) return;
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  if (kind === "txt") {
    download("minutebud-" + stamp + ".txt", lastResult.text || "", "text/plain");
  } else if (kind === "srt") {
    download("minutebud-" + stamp + ".srt", buildSrt(lastResult.segments), "application/x-subrip");
  } else if (kind === "copy") {
    navigator.clipboard.writeText(lastResult.text || "");
  }
}

function formatBytes(bytes) {
  if (bytes > 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  return Math.max(1, Math.round(bytes / 1024)) + " kB";
}

async function refreshMeetings() {
  let meetings;
  try {
    const resp = await fetch("/api/meetings");
    const body = await resp.json();
    if (!resp.ok) throw new Error(body.detail || ("HTTP " + resp.status));
    meetings = body.meetings || [];
  } catch (err) {
    setError("Could not load meetings: " + err.message);
    return;
  }
  meetingRowsEl.textContent = "";
  for (const m of meetings) {
    const row = meetingRowTpl.content.cloneNode(true);
    row.querySelector(".meeting-name").textContent = m.filename;
    row.querySelector(".meeting-size").textContent = formatBytes(m.size_bytes);
    row.querySelector(".meeting-date").textContent = (m.created_at || "").replace("T", " ").slice(0, 16);
    const actions = row.querySelector(".meeting-actions");

    const transcribeBtn = document.createElement("button");
    transcribeBtn.textContent = "Transcribe";
    transcribeBtn.addEventListener("click", () => transcribeMeeting(m.id, transcribeBtn));
    actions.append(transcribeBtn);

    const playBtn = document.createElement("button");
    playBtn.textContent = "Play";
    playBtn.addEventListener("click", () => {
      const audio = new Audio("/api/meetings/" + encodeURIComponent(m.id) + "/audio");
      audio.play();
    });
    actions.append(playBtn);

    const delBtn = document.createElement("button");
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => deleteMeeting(m.id));
    actions.append(delBtn);
    meetingRowsEl.append(row);
  }
}

async function transcribeMeeting(meetingId, btn) {
  setError("");
  hideResult();
  btn.disabled = true;
  setStatus("Transcribing " + meetingId + "…");
  const form = new FormData();
  form.append("language", languageSelect.value);
  form.append("model", modelSelect.value);
  if (gpuCheckbox.checked) form.append("use_gpu", "true");
  try {
    const resp = await fetch("/api/meetings/" + encodeURIComponent(meetingId) + "/transcribe", {
      method: "POST",
      body: form,
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(body.detail || ("HTTP " + resp.status));
    showResult(body);
    setStatus("Done.");
  } catch (err) {
    setStatus("");
    setError("Transcription failed: " + err.message);
  } finally {
    btn.disabled = false;
  }
}

async function deleteMeeting(meetingId) {
  try {
    const resp = await fetch("/api/meetings/" + encodeURIComponent(meetingId), { method: "DELETE" });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(body.detail || ("HTTP " + resp.status));
    setError("");
  } catch (err) {
    setError(err.message);
  }
  refreshMeetings();
}

async function refreshModels() {
  let models;
  try {
    const resp = await fetch("/api/models");
    const body = await resp.json();
    if (!resp.ok) throw new Error(body.detail || ("HTTP " + resp.status));
    models = body.models || [];
  } catch (err) {
    setError("Could not load models: " + err.message);
    return;
  }
  let jobs = {};
  try {
    const body = await fetch("/api/models/downloads").then((r) => r.json());
    for (const job of body.jobs || []) jobs[job.model_id] = job;
  } catch (err) { /* no active jobs */ }

  modelRowsEl.textContent = "";
  let polling = false;
  for (const m of models) {
    const row = modelRowTpl.content.cloneNode(true);
    row.querySelector(".model-name").textContent = m.id;
    row.querySelector(".model-size").textContent = m.size_mb + " MB";
    const statusCell = row.querySelector(".model-status");
    const actions = row.querySelector(".model-actions");

    const job = jobs[m.id];
    if (m.installed) {
      statusCell.textContent = "installed";
      statusCell.className = "model-status done";
      const del = document.createElement("button");
      del.textContent = "Delete";
      del.addEventListener("click", () => deleteModel(m.id));
      actions.append(del);
    } else if (job && (job.status === "queued" || job.status === "downloading")) {
      polling = true;
      statusCell.textContent = job.status === "downloading" && job.progress != null
        ? "downloading " + Math.round(job.progress * 100) + "%"
        : job.status;
      const cancel = document.createElement("button");
      cancel.textContent = "Cancel";
      cancel.addEventListener("click", () => cancelDownload(m.id));
      actions.append(cancel);
    } else if (job && job.status === "failed") {
      statusCell.className = "model-status failed";
      statusCell.textContent = "failed: " + (job.error || "unknown error");
      actions.append(installButton(m.id));
    } else {
      statusCell.textContent = job ? job.status : "not installed";
      actions.append(installButton(m.id));
    }
    modelRowsEl.append(row);
  }
  stopModelPolling();
  if (polling) modelPollTimer = setInterval(refreshModels, 1000);
}

function installButton(modelId) {
  const btn = document.createElement("button");
  btn.textContent = "Install";
  btn.addEventListener("click", () => installModel(modelId));
  return btn;
}

async function apiCall(url, options) {
  try {
    const resp = await fetch(url, options);
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(body.detail || ("HTTP " + resp.status));
    setError("");
  } catch (err) {
    setError(err.message);
  }
  refreshModels();
}

function installModel(modelId) { apiCall("/api/models/" + modelId + "/download", { method: "POST" }); }
function cancelDownload(modelId) { apiCall("/api/models/downloads/" + modelId + "/cancel", { method: "POST" }); }
function deleteModel(modelId) { apiCall("/api/models/" + modelId, { method: "DELETE" }); }

for (const btn of document.querySelectorAll(".tab")) {
  btn.addEventListener("click", () => showTab(btn.dataset.tab));
}
startBtn.addEventListener("click", startRecording);
stopBtn.addEventListener("click", stopRecording);
sourceRadios.forEach((r) => r.addEventListener("change", updateSourceUI));
saveFileBtn.addEventListener("click", saveImportedFile);
document.getElementById("copy-text").addEventListener("click", () => exportResult("copy"));
document.getElementById("download-txt").addEventListener("click", () => exportResult("txt"));
document.getElementById("download-srt").addEventListener("click", () => exportResult("srt"));
updateSourceUI();
refreshForm();
