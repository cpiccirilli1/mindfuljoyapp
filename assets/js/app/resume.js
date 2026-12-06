// "Session in progress" bar: if the app was closed or killed mid-sit, offer to carry on where it left off.
// The saving itself lives in timer.js (saveSession); this file only shows the offer.
import { $ } from './dom.js';
import { fmt } from './display.js';
import { peekSession, resumeSession, discardSession } from './timer.js';

const bar = $('resumeBar');
const msg = $('resumeMsg');
let found = peekSession();
let ticker = null;

function hide(){
  bar.hidden = true;
  if(ticker){ clearInterval(ticker); ticker = null; }
}
function show(){
  if(!found) return;
  const left = found.rec.running
    ? found.rec.total - (Date.now() - found.rec.start)/1000
    : found.remaining;
  if(left <= 1){ discardSession(); found = null; hide(); return; }
  msg.textContent = (found.running ? 'Session in progress, ' : 'Paused session, ') + fmt(left) + ' left.';
  bar.hidden = false;
}

if(found){
  show();
  ticker = setInterval(show, 1000);
  $('resumeGo').addEventListener('click', ()=>{
    const rec = found.rec;
    found = null; hide();
    resumeSession(rec);
  });
  $('resumeNo').addEventListener('click', ()=>{
    discardSession(); found = null; hide();
  });
  // starting a fresh session by hand replaces the old one
  $('playBtn').addEventListener('click', ()=>{ found = null; hide(); });
}
