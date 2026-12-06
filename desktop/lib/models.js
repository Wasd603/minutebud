"use strict";

const fs = require("fs");
const path = require("path");
const { pipeline } = require("stream/promises");
const { Readable } = require("stream");

const { MODEL_CATALOG, getModel, downloadUrl } = require("./catalog");
const { config } = require("./config");

const jobs = new Map();

function modelPath(modelId) {
  const m = getModel(modelId);
  if (!m) throw new Error("unknown model " + modelId);
  return path.join(config.modelsDir, m.filename);
}

function isInstalled(modelId) {
  try {
    return fs.statSync(modelPath(modelId)).isFile();
  } catch {
    return false;
  }
}

function listModels() {
  return MODEL_CATALOG.map((m) => ({ ...m, installed: isInstalled(m.id) }));
}

function jobDict(job) {
  return {
    model_id: job.modelId,
    status: job.status,
    total_bytes: job.totalBytes,
    downloaded_bytes: job.downloadedBytes,
    progress: job.totalBytes ? Math.round((job.downloadedBytes / job.totalBytes) * 10000) / 10000 : null,
    error: job.error,
  };
}

function getJob(modelId) {
  return jobs.get(modelId) || null;
}

function listJobs() {
  return [...jobs.values()].map(jobDict);
}

function cancel(modelId) {
  const job = jobs.get(modelId);
  if (!job || !["queued", "downloading"].includes(job.status)) return false;
  job.controller.abort();
  return true;
}

function remove(modelId) {
  const job = jobs.get(modelId);
  if (job && ["queued", "downloading"].includes(job.status)) {
    throw new Error("model is being downloaded");
  }
  const p = modelPath(modelId);
  if (!fs.existsSync(p)) return false;
  fs.unlinkSync(p);
  return true;
}

async function download(modelId) {
  const m = getModel(modelId);
  if (!m) throw new Error("unknown model " + modelId);
  const existing = jobs.get(modelId);
  if (existing && ["queued", "downloading"].includes(existing.status)) {
    return jobDict(existing);
  }
  if (isInstalled(modelId)) {
    const job = { modelId, status: "done", totalBytes: null, downloadedBytes: 0, error: null };
    jobs.set(modelId, job);
    return jobDict(job);
  }

  fs.mkdirSync(config.modelsDir, { recursive: true });
  const controller = new AbortController();
  const job = {
    modelId, status: "queued", totalBytes: null, downloadedBytes: 0,
    error: null, controller,
  };
  jobs.set(modelId, job);
  const dest = modelPath(modelId);
  const part = dest + ".part";

  (async () => {
    try {
      job.status = "downloading";
      const resp = await fetch(downloadUrl(m, config.hfRepoId), {
        signal: controller.signal,
        redirect: "follow",
      });
      if (!resp.ok) throw new Error("HTTP " + resp.status + " from Hugging Face");
      job.totalBytes = Number(resp.headers.get("content-length")) || null;
      let received = 0;
      const stream = Readable.fromWeb(resp.body).on("data", (chunk) => {
        received += chunk.length;
        job.downloadedBytes = received;
      });
      await pipeline(stream, fs.createWriteStream(part));
      fs.renameSync(part, dest);
      job.status = "done";
      job.downloadedBytes = received;
    } catch (err) {
      try { fs.unlinkSync(part); } catch {}
      job.status = controller.signal.aborted ? "cancelled" : "failed";
      job.error = controller.signal.aborted ? null : String(err.message || err);
    }
  })();
  return jobDict(job);
}

module.exports = { listModels, isInstalled, modelPath, download, cancel, remove, getJob, listJobs, jobDict };
