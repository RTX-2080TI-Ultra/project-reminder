'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/** 主进程统一返回 {ok, data} / {ok, error} */
async function invoke(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res || res.ok !== true) {
    const message = (res && res.error) || `调用 ${channel} 失败`;
    throw new Error(message);
  }
  return res.data;
}

function subscribe(channel, callback) {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('api', {
  getState: () => invoke('app:get-state'),

  saveRecord: (payload) => invoke('record:save', payload),
  deleteRecord: (id) => invoke('record:delete', id),
  setStatus: (id, status) => invoke('record:status', id, status),
  renewRecord: (id, months) => invoke('record:renew', id, months),
  acknowledge: (ids) => invoke('record:ack', ids),
  snooze: (ids, minutes) => invoke('record:snooze', ids, minutes),

  saveCategory: (payload) => invoke('category:save', payload),
  deleteCategory: (id) => invoke('category:delete', id),

  updateSettings: (patch) => invoke('settings:update', patch),
  exportData: (format) => invoke('data:export', format),
  importData: (mode) => invoke('data:import', mode),
  openDataDir: () => invoke('data:open-dir'),
  pickAttachments: () => invoke('attachment:pick'),
  openAttachment: (relPath) => invoke('attachment:open', relPath),
  testNotification: () => invoke('reminder:test'),
  refreshNow: () => invoke('app:refresh-now'),
  openManual: () => invoke('app:open-manual'),
  getChangelog: () => invoke('app:get-changelog'),

  popupAction: (payload) => ipcRenderer.send('popup:action', payload),
  popupReady: () => ipcRenderer.send('popup:ready'),

  onStateChanged: (cb) => subscribe('state:changed', cb),
  onOpenSettings: (cb) => subscribe('app:open-settings', cb),
  onFocusCategory: (cb) => subscribe('app:focus-category', cb),
  onFocusRecord: (cb) => subscribe('app:focus-record', cb),
  onDevOpen: (cb) => subscribe('dev:open', cb),
  onPopupData: (cb) => subscribe('popup:data', cb),
  onPopupSound: (cb) => subscribe('popup:sound', cb),

  platform: process.platform,
  electron: process.versions.electron,
});
