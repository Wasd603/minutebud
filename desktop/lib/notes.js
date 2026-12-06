"use strict";

const fs = require("fs");
const path = require("path");
const { config } = require("./config");

const MODELS_URL = "https://openrouter.ai/api/v1/models";
const CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";

const NOTES_PROMPT = `You are an expert meeting assistant. Write structured meeting notes from the transcript below.

The meeting language is {language}. Write the notes in the same language as the transcript.

Use this structure:
# Summary
2-4 sentence overview.
# Key points
Bullet list of the main topics and decisions.
# Discussion and conclusions
A markdown table with three columns: "Point", "Essential discussion", "Decision / conclusion".
One numbered row per discussed point, in the order they came up: "[n] <point/topic>" in the first column, the key arguments and considerations in the second, and the outcome reached in the third (write "No decision" if none was reached). Translate the column headers into the meeting language. If nothing was discussed, write "None identified."
# Action items
Bullet list with owner (if mentioned) and deadline (if mentioned). Write "None identified." if there are none.
# Open questions
Bullet list of unresolved questions. Write "None identified." if there are none.

Transcript:
{transcript}`;

function getApiKey() {
  if (process.env.MINUTEBUD_OPENROUTER_API_KEY) return process.env.MINUTEBUD_OPENROUTER_API_KEY;
  try {
    return fs.readFileSync(config.openrouterKeyFile, "utf8").trim();
  } catch {
    return "";
  }
}

function storeApiKey(key) {
  if (process.env.MINUTEBUD_OPENROUTER_API_KEY) {
    throw Object.assign(
      new Error("an API key is already set via the MINUTEBUD_OPENROUTER_API_KEY environment variable"),
      { status: 409 }
    );
  }
  fs.mkdirSync(path.dirname(config.openrouterKeyFile), { recursive: true });
  fs.writeFileSync(config.openrouterKeyFile, String(key).trim() + "\n", { utf8: true });
  fs.chmodSync(config.openrouterKeyFile, 0o600);
}

function removeApiKey() {
  if (process.env.MINUTEBUD_OPENROUTER_API_KEY) {
    throw Object.assign(
      new Error("the API key is set via the MINUTEBUD_OPENROUTER_API_KEY environment variable and cannot be removed here"),
      { status: 409 }
    );
  }
  try {
    fs.unlinkSync(config.openrouterKeyFile);
  } catch {}
}

let modelsCache = null;
let modelsCacheAt = 0;

async function listModels(force) {
  const now = Date.now();
  if (!force && modelsCache && now - modelsCacheAt < 3600000) return modelsCache;
  const resp = await fetch(MODELS_URL, { signal: AbortSignal.timeout(15000) });
  if (!resp.ok) throw Object.assign(new Error("could not fetch the OpenRouter model list"), { status: 502 });
  const body = await resp.json();
  const models = (body.data || [])
    .filter((m) => m.id)
    .map((m) => ({ id: m.id, name: m.name || m.id }))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  modelsCache = models;
  modelsCacheAt = now;
  return models;
}

async function generateNotes(transcriptText, language, model, apiKey) {
  const content = NOTES_PROMPT
    .replace("{language}", language)
    .replace("{transcript}", transcriptText);
  let resp;
  try {
    resp = await fetch(CHAT_URL, {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model, messages: [{ role: "user", content }] }),
      signal: AbortSignal.timeout(120000),
    });
  } catch (err) {
    throw Object.assign(new Error("OpenRouter request failed: " + err.message), { status: 502 });
  }
  if (resp.status === 401 || resp.status === 403) {
    throw Object.assign(new Error("OpenRouter rejected the API key"), { status: 401 });
  }
  if (resp.status === 402) {
    throw Object.assign(new Error("OpenRouter account has insufficient credits for this model"), { status: 402 });
  }
  if (resp.status !== 200) {
    throw Object.assign(new Error("OpenRouter returned HTTP " + resp.status), { status: 502 });
  }
  const body = await resp.json();
  const notes = body?.choices?.[0]?.message?.content;
  if (typeof notes !== "string") {
    throw Object.assign(new Error("unexpected OpenRouter response format"), { status: 502 });
  }
  return { notes: notes.trim(), model, language };
}

module.exports = {
  getApiKey,
  storeApiKey,
  removeApiKey,
  listModels,
  generateNotes,
};
