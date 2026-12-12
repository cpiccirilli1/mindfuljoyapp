// End-of-session screen: a short thank-you with today's total and streak, shown when a session runs to its end
// (not when it is reset). A gentle Ko-fi note appears at most once a day.
import { $ } from './dom.js';
import * as H from './history-store.js';

const overlay = $('doneOverlay');
const KOFI_KEY = 'mj.kofiNote.v1';          // the day (YYYY-MM-DD) the Ko-fi note was last shown
const KIND_TEXT = { timer: 'of meditation', seq: 'of sitting and walking' };
let opener = null;

function plural(n, word){ return n + ' ' + word + (n === 1 ? '' : 's'); }

// "20 minutes", "1 hour 5 minutes"
function words(seconds){
  const m = Math.max(1, Math.round(seconds / 60));
  if(m < 60) return plural(m, 'minute');
  const h = Math.floor(m / 60), r = m % 60;
  return plural(h, 'hour') + (r ? ' ' + plural(r, 'minute') : '');
}

function kofiDue(now){
  const today = H.keyOf(now);
  try{
    if(localStorage.getItem(KOFI_KEY) === today) return false;
    localStorage.setItem(KOFI_KEY, today);
  }catch(e){ return false; }   // storage blocked: never nag
  return true;
}

export function showEndScreen(kind, seconds){
  const now = new Date();
  const sum = H.todaySummary(H.loadSessions(), now);
  $('doneLine').textContent = words(seconds) + ' ' + (KIND_TEXT[kind] || 'of practice') + '. Thank you for taking the time.';
  const bits = [];
  if(sum.todaySeconds >= H.MIN_SESSION_SECONDS) bits.push('Today: ' + words(sum.todaySeconds));
  if(sum.streak > 0) bits.push('Streak: ' + plural(sum.streak, 'day'));
  $('doneStats').textContent = bits.join('  \u00b7  ');
  $('doneStats').hidden = !bits.length;
  $('doneKofi').hidden = !kofiDue(now);
  opener = document.activeElement;
  overlay.hidden = false;
  $('doneClose').focus();
}

function hide(){
  overlay.hidden = true;
  if(opener && opener.focus && document.contains(opener)) opener.focus();
  opener = null;
}

$('doneClose').addEventListener('click', hide);
$('doneReflect').addEventListener('click', ()=>{ hide(); const b = $('tabBtnReflect'); if(b) b.click(); });
overlay.addEventListener('click', e=>{ if(e.target === overlay) hide(); });
document.addEventListener('keydown', e=>{
  if(overlay.hidden) return;
  if(e.key === 'Escape'){ e.preventDefault(); hide(); return; }
  if(e.key === 'Tab'){   // keep focus inside the card while it is open
    const f = [...overlay.querySelectorAll('button, a[href]')].filter(x=> !x.closest('[hidden]'));
    const first = f[0], last = f[f.length - 1];
    if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
    else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
  }
});
