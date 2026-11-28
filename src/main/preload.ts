import { contextBridge, ipcRenderer } from 'electron';
import type { ApplyDeskApi, ApplySession, ExpressState, MailState, ProgressEvent, WatchState } from '@shared/types';

const api: ApplyDeskApi = {
  getState: () => ipcRenderer.invoke('state:get'),
  saveSettings: (s) => ipcRenderer.invoke('settings:save', s),
  testAlert: (s) => ipcRenderer.invoke('alert:test', s),
  createJob: (input) => ipcRenderer.invoke('job:create', input),
  updateJob: (id, patch) => ipcRenderer.invoke('job:update', id, patch),
  importJobUrl: (id, url) => ipcRenderer.invoke('job:import-url', id, url),
  deleteJob: (id) => ipcRenderer.invoke('job:delete', id),
  evaluate: (id) => ipcRenderer.invoke('job:evaluate', id),
  generate: (id, lang, options) => ipcRenderer.invoke('job:generate', id, lang, options ?? {}),
  prepareInterview: (id, lang, notes) => ipcRenderer.invoke('job:interview', id, lang, notes),
  askJob: (id, question, options) => ipcRenderer.invoke('job:ask', id, question, options),
  cancelAsk: (id) => ipcRenderer.invoke('job:ask-cancel', id),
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
  mailSaveSettings: (patch) => ipcRenderer.invoke('mail:settings', patch),
  mailConnect: () => ipcRenderer.invoke('mail:connect'),
  mailListAppleAccounts: () => ipcRenderer.invoke('mail:apple-accounts'),
  mailAddAppleAccount: (name) => ipcRenderer.invoke('mail:apple-add', name),
  mailDisconnect: (accountId) => ipcRenderer.invoke('mail:disconnect', accountId),
  mailToggleAccount: (accountId, enabled) => ipcRenderer.invoke('mail:toggle', accountId, enabled),
  mailRunNow: () => ipcRenderer.invoke('mail:run'),
  mailApply: (matchId, jobId, status) => ipcRenderer.invoke('mail:apply', matchId, jobId, status),
  mailDismiss: (matchId) => ipcRenderer.invoke('mail:dismiss', matchId),
  mailUndo: (matchId) => ipcRenderer.invoke('mail:undo', matchId),
  mailOpen: (matchId) => ipcRenderer.invoke('mail:open', matchId),
  onMail: (cb) => {
    const handler = (_: unknown, s: MailState) => cb(s);
    ipcRenderer.on('mail', handler);
    return () => ipcRenderer.removeListener('mail', handler);
  },
  expressSaveSettings: (patch) => ipcRenderer.invoke('express:settings', patch),
  expressRunNow: () => ipcRenderer.invoke('express:run'),
  expressRetry: (id) => ipcRenderer.invoke('express:retry', id),
  expressSendNow: (id) => ipcRenderer.invoke('express:send', id),
  expressDismiss: (id) => ipcRenderer.invoke('express:dismiss', id),
  onExpress: (cb) => {
    const handler = (_: unknown, s: ExpressState) => cb(s);
    ipcRenderer.on('express', handler);
    return () => ipcRenderer.removeListener('express', handler);
  },
  applyStart: (jobId) => ipcRenderer.invoke('apply:start', jobId),
  applyContinue: (jobId, message) => ipcRenderer.invoke('apply:continue', jobId, message),
  applyStop: (jobId) => ipcRenderer.invoke('apply:stop', jobId),
  applyMarkSent: (jobId) => ipcRenderer.invoke('apply:sent', jobId),
  applyShowWindow: (jobId) => ipcRenderer.invoke('apply:show', jobId),
  applyGetSessions: () => ipcRenderer.invoke('apply:sessions'),
  onApply: (cb) => {
    const handler = (_: unknown, s: ApplySession[]) => cb(s);
    ipcRenderer.on('apply', handler);
    return () => ipcRenderer.removeListener('apply', handler);
  },
  souffleurAvailable: () => ipcRenderer.invoke('souffleur:available'),
  openSouffleur: (action, jobId) => ipcRenderer.invoke('souffleur:open', action, jobId),
  souffleurCalls: (jobId) => ipcRenderer.invoke('souffleur:calls', jobId),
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

contextBridge.exposeInMainWorld('applydesk', api);
