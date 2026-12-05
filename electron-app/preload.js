const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Sauvegarde / chargement JSON
  // [DIV-2] opts facultatif ({voulu:'…'} après un geste voulu confirmé) ; saveJSON(jsonString) reste valide
  saveJSON: (jsonString, opts) => ipcRenderer.invoke('save-json', jsonString, opts),
  loadJSON: () => ipcRenderer.invoke('load-json'),
  getAutosavePath: () => ipcRenderer.invoke('get-autosave-path'),
  // Snapshot horodaté avant un import (filet distinct du backup quotidien)
  backupNow: () => ipcRenderer.invoke('backup-now'),
  // Liste / lecture des backups (UI de restauration)
  backupList: () => ipcRenderer.invoke('backup-list'),
  backupRead: (fileName) => ipcRenderer.invoke('backup-read', fileName),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  detectCloudFolders: () => ipcRenderer.invoke('detect-cloud-folders'),
  setAutoSaveFolder: (folderPath) => ipcRenderer.invoke('set-autosave-folder', folderPath),
  getAutoSaveFolder: () => ipcRenderer.invoke('get-autosave-folder'),
  // Machine fingerprint (anti-abus essai gratuit)
  getMachineId: () => ipcRenderer.invoke('get-machine-id'),
  // Google Calendar
  gcalStatus: () => ipcRenderer.invoke('gcal-status'),
  gcalConnect: () => ipcRenderer.invoke('gcal-connect'),
  gcalDisconnect: () => ipcRenderer.invoke('gcal-disconnect'),
  gcalCreateEvent: (payload) => ipcRenderer.invoke('gcal-create-event', payload),
  gcalUpdateEvent: (payload) => ipcRenderer.invoke('gcal-update-event', payload),
  gcalDeleteEvent: (payload) => ipcRenderer.invoke('gcal-delete-event', payload),
  // Outlook Calendar (Microsoft Graph, Étape 21)
  outlookStatus: () => ipcRenderer.invoke('outlook-status'),
  outlookConnect: () => ipcRenderer.invoke('outlook-connect'),
  outlookDisconnect: () => ipcRenderer.invoke('outlook-disconnect'),
  outlookCreateEvent: (payload) => ipcRenderer.invoke('outlook-create-event', payload),
  outlookUpdateEvent: (payload) => ipcRenderer.invoke('outlook-update-event', payload),
  outlookDeleteEvent: (payload) => ipcRenderer.invoke('outlook-delete-event', payload),
  // Version + mises à jour
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  onUpdateStatus: (callback) => {
    ipcRenderer.on('update-status', (event, payload) => callback(payload));
  },
  // Étape 22 — ouvrir URL externe (mailto:, https:, etc.) via shell.openExternal
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  // Étape 25 — Pièces jointes (fichiers sur disque dans le dossier de sauvegarde)
  attachmentSave: (propertyId, fileName, base64) => ipcRenderer.invoke('attachment-save', { propertyId, fileName, base64 }),
  attachmentOpen: (propertyId, fileName) => ipcRenderer.invoke('attachment-open', { propertyId, fileName }),
  attachmentDelete: (propertyId, fileName) => ipcRenderer.invoke('attachment-delete', { propertyId, fileName }),
  attachmentDeleteProperty: (propertyId) => ipcRenderer.invoke('attachment-delete-property', { propertyId }),
  attachmentOpenFolder: (propertyId) => ipcRenderer.invoke('attachment-open-folder', { propertyId }),
  emailCreateEml: (payload) => ipcRenderer.invoke('email-create-eml', payload),
  // [I-1] Import depuis un autre logiciel — lecture seule, tout reste sur le poste
  importPickFile: () => ipcRenderer.invoke('import-pick-file'),
  importReadSheet: (path, sheet) => ipcRenderer.invoke('import-read-sheet', { path, sheet }),
  // Étape 32 — Sync 2 postes : journaux par appareil dans <dossier sauvegarde>/TRI-ANGLE-sync
  syncAppend: (fileName, text) => ipcRenderer.invoke('sync-append', { fileName, text }),
  syncList: () => ipcRenderer.invoke('sync-list'),
  syncRead: (fileName, fromByte) => ipcRenderer.invoke('sync-read', { fileName, fromByte }),
  syncRewrite: (fileName, text) => ipcRenderer.invoke('sync-rewrite', { fileName, text }),
  // Étape 33 — Collaboration entre courtiers : journaux dans un dossier-canal partagé
  collabPickFolder: () => ipcRenderer.invoke('collab-pick-folder'),
  collabAppend: (dir, fileName, text) => ipcRenderer.invoke('collab-append', { dir, fileName, text }),
  collabList: (dir) => ipcRenderer.invoke('collab-list', { dir }),
  collabRead: (dir, fileName, fromByte) => ipcRenderer.invoke('collab-read', { dir, fileName, fromByte }),
  // Platform/arch infos (pour adapter le comportement Mac vs Windows)
  platform: process.platform, // 'darwin' (Mac), 'win32' (Windows), 'linux'
  arch: process.arch,         // 'x64' (Intel) ou 'arm64' (Apple Silicon)
  isElectron: true
});
