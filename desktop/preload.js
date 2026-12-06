"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("minutebud", {
  request: (route, payload) => ipcRenderer.invoke("minutebud:request", route, payload),
  pickFolder: () => ipcRenderer.invoke("minutebud:pickFolder"),
});
