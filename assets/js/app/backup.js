// Backups of the history: one shared "make the file and download it" used by the gear menu and the History page,
// the date of the last backup, and the request to keep this site's data from being cleared automatically.
// Nothing leaves the device: the file is built from what is already in this browser.
import * as H from './history-store.js';

const LAST_KEY = 'mj.lastBackup.v1';   // when the last backup was made (milliseconds)

export function lastBackup(){
  try{ return Number(localStorage.getItem(LAST_KEY)) || 0; }catch(e){ return 0; }
}
function markBackup(){
  try{ localStorage.setItem(LAST_KEY, String(Date.now())); }catch(e){}
}

export function readSettings(){
  try{ return JSON.parse(localStorage.getItem(H.SETTINGS_KEY) || 'null'); }catch(e){ return null; }
}

// Make the backup file and hand it to the browser as a download.
// Returns { sessions, settings } (the counts), or null when there was nothing to save.
export function downloadBackup(includeSettings){
  const sessions = H.loadSessions();
  const file = H.buildExport(sessions, includeSettings ? readSettings() : null);
  if(!sessions.length && !file.settings) return null;
  const blob = new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = H.exportFileName();
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=> URL.revokeObjectURL(url), 2000);
  markBackup();
  document.dispatchEvent(new Event('mj:backup-made'));
  return { sessions: sessions.length, settings: !!file.settings };
}

// Ask the browser to keep this site's data (Safari can clear a site's data after about a week unused, unless
// it is installed or the browser agrees to this request). Safe to call often; resolves true if it is protected.
export function keepData(){
  try{
    if(navigator.storage && navigator.storage.persist){
      return navigator.storage.persisted().then(yes=> yes || navigator.storage.persist()).catch(()=> false);
    }
  }catch(e){}
  return Promise.resolve(false);
}
