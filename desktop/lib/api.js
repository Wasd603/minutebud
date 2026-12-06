"use strict";

const { config, setDataDir, settingsSnapshot } = require("./config");
const models = require("./models");
const meetings = require("./meetings");
const notes = require("./notes");
const { runTranscription, WhisperError } = require("./whisper");

async function handle(route, payload) {
  const body = (payload && payload.json) ? payload.json : (payload || {});
  let m;

  try {
    if (route === "GET /api/health") {
      return ok({
        status: "ok",
        whisper_backend: process.env.MINUTEBUD_WHISPER_BACKEND || "cpu",
        whisper_cli: require("fs").existsSync(config.whisperBin) ? config.whisperBin : null,
        use_gpu: config.useGpu,
        languages: config.languages,
      });
    }
    if (route === "GET /api/app-settings") {
      return ok(settingsSnapshot());
    }
    if (route === "PUT /api/app-settings") {
      if (!body.data_dir || !String(body.data_dir).trim()) {
        return err(400, "missing data_dir");
      }
      const target = await setDataDir(body.data_dir);
      return ok({ ...settingsSnapshot(), data_dir: target });
    }
    if (route === "GET /api/languages") {
      return ok({ languages: config.languages, default: config.defaultLanguage });
    }
    if (route === "GET /api/models") {
      return ok({ models: models.listModels() });
    }
    if (route === "GET /api/models/downloads") {
      return ok({ jobs: models.listJobs() });
    }
    if ((m = route.match(/^POST \/api\/models\/([^/]+)\/download$/))) {
      const found = require("./catalog").getModel(decodeURIComponent(m[1]));
      if (!found) return err(404, "unknown model '" + m[1] + "'");
      return ok({ job: await models.download(found.id) }, 202);
    }
    if ((m = route.match(/^POST \/api\/models\/downloads\/([^/]+)\/cancel$/))) {
      if (!models.cancel(decodeURIComponent(m[1]))) return err(409, "cannot cancel download of '" + m[1] + "'");
      const job = models.getJob(decodeURIComponent(m[1]));
      return ok({ job: job ? models.jobDict(job) : null });
    }
    if ((m = route.match(/^DELETE \/api\/models\/([^/]+)$/))) {
      const found = require("./catalog").getModel(decodeURIComponent(m[1]));
      if (!found) return err(404, "unknown model '" + m[1] + "'");
      if (!models.remove(found.id)) return err(404, "model '" + m[1] + "' is not installed");
      return ok({ deleted: found.id });
    }

    if (route === "GET /api/meetings") {
      return ok({ meetings: meetings.listMeetings() });
    }
    if (route === "POST /api/meetings") {
      if (!body.file || !body.file.name) return err(400, "missing file");
      return ok(meetings.saveRecording(body), 201);
    }
    if ((m = route.match(/^GET \/api\/meetings\/([^/]+)\/audio$/))) {
      const id = decodeURIComponent(m[1]);
      const data = meetings.readAudio(id);
      if (!data) return err(404, "unknown meeting '" + id + "'");
      return ok({ data, meeting_id: id });
    }
    if ((m = route.match(/^POST \/api\/meetings\/([^/]+)\/transcribe$/))) {
      const id = decodeURIComponent(m[1]);
      if (!meetings.getMeeting(id)) return err(404, "unknown meeting '" + id + "'");
      if (!config.languages.includes(body.language)) {
        return err(400, "unsupported language '" + body.language + "'");
      }
      const result = await runTranscription(
        meetings.safePath(id), body.language, body.model, body.use_gpu
      );
      meetings.saveTranscript(id, result);
      return ok({ id, ...result });
    }
    if ((m = route.match(/^POST \/api\/meetings\/([^/]+)\/notes$/))) {
      const id = decodeURIComponent(m[1]);
      if (!meetings.getMeeting(id)) return err(404, "unknown meeting '" + id + "'");
      const apiKey = notes.getApiKey();
      if (!apiKey) return err(400, "no OpenRouter API key configured; set MINUTEBUD_OPENROUTER_API_KEY or save one in the notes section");
      const transcript = meetings.loadTranscript(id);
      if (!transcript || !(transcript.text || "").trim()) {
        return err(400, "no transcript available; transcribe the meeting first");
      }
      const language = meetings.loadMeta(id).language || "en";
      const model = body.model || config.notesModel;
      const result = await notes.generateNotes(transcript.text, language, model, apiKey);
      meetings.saveNotes(id, result);
      return ok({ id, ...result });
    }
    if ((m = route.match(/^PATCH \/api\/meetings\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]);
      const updated = meetings.updateMeeting(id, body);
      if (!updated) return err(404, "unknown meeting '" + id + "'");
      return ok(updated);
    }
    if ((m = route.match(/^GET \/api\/meetings\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]);
      const detail = meetings.getMeeting(id, {
        transcript: meetings.loadTranscript(id),
        notes: meetings.loadNotes(id),
        notes_configured: Boolean(notes.getApiKey()),
        notes_default_model: config.notesModel,
      });
      if (!detail) return err(404, "unknown meeting '" + id + "'");
      return ok(detail);
    }
    if ((m = route.match(/^DELETE \/api\/meetings\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]);
      const deleted = meetings.deleteMeeting(id);
      if (!deleted) return err(404, "unknown meeting '" + id + "'");
      return ok({ deleted: id });
    }

    if (route === "GET /api/notes/config") {
      return ok({ api_key_set: Boolean(notes.getApiKey()), default_model: config.notesModel });
    }
    if (route === "PUT /api/notes/config/api-key") {
      if (!body.api_key) return err(400, "missing api_key");
      notes.storeApiKey(body.api_key);
      return ok({ api_key_set: true });
    }
    if (route === "DELETE /api/notes/config/api-key") {
      notes.removeApiKey();
      return ok({ api_key_set: false });
    }
    if (route === "GET /api/notes/models") {
      return ok({ models: await notes.listModels(), default: config.notesModel });
    }

    return err(404, "no such route: " + route);
  } catch (e) {
    return err(e.status || 500, e.message || String(e));
  }
}

function ok(body, status) {
  return { status: status || 200, body };
}

function err(status, detail) {
  return { status, body: { detail } };
}

module.exports = { handle };
