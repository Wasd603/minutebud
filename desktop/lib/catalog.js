"use strict";

const ML_LANGS = ["en", "hu", "ro"];

function model(id, filename, sizeMb, languages, description) {
  return { id, filename, size_mb: sizeMb, languages, description };
}

function ml(id, filename, sizeMb, description) {
  return model(id, filename, sizeMb, ML_LANGS, description);
}

function en(id, filename, sizeMb, description) {
  return model(id, filename, sizeMb, ["en"], description);
}

const MODEL_CATALOG = [
  ml("tiny", "ggml-tiny.bin", 75, "Tiny multilingual model, fastest, lowest accuracy (en/hu/ro)"),
  en("tiny.en", "ggml-tiny.en.bin", 75, "Tiny English-only model, fastest"),
  ml("base", "ggml-base.bin", 142, "Base multilingual model (en/hu/ro)"),
  en("base.en", "ggml-base.en.bin", 142, "Base English-only model"),
  ml("base-q8_0", "ggml-base-q8_0.bin", 85, "Base multilingual, 8-bit quantized (en/hu/ro)"),
  ml("small", "ggml-small.bin", 466, "Small multilingual model (en/hu/ro)"),
  en("small.en", "ggml-small.en.bin", 466, "Small English-only model"),
  ml("small-q8_0", "ggml-small-q8_0.bin", 280, "Small multilingual, 8-bit quantized (en/hu/ro)"),
  ml("medium", "ggml-medium.bin", 1500, "Medium multilingual model (en/hu/ro)"),
  ml("medium-q8_0", "ggml-medium-q8_0.bin", 880, "Medium multilingual, 8-bit quantized (en/hu/ro)"),
  ml("large-v3-turbo", "ggml-large-v3-turbo.bin", 1620, "Large-v3-turbo multilingual, best speed/accuracy balance (en/hu/ro)"),
  ml("large-v3-turbo-q8_0", "ggml-large-v3-turbo-q8_0.bin", 980, "Large-v3-turbo multilingual, 8-bit quantized (en/hu/ro)"),
  ml("large-v3", "ggml-large-v3.bin", 3090, "Largest multilingual model, highest accuracy (en/hu/ro)"),
];

function getModel(modelId) {
  return MODEL_CATALOG.find((m) => m.id === modelId) || null;
}

function downloadUrl(m, repoId) {
  return `https://huggingface.co/${repoId}/resolve/main/${m.filename}`;
}

module.exports = { MODEL_CATALOG, getModel, downloadUrl };
