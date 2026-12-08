// Remembers settings on this device only (localStorage), and restores them when the page opens.
// Loaded last on purpose: restoring a value "changes" each control, and every other file
// must already be listening for those changes.
import { $ } from './dom.js';
import { settings, store } from './state.js';
import { seq, cleanSegments } from './sequence.js';
import { getCustomTimes, setCustomTimes, setMode } from './intervals.js';
import { syncLengthUI, setDuration, isIdle } from './timer.js';
import { renderSegments } from './sequence-editor.js';
import { SCHEMA } from './settings-schema.js';

const STORE_KEY = 'still.settings.v1';

function saveSettings(){
  if(!store.ready) return;
  try{
    const out = {};
    SCHEMA.forEach(f=>{
      if(!f.special){ const e = $(f.id); out[f.key] = e.type === 'checkbox' ? e.checked : e.value; }
    });
    out.mode = settings.mode;
    out.customTimes = getCustomTimes();
    out.segments = seq.segments;
    localStorage.setItem(STORE_KEY, JSON.stringify(out));
  }catch(e){}
}

// Put a saved value back into a control and tell the rest of the page it changed.
function setVal(id, v){
  const e = $(id);
  if(!e || v === undefined || v === null) return;
  if(e.type === 'checkbox'){ e.checked = !!v; }
  else {
    if(e.tagName === 'SELECT' && ![].some.call(e.options, o=> String(o.value) === String(v))) return;
    e.value = v;
  }
  if(e.type === 'range') e.dispatchEvent(new Event('input', {bubbles:true}));
  e.dispatchEvent(new Event('change', {bubbles:true}));
}
function loadSettings(){
  let d = null;
  try{ d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); }catch(e){ d = null; }
  if(d && typeof d === 'object'){
    SCHEMA.forEach(f=>{
      if(!f.special){ setVal(f.id, d[f.key]); return; }
      if(f.key === 'customTimes' && Array.isArray(d.customTimes)){
        setCustomTimes(d.customTimes.map(Number).filter(n=> n>=1 && n<=59));
      } else if(f.key === 'mode' && (d.mode === 'regular' || d.mode === 'custom')){
        setMode(d.mode);
      } else if(f.key === 'segments'){
        const saved = cleanSegments(d.segments);
        if(saved){ seq.segments = saved; renderSegments(); }
      }
    });
  }
  syncLengthUI();
  if(isIdle()) setDuration();
  store.ready = true;
}
loadSettings();
// Saving rewrites about 30 fields, and every click, tap and slider movement asks for it. So wait until things
// go quiet for 300 ms and save once. The page saves straight away if it is hidden or closed first.
let saveTimer = null;
function saveSoon(){ clearTimeout(saveTimer); saveTimer = setTimeout(()=>{ saveTimer = null; saveSettings(); }, 300); }
function saveNow(){ if(saveTimer === null) return; clearTimeout(saveTimer); saveTimer = null; saveSettings(); }
['change','input','click'].forEach(t=> document.addEventListener(t, saveSoon));
document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState === 'hidden') saveNow(); });
window.addEventListener('pagehide', saveNow);
