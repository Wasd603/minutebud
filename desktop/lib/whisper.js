"use strict";

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const { config } = require("./config");
const models = require("./models");

class WhisperError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status || 400;
  }
}

function binaryAvailable() {
  return fs.existsSync(config.whisperBin);
}

function runTranscription(audioPath, language, modelId, useGpu) {
  return new Promise((resolve, reject) => {
    if (!config.languages.includes(language)) {
      return reject(new WhisperError("unsupported language " + language, 400));
    }
    if (!binaryAvailable()) {
      return reject(new WhisperError(
        "whisper-cli binary not found at " + config.whisperBin +
        "; run backend/scripts/build_whisper.sh first",
        503
      ));
    }
    if (!models.isInstalled(modelId)) {
      return reject(new WhisperError("model " + modelId + " is not downloaded yet", 400));
    }
    const modelPath = models.modelPath(modelId);
    const outBase = audioPath.replace(/\.[^.]+$/, "");
    const cmd = [
      config.whisperBin,
      "-m", modelPath,
      "-f", audioPath,
      "-l", language,
      "-t", String(config.threads),
      "-oj",
      "-of", outBase,
      "-np",
    ];
    if (useGpu === false || (useGpu === null && !config.useGpu)) cmd.push("-ng");

    const proc = spawn(cmd[0], cmd.slice(1), {
      env: {
        ...process.env,
        LD_LIBRARY_PATH: path.dirname(config.whisperBin) + ":" + (process.env.LD_LIBRARY_PATH || ""),
      },
    });
    let stderr = "";
    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
      reject(new WhisperError("whisper-cli timed out after " + config.transcribeTimeoutS + "s"));
    }, config.transcribeTimeoutS * 1000);
    proc.stderr.on("data", (d) => { stderr += d.toString(); });
    proc.on("error", (err) => { clearTimeout(timer); reject(new WhisperError(String(err))); });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        return reject(new WhisperError("whisper-cli failed: " + stderr.trim().slice(0, 500)));
      }
      const outJson = outBase + ".json";
      if (!fs.existsSync(outJson)) {
        return reject(new WhisperError("whisper-cli did not produce a JSON output file"));
      }
      try {
        const data = JSON.parse(fs.readFileSync(outJson, "utf8"));
        const segments = (data.transcription || []).map((seg) => ({
          start: (seg.timestamps || {}).from || 0.0,
          end: (seg.timestamps || {}).to || 0.0,
          text: (seg.text || "").trim(),
        }));
        resolve({
          text: segments.map((s) => s.text).join(" ").trim(),
          segments,
          language,
          model: modelId,
        });
      } catch (err) {
        reject(new WhisperError("could not parse whisper-cli output: " + err.message));
      }
    });
  });
}

module.exports = { runTranscription, binaryAvailable, WhisperError };
