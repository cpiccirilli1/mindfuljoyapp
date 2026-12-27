// Main meditation timer: session length, the tick loop, play / pause / reset.
import { $, setPlayIcon } from './dom.js';
import { bellTimeline, savedElapsed } from './calc.js';
import { settings } from './state.js';
import { fmt, announce, updateRing } from './display.js';
import { ensureAudio, stopBells, playBell, scheduleBells, cancelScheduled, audioHealthy } from './audio.js';
import { acquireWake, releaseWake } from './wake.js';
import { registerActivity, pauseOthers } from './activity.js';
import { seq, isSeq, seqTotalSeconds, segIndexAt, segProgress, segBoundaries, spokenSeg, sessionLabel, renderSeq, renderSeqIdle } from './sequence.js';
import { resetIntervals, checkIntervals, triggerPoints, skipIntervalsBefore } from './intervals.js';
import { recordSession } from './history.js';
import { showEndScreen } from './end-screen.js';

// ----- Session length menu -----
$('hideTimeToggle').addEventListener('change', e=>{
  settings.hideTime = e.target.checked;
  document.body.classList.toggle('time-hidden', e.target.checked);
});
const durationSelect = $('durationSelect');
for(let m=5; m<=60; m+=5){
  const opt = document.createElement('option');
  opt.value = m; opt.textContent = m + ' min';
  if(m===20) opt.selected = true;
  durationSelect.appendChild(opt);
}
[['sequence','Sit + walk'],['custom','Custom length']].forEach(([v,t])=>{
  const opt = document.createElement('option');
  opt.value = v; opt.textContent = t;
  durationSelect.appendChild(opt);
});
const customLenRow = $('customLenRow');
const customLenInput = $('customLenInput');
const seqEditor = $('seqEditor');
const segStatus = $('segStatus');

const timeDisplay = $('timeDisplay');
const phaseLabel = $('phaseLabel');
const playBtn = $('playBtn');
const resetBtn = $('resetBtn');

// ----- Bells booked ahead on the audio clock (see audio.js) -----
// While the audio clock carries the bells, the tick loop only vibrates and announces. If booking failed,
// or the audio has been suspended (a locked phone), the tick loop rings them itself, late if need be.
let bellsBooked = false;
let bookRun = 0;
const clockRings = () => bellsBooked && audioHealthy();

// Every bell still to come, as clock times in milliseconds.
function bellEvents(){
  return bellTimeline({
    phase, phaseStart: phaseStartTimestamp, phaseTotal, total: totalSeconds, now: Date.now(),
    intervals: triggerPoints(totalSeconds),
    boundaries: isSeq() ? segBoundaries() : []
  });
}
function bookBells(){
  const mine = ++bookRun;
  bellsBooked = false;
  if(!isRunning){ cancelScheduled(); return; }
  scheduleBells(bellEvents()).then(ok=>{ if(mine === bookRun) bellsBooked = ok; }).catch(()=>{});
}
function unbookBells(){ bookRun++; bellsBooked = false; cancelScheduled(); }

// ----- State -----
let totalSeconds = Number(durationSelect.value) * 60;
let phase = 'idle'; // idle | prep | session
let phaseTotal = totalSeconds;
let phaseStartTimestamp = null;
let phasePausedElapsed = 0;
let isRunning = false;
let tickHandle = null;

$('prepSelect').addEventListener('change', e=>{ settings.prepSeconds = Number(e.target.value); });

export const isIdle = () => phase === 'idle';

// ----- Remember the session, in case the app is closed or killed mid-sit -----
// Written when a session starts, pauses or resumes; removed when it ends or is reset. On the next visit
// resume.js offers to carry on (see peekSession / resumeSession below).
const SESSION_KEY = 'mj.session.v1';
function saveSession(){
  try{
    if(phase !== 'session'){ localStorage.removeItem(SESSION_KEY); return; }
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      kind: isSeq() ? 'seq' : 'timer', dur: durationSelect.value, custom: customLenInput.value,
      total: totalSeconds, running: isRunning,
      start: phaseStartTimestamp,          // clock time (ms) at which the session was at zero seconds
      elapsed: phasePausedElapsed,         // seconds sat so far, used while paused
      savedAt: Date.now()
    }));
  }catch(e){}
}
function clearSession(){ try{ localStorage.removeItem(SESSION_KEY); }catch(e){} }

// The saved session, if one is still worth offering: { running, remaining, rec }. Otherwise null.
export function peekSession(){
  let rec = null;
  try{ rec = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); }catch(e){ rec = null; }
  if(!rec || typeof rec !== 'object' || !(rec.total > 0)){ return null; }
  const elapsed = savedElapsed(rec, Date.now());
  const remaining = rec.total - elapsed;
  // finished while the app was closed, or left paused for over 12 hours: nothing to resume
  if(!(elapsed >= 0) || remaining <= 1 || (!rec.running && Date.now() - (rec.savedAt || 0) > 12*3600*1000)){ clearSession(); return null; }
  return { running: !!rec.running, remaining, rec };
}
export function discardSession(){ clearSession(); }

// Carry on from a saved session, as if the app had never closed. Returns false if it can't be restored.
export function resumeSession(rec){
  if(phase !== 'idle') return false;
  const opt = [].some.call(durationSelect.options, o=> o.value === String(rec.dur));
  if(!opt) { clearSession(); return false; }
  durationSelect.value = rec.dur;
  if(rec.dur === 'custom') customLenInput.value = rec.custom;
  syncLengthUI();
  readLength();
  if(isSeq() && seqTotalSeconds() !== rec.total){ clearSession(); return false; }
  totalSeconds = rec.total;
  const elapsed = savedElapsed(rec, Date.now());
  if(elapsed >= totalSeconds){ clearSession(); return false; }
  phase = 'session';
  phaseTotal = totalSeconds;
  phasePausedElapsed = elapsed;
  resetIntervals();
  skipIntervalsBefore(elapsed, totalSeconds);   // bells already past stay silent
  seq.lastSeg = isSeq() ? segIndexAt(elapsed) : 0;
  renderSession(elapsed);
  play();   // the "resume from pause" path: carries on from phasePausedElapsed
  return true;
}

function render(remaining){
  timeDisplay.textContent = fmt(remaining);
  // the get-ready countdown only counts down the clock; the ring stays full until the session itself begins
  updateRing(phase === 'prep' ? phaseTotal : remaining, phaseTotal);
}

// ----- Timer control -----
function readLength(){
  const v = durationSelect.value;
  if(v === 'sequence'){ totalSeconds = seqTotalSeconds(); return; }
  if(v === 'custom'){
    let m = Math.round(Number(customLenInput.value));
    if(!m || m < 1) m = 1;
    if(m > 240) m = 240;
    totalSeconds = m*60;
  } else {
    totalSeconds = Number(v)*60;
  }
}
function renderIdle(){
  phaseTotal = totalSeconds;
  render(totalSeconds);
  if(isSeq()) renderSeqIdle();
}
function renderSession(elapsed){
  if(isSeq()){
    renderSeq(elapsed);
  } else {
    render(phaseTotal - elapsed);
  }
}
// Re-read the chosen length and show it (only while the timer is idle).
export function setDuration(){
  readLength();
  phasePausedElapsed = 0;
  resetIntervals();
  renderIdle();
  phaseLabel.textContent = 'Ready';
}
function setLengthLocked(b){ durationSelect.disabled = b; customLenInput.disabled = b; seqEditor.disabled = b; }

function stopTick(){
  if(tickHandle){ clearInterval(tickHandle); tickHandle = null; }
  if(ringFrameId !== null){ cancelAnimationFrame(ringFrameId); ringFrameId = null; }
}

// The ring is drawn on every screen frame, so it sweeps smoothly. (The clock text and the bells run on the
// 200 ms tick above; they only need to be right to the second.) Frames only run while a session is running
// and the page is visible; the browser pauses them in a hidden tab, and the next frame catches up.
let ringFrameId = null;
function drawRing(){
  const elapsed = Math.max(0, (Date.now() - phaseStartTimestamp)/1000);
  if(phase === 'session' && isSeq()){
    const sp = segProgress(elapsed);
    updateRing(sp.remaining, sp.total);
  } else if(phase === 'prep'){
    updateRing(phaseTotal, phaseTotal);   // stays full during the get-ready countdown
  } else {
    updateRing(Math.max(0, phaseTotal - elapsed), phaseTotal);
  }
}
function ringFrame(){
  ringFrameId = null;
  if(!isRunning) return;
  drawRing();
  ringFrameId = requestAnimationFrame(ringFrame);
}
function startRing(){
  if(ringFrameId === null) ringFrameId = requestAnimationFrame(ringFrame);
}

// The tick loop runs 5 times a second, but the clock only changes once a second: redraw only when it does.
// (Set to null wherever the screen is changed by something else, so the next tick draws.)
let drawnKey = null;

function tick(){
  const elapsed = (Date.now() - phaseStartTimestamp)/1000;
  const remaining = phaseTotal - elapsed;
  if(remaining <= 0){
    if(phase === 'prep'){ beginSession(); return; }
    render(0);
    finish();
    return;
  }
  const key = phase + Math.round(remaining);
  const redraw = key !== drawnKey;
  drawnKey = key;
  if(phase === 'prep'){ if(redraw) render(remaining); }
  else {
    if(redraw) render(remaining);
    if(isSeq()){
      if(redraw) renderSeq(elapsed);
      const idx = segIndexAt(elapsed);
      if(idx > seq.lastSeg){
        seq.lastSeg = idx;
        playBell('segment', clockRings());
        announce(spokenSeg(idx));
      }
    }
    checkIntervals(elapsed, totalSeconds, clockRings());
  }
}

function beginSession(){
  drawnKey = null;
  const prepEnd = Math.min(Date.now(), phaseStartTimestamp + phaseTotal*1000);
  phase = 'session';
  phaseTotal = totalSeconds;
  phasePausedElapsed = 0;
  phaseStartTimestamp = prepEnd;   // exactly when the countdown finished, which is when the start bell was booked
  resetIntervals();
  seq.lastSeg = 0;
  playBell('start', clockRings());
  phaseLabel.textContent = sessionLabel(0);
  announce(isSeq() ? 'Session started. ' + spokenSeg(0) : 'Session started');
  renderSession(0);
  saveSession();
}

// The Play button's name (for screen readers) and its tooltip change with the state.
function setPlayLabel(name){
  playBtn.setAttribute('aria-label', name);
  playBtn.dataset.tip = name + ' (Space)';
}

function play(){
  drawnKey = null;
  pauseOthers('main');
  ensureAudio();
  acquireWake();
  if(phase === 'idle') readLength();
  setLengthLocked(true);
  setPlayIcon(playBtn, true);
  setPlayLabel('Pause');
  isRunning = true;

  if(phase === 'idle'){
    if(settings.prepSeconds > 0){
      phase = 'prep';
      phaseTotal = settings.prepSeconds;
      phaseLabel.textContent = 'Starting in';
      announce('Starting in ' + settings.prepSeconds + ' seconds');
    } else {
      phase = 'session';
      phaseTotal = totalSeconds;
      resetIntervals();
      seq.lastSeg = 0;
      playBell('start');
      phaseLabel.textContent = sessionLabel(0);
      announce(isSeq() ? 'Session started. ' + spokenSeg(0) : 'Session started');
      renderSession(0);
    }
    phaseStartTimestamp = Date.now();
  } else {
    // resuming from pause, mid-prep or mid-session
    phaseStartTimestamp = Date.now() - phasePausedElapsed*1000;
    phaseLabel.textContent = phase === 'prep' ? 'Starting in' : sessionLabel(phasePausedElapsed);
    announce('Resumed');
  }
  tickHandle = setInterval(tick, 200);
  startRing();
  bookBells();
  saveSession();
}

function pause(){
  releaseWake();
  isRunning = false;
  unbookBells();
  phasePausedElapsed = (Date.now() - phaseStartTimestamp)/1000;
  stopTick();
  setPlayIcon(playBtn, false);
  setPlayLabel('Resume');
  phaseLabel.textContent = 'Paused';
  announce('Paused');
  saveSession();
}

function finish(){
  drawnKey = null;
  clearSession();
  releaseWake();
  isRunning = false;
  stopTick();
  const viaClock = clockRings();
  bellsBooked = false; bookRun++;   // the end bell is already booked: let it ring out
  playBell('end', viaClock);
  setPlayIcon(playBtn, false);
  setPlayLabel('Start');
  phaseLabel.textContent = 'Complete';
  announce('Session complete');
  recordSession(isSeq() ? 'seq' : 'timer', totalSeconds);
  showEndScreen(isSeq() ? 'seq' : 'timer', totalSeconds);
  phase = 'idle';
  phaseTotal = totalSeconds;
  phasePausedElapsed = 0;
  setLengthLocked(false);
  if(isSeq()) renderSeqIdle();
}

export function reset(){
  drawnKey = null;
  // Ending a session early still counts for the time actually sat (history ignores anything under a minute).
  if(phase === 'session'){
    const elapsed = isRunning ? (Date.now() - phaseStartTimestamp)/1000 : phasePausedElapsed;
    recordSession(isSeq() ? 'seq' : 'timer', Math.min(elapsed, totalSeconds));
  }
  clearSession();
  releaseWake();
  stopBells();
  bellsBooked = false; bookRun++;
  isRunning = false;
  stopTick();
  phase = 'idle';
  phasePausedElapsed = 0;
  resetIntervals();
  seq.lastSeg = 0;
  readLength();
  renderIdle();
  setPlayIcon(playBtn, false);
  setPlayLabel('Start');
  phaseLabel.textContent = 'Ready';
  announce('Timer reset');
  setLengthLocked(false);
}

// Space bar and the play button both use this.
export function toggle(){ isRunning ? pause() : play(); }

// Show or hide the custom-length box and the sit + walk editor to match the chosen length.
export function syncLengthUI(){
  customLenRow.hidden = durationSelect.value !== 'custom';
  seqEditor.hidden = !isSeq();
  segStatus.hidden = !isSeq();
}

// Re-book the bells when the audio clock may have drifted from the real clock (the app came back to the
// front) or when a bell setting changes while a session is running.
document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState === 'visible' && isRunning) bookBells(); });
['change','click'].forEach(t=> $('panel').addEventListener(t, ()=>{ if(isRunning) setTimeout(bookBells, 0); }));

registerActivity('main', { isRunning: ()=> isRunning, pause: ()=>{ if(isRunning) pause(); } });

playBtn.addEventListener('click', toggle);
resetBtn.addEventListener('click', reset);
durationSelect.addEventListener('change', ()=>{ syncLengthUI(); if(phase==='idle') setDuration(); });
['input','change'].forEach(t=> customLenInput.addEventListener(t, ()=>{ if(phase==='idle' && durationSelect.value==='custom') setDuration(); }));

render(totalSeconds);
