"use strict";

const sourceRadios = document.querySelectorAll('input[name="source"]');
const recordNameInput = document.getElementById("record-name");
const recordTagsInput = document.getElementById("record-tags");
const startBtn = document.getElementById("start");
const stopBtn = document.getElementById("stop");
const fileLabel = document.getElementById("file-label");
const fileInput = document.getElementById("file");
const saveFileBtn = document.getElementById("save-file");
const timerEl = document.getElementById("timer");
const statusEl = document.getElementById("status");
const errorEl = document.getElementById("error");
const meetingListEl = document.getElementById("meeting-list");
const tagFilterEl = document.getElementById("tag-filter");
const meetingRowsEl = document.getElementById("meeting-rows");
const meetingRowTpl = document.getElementById("meeting-row-tpl");
const detailEl = document.getElementById("meeting-detail");
const detailBackBtn = document.getElementById("detail-back");
const detailNameInput = document.getElementById("detail-name");
const detailTagsInput = document.getElementById("detail-tags");
const detailLanguageSelect = document.getElementById("detail-language");
const detailModelSelect = document.getElementById("detail-model");
const detailGpuCheckbox = document.getElementById("detail-gpu");
const detailSaveBtn = document.getElementById("detail-save");
const detailTranscribeBtn = document.getElementById("detail-transcribe");
const detailStatusEl = document.getElementById("detail-status");
const detailTranscriptEl = document.getElementById("detail-transcript");
const copyBtn = document.getElementById("copy-text");
const downloadTxtBtn = document.getElementById("download-txt");
const downloadSrtBtn = document.getElementById("download-srt");
const notesKeyRow = document.getElementById("notes-key-row");
const notesKeyInput = document.getElementById("notes-key");
const notesKeySaveBtn = document.getElementById("notes-key-save");
const notesModelSelect = document.getElementById("detail-notes-model");
const notesCustomCheckbox = document.getElementById("detail-notes-custom");
const notesCustomInput = document.getElementById("detail-notes-model-custom");
const notesGenerateBtn = document.getElementById("detail-notes-generate");
const notesCopyBtn = document.getElementById("detail-notes-copy");
const notesStatusEl = document.getElementById("detail-notes-status");
const notesEl = document.getElementById("detail-notes");
const settingsTabBtn = document.getElementById("settings-tab");
const settingsDataDirInput = document.getElementById("settings-data-dir");
const settingsBrowseBtn = document.getElementById("settings-browse");
const settingsSaveBtn = document.getElementById("settings-save");
const settingsCurrentEl = document.getElementById("settings-current");
const settingsStatusEl = document.getElementById("settings-status");
const modelRowsEl = document.getElementById("model-rows");
const modelRowTpl = document.getElementById("model-row-tpl");

let recorder = null;
let chunks = [];
let activeStream = null;
let activeStreams = null;
let audioContext = null;
let lastResult = null;
let timerInterval = null;
let modelPollTimer = null;
let activeTag = null;
let currentMeeting = null;
let meetingsCache = [];
let lastNotes = null;
let notesKeySet = null;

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
  $("section#record").hidden = name !== "record";
  $("section#meetings").hidden = name !== "meetings";
  $("section#models").hidden = name !== "models";
  $("section#settings").hidden = name !== "settings";
  if (name === "settings") refreshSettings();
  if (name === "models") refreshModels(); else stopModelPolling();
  if (name === "meetings") {
    showMeetingList();
    refreshMeetings();
  }
}
function stopModelPolling() {
  if (modelPollTimer) { clearInterval(modelPollTimer); modelPollTimer = null; }
}

function micConstraints() {
  return { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } };
}

async function openMicStream() {
  return navigator.mediaDevices.getUserMedia(micConstraints());
}

async function openDesktopAudioStream() {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  if (stream.getAudioTracks().length === 0) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error(
      "No system audio track was provided by the platform. " +
      "System audio loopback is available on Windows, macOS 13+ and Linux/X11 with PulseAudio; " +
      "on Wayland without PipeWire screen-audio it is not supported — try Microphone instead."
    );
  }
  stream.getVideoTracks().forEach((t) => t.stop());
  return new MediaStream(stream.getAudioTracks());
}

async function openStream(source) {
  if (source === "microphone") return openMicStream();
  if (source === "device") return openDesktopAudioStream();
  // Desktop + microphone: merge both sources into one audio track
  // through a Web Audio graph so a single MediaRecorder captures both.
  const desktopStream = await openDesktopAudioStream();
  let micStream;
  try {
    micStream = await openMicStream();
  } catch (err) {
    desktopStream.getTracks().forEach((t) => t.stop());
    throw err;
  }
  audioContext = new AudioContext();
  const destination = audioContext.createMediaStreamDestination();
  audioContext.createMediaStreamSource(desktopStream).connect(destination);
  audioContext.createMediaStreamSource(micStream).connect(destination);
  activeStreams = [desktopStream, micStream];
  return destination.stream;
}

function stopStream() {
  if (activeStream) {
    activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null;
  }
  if (activeStreams) {
    for (const stream of activeStreams) {
      stream.getTracks().forEach((t) => t.stop());
    }
    activeStreams = null;
  }
  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }
}


function api(route, payload) {
  return window.minutebud.request(route, payload);
}

function assertOk(resp) {
  if (resp.status >= 400) {
    throw new Error(resp.body.detail || ("HTTP " + resp.status));
  }
  return resp.body;
}

async function blobPayload(file) {
  return { data: await file.arrayBuffer(), name: file.name, type: file.type };
}

async function meetingAudioUrl(meetingId) {
  const resp = await api("GET /api/meetings/" + encodeURIComponent(meetingId) + "/audio");
  assertOk(resp);
  return URL.createObjectURL(new Blob([resp.body.data], { type: "audio/webm" }));
}

function updateSourceUI() {
  const isFile = selectedSource() === "file";
  fileLabel.hidden = !isFile;
  saveFileBtn.hidden = !isFile;
  startBtn.hidden = isFile;
  stopBtn.hidden = isFile;
}

function parseTags(text) {
  return text.split(",").map((t) => t.trim()).filter(Boolean);
}

async function refreshForm() {
  try {
    const [langs, models, notesCfg] = await Promise.all([
      api("GET /api/languages").then(assertOk),
      api("GET /api/models").then(assertOk),
      api("GET /api/notes/config").then(assertOk),
    ]);
    notesKeySet = notesCfg.api_key_set;
    if (!detailLanguageSelect.options.length) {
      for (const code of langs.languages) {
        detailLanguageSelect.append(new Option(code, code, false, code === langs.default));
      }
    }
    const installed = (models.models || []).filter((m) => m.installed);
    const usable = installed.length ? installed : models.models || [];
    detailModelSelect.textContent = "";
    for (const m of usable) {
      detailModelSelect.append(new Option(m.id, m.id, false, m.id === models.models[0]?.id));
    }
  } catch (err) {
    setError("Could not load languages/models: " + err);
  }
  refreshNotesModels();
}

async function refreshNotesModels() {
  try {
    const body = await api("GET /api/notes/models").then(assertOk);
    notesModelSelect.textContent = "";
    for (const m of body.models || []) {
      notesModelSelect.append(new Option(m.name + " (" + m.id + ")", m.id, false, m.id === body.default));
    }
  } catch (err) { /* model list unavailable; custom id still works */ }
}

function selectedNotesModel() {
  return notesCustomCheckbox.checked ? notesCustomInput.value.trim() : notesModelSelect.value;
}

async function saveNotesKey() {
  const key = notesKeyInput.value.trim();
  if (!key) {
    setError("Enter an OpenRouter API key.");
    return;
  }
  setError("");
  try {
    assertOk(await api("PUT /api/notes/config/api-key", { json: { api_key: key } }));
    notesKeySet = true;
    notesKeyInput.value = "";
    updateNotesUI();
    notesStatusEl.textContent = "API key saved.";
  } catch (err) {
    setError("Saving API key failed: " + err.message);
  }
}

function updateNotesUI() {
  notesKeyRow.hidden = notesKeySet !== false;
  notesCustomInput.hidden = !notesCustomCheckbox.checked;
  notesGenerateBtn.disabled = !lastResult || notesKeySet === false;
  notesCopyBtn.disabled = !lastNotes;
  notesGenerateBtn.textContent = lastNotes ? "Regenerate notes" : "Generate notes";
}

function renderNotes(notes) {
  notesEl.classList.remove("placeholder");
  notesEl.innerHTML = renderMarkdown(notes.notes || "");
}

function startTimer() {
  timerEl.textContent = "00:00";
  timerInterval = setInterval(() => {
    const elapsed = Math.floor((Date.now() - (timerEl.dataset.startedAt || Date.now())) / 1000);
    const m = String(Math.floor(elapsed / 60)).padStart(2, "0");
    const s = String(elapsed % 60).padStart(2, "0");
    timerEl.textContent = m + ":" + s;
  }, 500);
  timerEl.dataset.startedAt = Date.now();
}

function stopTimer() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
  delete timerEl.dataset.startedAt;
  timerEl.textContent = "00:00";
}

async function startRecording() {
  setError("");
  if (!window.isSecureContext) {
    setError("Audio capture is not available in this window context.");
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
  recordNameInput.disabled = true;
  recordTagsInput.disabled = true;
  startTimer();
  const label = {
    "microphone": "microphone",
    "device": "desktop audio",
    "mic-device": "desktop + microphone",
  }[selectedSource()] || selectedSource();
  setStatus("Recording from " + label + "…");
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
  recordNameInput.disabled = false;
  recordTagsInput.disabled = false;
  if (!chunks.length) {
    setStatus("");
    return;
  }
  setStatus("Saving recording…");
  const blob = new Blob(chunks, { type: "audio/webm" });
  const name = new Date().toISOString().replace(/[:.]/g, "-") + ".webm";
  try {
    const body = assertOk(await api("POST /api/meetings", {
      file: { data: await blob.arrayBuffer(), name, type: "audio/webm" },
      name: recordNameInput.value,
      tags: recordTagsInput.value,
    }));
    setStatus("Saved to Meetings: " + body.id);
    recordNameInput.value = "";
    recordTagsInput.value = "";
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
  const form = { file: await blobPayload(file), name: recordNameInput.value || file.name, tags: recordTagsInput.value };
  try {
    const body = assertOk(await api("POST /api/meetings", form));
    setStatus("Saved to Meetings: " + body.id);
    recordNameInput.value = "";
    recordTagsInput.value = "";
  } catch (err) {
    setStatus("");
    setError("Saving file failed: " + err.message);
  }
}


function escapeHtml(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInline(text) {
  return text
    .replace(/`([^`]+)`/g, (_, code) => "<code>" + code + "</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}

function renderMarkdown(md) {
  const lines = escapeHtml(md).split("\n");
  const out = [];
  let list = null;
  let table = null;
  let code = null;
  let paragraph = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      out.push("<p>" + renderInline(paragraph.join(" ")) + "</p>");
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) { out.push("</" + list + ">"); list = null; }
  };
  const flushTable = () => {
    if (table) { out.push("</tbody></table>"); table = null; }
  };
  const flushAll = () => { flushParagraph(); flushList(); flushTable(); };

  for (const line of lines) {
    if (code !== null) {
      if (line.trim() === "```") {
        out.push(code.join("\n") + "</code></pre>");
        code = null;
      } else {
        code.push(line);
      }
      continue;
    }
    if (line.trim() === "```") {
      flushAll();
      code = [];
      out.push("<pre><code>");
      continue;
    }
    if (code !== null) continue;
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushAll();
      const level = heading[1].length;
      out.push("<h" + level + ">" + renderInline(heading[2]) + "</h" + level + ">");
      continue;
    }
    if (line.trimStart().startsWith("|") && line.trimEnd().endsWith("|")) {
      const cells = line.trim().slice(1, -1).split("|").map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) {
        continue;
      }
      if (!table) {
        flushParagraph(); flushList();
        table = true;
        out.push("<table><thead><tr>" + cells.map((c) => "<th>" + renderInline(c) + "</th>").join("") + "</tr></thead><tbody>");
        continue;
      }
      out.push("<tr>" + cells.map((c) => "<td>" + renderInline(c) + "</td>").join("") + "</tr>");
      continue;
    }
    flushTable();
    if (line.trim() === "") {
      flushParagraph(); flushList();
      continue;
    }
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    const ordered = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (bullet || ordered) {
      flushParagraph();
      const type = bullet ? "ul" : "ol";
      if (list !== type) { flushList(); out.push("<" + type + ">"); list = type; }
      out.push("<li>" + renderInline((bullet || ordered)[1] !== undefined ? (bullet ? bullet[1] : ordered[2]) : "") + "</li>");
      continue;
    }
    flushList();
    if (/^\s*(-{3,}|_{3,})\s*$/.test(line)) {
      flushParagraph();
      out.push("<hr />");
      continue;
    }
    const quote = line.match(/^\s*&gt;\s?(.*)$/);
    if (quote) {
      flushParagraph();
      out.push("<blockquote><p>" + renderInline(quote[1]) + "</p></blockquote>");
      continue;
    }
    paragraph.push(line.trim());
  }
  if (code !== null) {
    out.push(code.join("\n") + "</code></pre>");
    code = null;
  }
  flushAll();
  return out.join("\n");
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

function renderTranscript(container, result) {
  container.textContent = "";
  if (!result || (!result.text && !(result.segments || []).length)) {
    container.textContent = "No transcript yet — press Transcribe.";
    container.classList.add("placeholder");
    return;
  }
  container.classList.remove("placeholder");
  for (const seg of result.segments || []) {
    const div = document.createElement("div");
    div.className = "segment";
    const time = document.createElement("time");
    time.textContent = formatTime(seg.start);
    const text = document.createElement("span");
    text.textContent = seg.text;
    div.append(time, text);
    container.append(div);
  }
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

function updateExportButtons() {
  copyBtn.disabled = !lastResult;
  downloadTxtBtn.disabled = !lastResult;
  downloadSrtBtn.disabled = !lastResult;
}

function formatBytes(bytes) {
  if (bytes > 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  return Math.max(1, Math.round(bytes / 1024)) + " kB";
}

function showMeetingList() {
  meetingListEl.hidden = false;
  detailEl.hidden = true;
  currentMeeting = null;
}

async function refreshMeetings() {
  let meetings;
  try {
    meetings = (await api("GET /api/meetings").then(assertOk)).meetings || [];
  } catch (err) {
    setError("Could not load meetings: " + err.message);
    return;
  }
  meetingsCache = meetings;

  const tags = new Set();
  for (const m of meetings) for (const t of m.tags || []) tags.add(t);
  tagFilterEl.textContent = "";
  const allBtn = document.createElement("button");
  allBtn.textContent = "All";
  allBtn.classList.toggle("active", activeTag === null);
  allBtn.addEventListener("click", () => { activeTag = null; refreshMeetings(); });
  tagFilterEl.append(allBtn);
  for (const tag of [...tags].sort()) {
    const btn = document.createElement("button");
    btn.textContent = tag;
    btn.classList.toggle("active", activeTag === tag);
    btn.addEventListener("click", () => {
      activeTag = activeTag === tag ? null : tag;
      refreshMeetings();
    });
    tagFilterEl.append(btn);
  }

  const visible = activeTag ? meetings.filter((m) => (m.tags || []).includes(activeTag)) : meetings;
  meetingRowsEl.textContent = "";
  for (const m of visible) {
    const row = meetingRowTpl.content.cloneNode(true);
    row.querySelector(".meeting-name").textContent = m.name || m.filename;
    row.querySelector(".meeting-tags").textContent = (m.tags || []).join(", ");
    row.querySelector(".meeting-size").textContent = formatBytes(m.size_bytes);
    row.querySelector(".meeting-date").textContent = (m.created_at || "").replace("T", " ").slice(0, 16);
    row.querySelector(".meeting-row").addEventListener("click", () => openMeeting(m.id));
    const actions = row.querySelector(".meeting-actions");
    const delBtn = document.createElement("button");
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      deleteMeeting(m.id);
    });
    actions.append(delBtn);
    meetingRowsEl.append(row);
  }
}

async function openMeeting(meetingId) {
  try {
    currentMeeting = await api("GET /api/meetings/" + encodeURIComponent(meetingId)).then(assertOk);
  } catch (err) {
    setError("Could not open meeting: " + err.message);
    return;
  }
  meetingListEl.hidden = true;
  detailEl.hidden = false;
  detailNameInput.value = currentMeeting.name || "";
  detailTagsInput.value = (currentMeeting.tags || []).join(", ");
  if (currentMeeting.language) detailLanguageSelect.value = currentMeeting.language;
  detailStatusEl.textContent = "";
  lastResult = currentMeeting.transcript || null;
  renderTranscript(detailTranscriptEl, currentMeeting.transcript);
  updateExportButtons();
  notesKeySet = currentMeeting.notes_configured;
  lastNotes = currentMeeting.notes || null;
  if (currentMeeting.notes) {
    renderNotes(currentMeeting.notes);
    if (currentMeeting.notes.model) notesCustomInput.value = currentMeeting.notes.model;
  } else {
    notesEl.classList.add("placeholder");
    notesEl.textContent = "Generate notes from the transcript with an OpenRouter model.";
  }
  notesStatusEl.textContent = "";
  updateNotesUI();
  window.scrollTo(0, 0);
}

async function saveMeetingDetails() {
  if (!currentMeeting) return;
  setError("");
  const payload = {
    name: detailNameInput.value,
    tags: parseTags(detailTagsInput.value),
    language: detailLanguageSelect.value || null,
  };
  try {
    const body = await api("PATCH /api/meetings/" + encodeURIComponent(currentMeeting.id), { json: payload }).then(assertOk);
    currentMeeting = { ...currentMeeting, ...body };
    detailStatusEl.textContent = "Details saved.";
  } catch (err) {
    setError("Saving details failed: " + err.message);
  }
}

async function transcribeMeeting() {
  if (!currentMeeting) return;
  setError("");
  detailTranscribeBtn.disabled = true;
  detailStatusEl.textContent = "Transcribing…";
  const form = {
    language: detailLanguageSelect.value,
    model: detailModelSelect.value,
    use_gpu: detailGpuCheckbox.checked || undefined,
  };
  try {
    const body = await api("POST /api/meetings/" + encodeURIComponent(currentMeeting.id) + "/transcribe", form).then(assertOk);
    lastResult = body;
    currentMeeting.transcript = body;
    renderTranscript(detailTranscriptEl, body);
    updateExportButtons();
    updateNotesUI();
    detailStatusEl.textContent = "Done.";
  } catch (err) {
    detailStatusEl.textContent = "";
    setError("Transcription failed: " + err.message);
  } finally {
    detailTranscribeBtn.disabled = false;
  }
}


async function generateNotes() {
  if (!currentMeeting) return;
  setError("");
  const model = selectedNotesModel();
  if (!model) {
    setError("Select or enter a model.");
    return;
  }
  notesGenerateBtn.disabled = true;
  notesStatusEl.textContent = "Generating notes…";
  try {
    const body = await api("POST /api/meetings/" + encodeURIComponent(currentMeeting.id) + "/notes", { json: { model } }).then(assertOk);
    lastNotes = body;
    currentMeeting.notes = body;
    renderNotes(body);
    notesStatusEl.textContent = "Done (model: " + body.model + ").";
  } catch (err) {
    notesStatusEl.textContent = "";
    setError("Notes generation failed: " + err.message);
  } finally {
    notesGenerateBtn.disabled = false;
    updateNotesUI();
  }
}

async function refreshSettings() {
  try {
    const cfg = await api("GET /api/app-settings").then(assertOk);
    settingsDataDirInput.value = cfg.data_dir || "";
    settingsCurrentEl.textContent = "";
    const lines = [
      "Save location: " + (cfg.data_dir || "(default) — " + cfg.effective.data_root),
      "Recordings: " + cfg.effective.recordings_dir,
      "Models: " + cfg.effective.models_dir,
    ];
    for (const line of lines) {
      const p = document.createElement("div");
      p.textContent = line;
      settingsCurrentEl.append(p);
    }
    if (cfg.env_pinned) {
      const p = document.createElement("div");
      p.className = "placeholder";
      p.textContent = "MINUTEBUD_DATA_DIR is set in the environment and takes priority.";
      settingsCurrentEl.append(p);
    }
  } catch (err) {
    settingsStatusEl.textContent = "Could not load settings: " + err.message;
  }
}

async function applySettings() {
  const dir = settingsDataDirInput.value.trim();
  if (!dir) {
    settingsStatusEl.textContent = "Enter a folder path.";
    return;
  }
  settingsSaveBtn.disabled = true;
  settingsStatusEl.textContent = "Applying…";
  try {
    const cfg = await api("PUT /api/app-settings", { json: { data_dir: dir } }).then(assertOk);
    settingsStatusEl.textContent = "Save location set to " + cfg.data_dir;
    refreshSettings();
    refreshForm();
  } catch (err) {
    settingsStatusEl.textContent = "Failed: " + err.message;
  } finally {
    settingsSaveBtn.disabled = false;
  }
}

async function browseSettingsDir() {
  const dir = await window.minutebud.pickFolder();
  if (dir) settingsDataDirInput.value = dir;
}

async function deleteMeeting(meetingId) {
  try {
    assertOk(await api("DELETE /api/meetings/" + encodeURIComponent(meetingId)));
    setError("");
  } catch (err) {
    setError(err.message);
  }
  refreshMeetings();
}

async function refreshModels() {
  let models;
  try {
    models = (await api("GET /api/models").then(assertOk)).models || [];
  } catch (err) {
    setError("Could not load models: " + err.message);
    return;
  }
  let jobs = {};
  try {
    const body = await api("GET /api/models/downloads").then(assertOk);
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

async function apiCall(route) {
  try {
    await api(route).then(assertOk);
    setError("");
  } catch (err) {
    setError(err.message);
  }
  refreshModels();
}

function installModel(modelId) { apiCall("POST /api/models/" + modelId + "/download"); }
function cancelDownload(modelId) { apiCall("POST /api/models/downloads/" + modelId + "/cancel"); }
function deleteModel(modelId) { apiCall("DELETE /api/models/" + modelId); }

for (const btn of document.querySelectorAll(".tab")) {
  btn.addEventListener("click", () => showTab(btn.dataset.tab));
}
startBtn.addEventListener("click", startRecording);
stopBtn.addEventListener("click", stopRecording);
sourceRadios.forEach((r) => r.addEventListener("change", updateSourceUI));
saveFileBtn.addEventListener("click", saveImportedFile);
detailBackBtn.addEventListener("click", () => { showMeetingList(); refreshMeetings(); });
detailSaveBtn.addEventListener("click", saveMeetingDetails);
detailTranscribeBtn.addEventListener("click", transcribeMeeting);
settingsTabBtn.hidden = false;
settingsSaveBtn.addEventListener("click", applySettings);
settingsBrowseBtn.addEventListener("click", browseSettingsDir);
notesKeySaveBtn.addEventListener("click", saveNotesKey);
notesCustomCheckbox.addEventListener("change", updateNotesUI);
notesGenerateBtn.addEventListener("click", generateNotes);
notesCopyBtn.addEventListener("click", () => {
  if (lastNotes) navigator.clipboard.writeText(lastNotes.notes || "");
});
document.getElementById("copy-text").addEventListener("click", () => exportResult("copy"));
document.getElementById("download-txt").addEventListener("click", () => exportResult("txt"));
document.getElementById("download-srt").addEventListener("click", () => exportResult("srt"));
updateSourceUI();
refreshForm();
