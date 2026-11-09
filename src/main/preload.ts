import { contextBridge, ipcRenderer } from 'electron';
import type { BoussoleApi, ProgressEvent, WatchState } from '@shared/types';

const api: BoussoleApi = {
  getState: () => ipcRenderer.invoke('state:get'),
  saveSettings: (s) => ipcRenderer.invoke('settings:save', s),
  createJob: (input) => ipcRenderer.invoke('job:create', input),
  updateJob: (id, patch) => ipcRenderer.invoke('job:update', id, patch),
  deleteJob: (id) => ipcRenderer.invoke('job:delete', id),
  evaluate: (id) => ipcRenderer.invoke('job:evaluate', id),
  generate: (id, lang, options) => ipcRenderer.invoke('job:generate', id, lang, options ?? {}),
  prepareInterview: (id, lang, notes) => ipcRenderer.invoke('job:interview', id, lang, notes),
  cancel: (id) => ipcRenderer.invoke('job:cancel', id),
  getProfile: () => ipcRenderer.invoke('profile:get'),
  syncProfile: (jobId) => ipcRenderer.invoke('profile:sync', jobId),
  getProfileComposite: () => ipcRenderer.invoke('profile:composite'),
  importProfileDocument: () => ipcRenderer.invoke('profile:import'),
  removeProfileSource: (id) => ipcRenderer.invoke('profile:remove-source', id),
  toggleProfileSource: (id, enabled) => ipcRenderer.invoke('profile:toggle-source', id, enabled),
  askProfileQuestions: (jobId) => ipcRenderer.invoke('profile:questions', jobId),
  saveQuestionnaire: (answers) => ipcRenderer.invoke('profile:questionnaire', answers),
  watchSaveSites: (sites) => ipcRenderer.invoke('watch:sites', sites),
  watchSaveCriteria: (criteria) => ipcRenderer.invoke('watch:criteria', criteria),
  watchRunNow: (siteId) => ipcRenderer.invoke('watch:run', siteId ?? null),
  watchSetFindingStatus: (id, status) => ipcRenderer.invoke('watch:finding-status', id, status),
  watchCreateJob: (findingId) => ipcRenderer.invoke('watch:create-job', findingId),
  watchOpenSite: (siteId) => ipcRenderer.invoke('watch:open-site', siteId),
  onWatch: (cb) => {
    const handler = (_: unknown, s: WatchState) => cb(s);
    ipcRenderer.on('watch', handler);
    return () => ipcRenderer.removeListener('watch', handler);
  },
  checkEnv: () => ipcRenderer.invoke('env:check'),
  loginClaude: () => ipcRenderer.invoke('auth:login'),
  openPath: (p) => ipcRenderer.invoke('shell:open', p),
  revealPath: (p) => ipcRenderer.invoke('shell:reveal', p),
  openInObsidian: (p) => ipcRenderer.invoke('shell:obsidian', p),
  pickFolder: (current) => ipcRenderer.invoke('dialog:folder', current),
  pickFile: (current) => ipcRenderer.invoke('dialog:file', current),
  onMenu: (cb) => {
    const handler = (_: unknown, cmd: string) => cb(cmd);
    ipcRenderer.on("menu", handler);
    return () => ipcRenderer.removeListener("menu", handler);
  },
  onProgress: (cb) => {
    const handler = (_: unknown, e: ProgressEvent) => cb(e);
    ipcRenderer.on('progress', handler);
    return () => ipcRenderer.removeListener('progress', handler);
  },
};

contextBridge.exposeInMainWorld('boussole', api);
