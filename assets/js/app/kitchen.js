// Kitchen Timer (More menu): up to four countdowns at once, each with a name, and an alarm that keeps ringing until
// it is stopped. The timers are saved on this device, so a closed or killed app still knows what was cooking.
//
// The arithmetic and the cleaning of saved data are in calc.js (tested). This file draws the cards and rings the alarm.
// Timers are not paused by the other timers: you can sit while the pasta boils.
import { $ } from './dom.js';
import { announce } from './display.js';
import { fmtClock, parseHMS, kitchenLeft, cleanKitchen, KITCHEN_MAX_TIMERS, KITCHEN_MAX_PRESETS } from './calc.js';
import { ensureAudio, playKitchenAlarm, stopKitchenAlarm, VIBRATE_OK } from './audio.js';
import { settings } from './state.js';
import { registerActivity, maybeRelease, updateLive } from './activity.js';
import { acquireWake } from './wake.js';

const KEY = 'mj.kitchen.v1';
const RING_LIMIT_MS = 3 * 60 * 1000;      // the alarm gives up after three minutes; the card stays on "Done"
const REPEAT_GAP_MS = 900;                // quiet between one burst of the alarm and the next

const el = {
  h: $('ktH'), m: $('ktM'), s: $('ktS'), label: $('ktLabel'), start: $('ktStart'), save: $('ktSave'),
  chips: $('ktChips'), presets: $('ktPresets'), presetsWrap: $('ktPresetsWrap'), list: $('ktList'),
  empty: $('ktEmpty'), alarm: $('ktAlarm'), hint: $('ktHint'), test: $('ktTest')
};

let timers = [], presets = [], alarmStyle = 'classic';
let tickHandle = null, alarmTimer = null, ringSince = 0, nextId = 1;
const baseTitle = document.title;

// ----- Saving -----
function load(){
  let raw = null;
  try{ raw = JSON.parse(localStorage.getItem(KEY) || 'null'); }catch(e){ raw = null; }
  const c = cleanKitchen(raw, Date.now());
  timers = c.timers; presets = c.presets; alarmStyle = c.alarm;
  nextId = timers.reduce((n, t)=> Math.max(n, parseInt(String(t.id).replace(/\D/g, ''), 10) || 0), 0) + 1;
}
function save(){
  try{ localStorage.setItem(KEY, JSON.stringify({ timers, presets, alarm: alarmStyle })); }catch(e){}
}

// ----- Helpers -----
const anyRunning = () => timers.some(t=> t.state === 'running');
const anyRinging = () => timers.some(t=> t.state === 'ringing');
const nameOf = t => t.label || 'Timer';
function clockTime(ms){
  try{ return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }catch(e){ return ''; }
}
function describe(total){
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return [h ? h + ' h' : '', m ? m + ' min' : '', s ? s + ' s' : ''].filter(Boolean).join(' ');
}

// ----- Alarm -----
function vibrate(){
  if(!settings.vibrate || !VIBRATE_OK) return;
  try{ navigator.vibrate([300, 150, 300, 150, 300]); }catch(e){}
}
function ringOnce(){
  if(!anyRinging() || Date.now() - ringSince > RING_LIMIT_MS){ stopAlarm(); return; }
  const len = playKitchenAlarm(alarmStyle);
  vibrate();
  alarmTimer = setTimeout(ringOnce, (len + REPEAT_GAP_MS / 1000) * 1000);
}
function startAlarm(){
  if(alarmTimer !== null) return;
  ringSince = Date.now();
  ringOnce();
}
function stopAlarm(){
  if(alarmTimer !== null){ clearTimeout(alarmTimer); alarmTimer = null; }
  stopKitchenAlarm();
  if(navigator.vibrate){ try{ navigator.vibrate(0); }catch(e){} }
}

// ----- Timers -----
function addTimer(label, total){
  if(timers.length >= KITCHEN_MAX_TIMERS || total < 1) return false;
  ensureAudio();   // this tap unlocks the alarm sound for later
  timers.push({ id: 'k' + (nextId++), label, total, state: 'running', endAt: Date.now() + total * 1000, left: total });
  acquireWake();
  announce(nameOf(timers[timers.length - 1]) + ' started for ' + describe(total));
  changed();
  return true;
}
function find(id){ return timers.find(t=> t.id === id); }

function act(id, what){
  const t = find(id); if(!t) return;
  const now = Date.now();
  if(what === 'pause' && t.state === 'running'){
    t.left = Math.max(1, kitchenLeft(t, now)); t.state = 'paused'; announce(nameOf(t) + ' paused');
  } else if((what === 'resume' || what === 'start') && (t.state === 'paused' || t.state === 'idle')){
    ensureAudio(); t.state = 'running'; t.endAt = now + t.left * 1000; acquireWake(); announce(nameOf(t) + ' running');
  } else if(what === 'plus'){
    if(t.state === 'running'){ t.endAt += 60000; t.total += 60; }
    else if(t.state === 'paused' || t.state === 'idle'){ t.left += 60; t.total = Math.max(t.total, Math.ceil(t.left)); }
    else { ensureAudio(); t.state = 'running'; t.total = 60; t.left = 60; t.endAt = now + 60000; acquireWake(); }   // ringing or done: one more minute
    announce(nameOf(t) + ' plus one minute');
  } else if(what === 'reset'){
    t.state = 'idle'; t.left = t.total; announce(nameOf(t) + ' reset');
  } else if(what === 'stop' && t.state === 'ringing'){
    t.state = 'done'; announce(nameOf(t) + ' stopped');
  } else if(what === 'again' && t.state === 'done'){
    ensureAudio(); t.state = 'running'; t.left = t.total; t.endAt = now + t.total * 1000; acquireWake(); announce(nameOf(t) + ' started again');
  } else if(what === 'remove'){
    timers = timers.filter(x=> x !== t); announce(nameOf(t) + ' removed');
  }
  changed();
}

// One place that runs after any change: save, redraw, and keep the clock, alarm and screen lock in step.
function changed(){
  save();
  render();
  syncLoop();
}
function syncLoop(){
  if(anyRunning() && tickHandle === null) tickHandle = setInterval(tick, 250);
  if(!anyRunning() && tickHandle !== null){ clearInterval(tickHandle); tickHandle = null; }
  if(anyRinging()) startAlarm(); else stopAlarm();
  if(!anyRunning() && !anyRinging()) maybeRelease();
  updateLive();
  updateTitle();
}

function tick(){
  const now = Date.now();
  let ended = false;
  timers.forEach(t=>{
    if(t.state === 'running' && now >= t.endAt){
      t.state = 'ringing'; t.left = 0; ended = true;
      announce(nameOf(t) + ' is done');
    }
  });
  if(ended){ save(); render(); syncLoop(); }
  else { paintTimes(now); updateTitle(); }
}

// ----- Tab title: the nearest countdown, so it can be seen from another tab -----
function updateTitle(){
  const now = Date.now();
  const ringing = timers.filter(t=> t.state === 'ringing');
  let text = '';
  if(ringing.length){
    text = '⏰ ' + nameOf(ringing[0]) + ' is done';
  } else {
    const running = timers.filter(t=> t.state === 'running').sort((a, b)=> a.endAt - b.endAt);
    if(running.length) text = fmtClock(Math.ceil(kitchenLeft(running[0], now))) + ' ' + nameOf(running[0]);
  }
  document.title = text ? text + ' · ' + baseTitle : baseTitle;
}

// ----- Drawing -----
function button(text, cls, onClick, label){
  const b = document.createElement('button');
  b.type = 'button'; b.className = cls; b.textContent = text;
  if(label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

function render(){
  el.list.textContent = '';
  el.empty.hidden = timers.length > 0;
  timers.forEach(t=>{
    const card = document.createElement('li');
    card.className = 'kt-card kt-' + t.state;
    card.dataset.id = t.id;
    card.setAttribute('aria-label', nameOf(t));

    const head = document.createElement('div'); head.className = 'kt-head';
    const name = document.createElement('span'); name.className = 'kt-name'; name.textContent = nameOf(t);
    const x = button('×', 'kt-x', ()=> act(t.id, 'remove'), 'Remove ' + nameOf(t));
    head.append(name, x);

    const time = document.createElement('div'); time.className = 'kt-time'; time.dataset.role = 'time';
    const bar = document.createElement('div'); bar.className = 'kt-bar'; bar.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('div'); fill.className = 'kt-fill'; fill.dataset.role = 'fill'; bar.append(fill);
    const sub = document.createElement('div'); sub.className = 'kt-sub';

    const row = document.createElement('div'); row.className = 'kt-btns';
    const n = nameOf(t);
    if(t.state === 'running') row.append(button('Pause', 'kt-main', ()=> act(t.id, 'pause'), 'Pause ' + n));
    else if(t.state === 'paused') row.append(button('Resume', 'kt-main', ()=> act(t.id, 'resume'), 'Resume ' + n));
    else if(t.state === 'idle') row.append(button('Start', 'kt-main', ()=> act(t.id, 'start'), 'Start ' + n));
    else if(t.state === 'ringing') row.append(button('Stop', 'kt-main kt-stop', ()=> act(t.id, 'stop'), 'Stop alarm for ' + n));
    else row.append(button('Again', 'kt-main', ()=> act(t.id, 'again'), 'Start ' + n + ' again'));
    row.append(button('+1 min', 'kt-sec', ()=> act(t.id, 'plus'), 'Add one minute to ' + n));
    if(t.state === 'running' || t.state === 'paused') row.append(button('Reset', 'kt-sec', ()=> act(t.id, 'reset'), 'Reset ' + n));

    card.append(head, time, bar, sub, row);
    el.list.append(card);
  });
  el.start.disabled = timers.length >= KITCHEN_MAX_TIMERS;
  el.hint.textContent = timers.length >= KITCHEN_MAX_TIMERS ? 'Four timers are running. Remove one to add another.' : '';
  renderPresets();
  paintTimes(Date.now());
}

// The numbers and bars change every second; the buttons only change when something is pressed.
function paintTimes(now){
  timers.forEach(t=>{
    const card = el.list.querySelector('[data-id="' + t.id + '"]'); if(!card) return;
    const left = kitchenLeft(t, now);
    const shown = t.state === 'ringing' || t.state === 'done' ? 0 : Math.ceil(left);
    const time = card.querySelector('[data-role="time"]');
    const text = fmtClock(shown);
    if(time.textContent !== text) time.textContent = text;
    card.querySelector('[data-role="fill"]').style.width = (t.total ? Math.max(0, Math.min(1, left / t.total)) * 100 : 0) + '%';
    const sub = card.querySelector('.kt-sub');
    const msg = t.state === 'ringing' ? 'Time is up!'
      : t.state === 'done' ? 'Finished' + (t.endAt ? ' at ' + clockTime(t.endAt) : '')
      : t.state === 'running' ? 'Ready at ' + clockTime(t.endAt)
      : t.state === 'paused' ? 'Paused' : describe(t.total);
    if(sub.textContent !== msg) sub.textContent = msg;
  });
}

function renderPresets(){
  el.presets.textContent = '';
  el.presetsWrap.hidden = presets.length === 0;
  presets.forEach((p, i)=>{
    const li = document.createElement('li'); li.className = 'kt-preset';
    const go = button((p.label ? p.label + ' ' : '') + fmtClock(p.total), 'kt-preset-go', ()=>{ addTimer(p.label, p.total); }, 'Start ' + (p.label || 'timer') + ' for ' + describe(p.total));
    const del = button('×', 'kt-preset-x', ()=>{ presets.splice(i, 1); save(); renderPresets(); }, 'Delete saved timer ' + (p.label || describe(p.total)));
    li.append(go, del); el.presets.append(li);
  });
}

// ----- The form: quick-set chips, label, Start, Save -----
function formSeconds(){ return parseHMS(el.h.value, el.m.value, el.s.value); }
function setForm(total){
  el.h.value = Math.floor(total / 3600) || '';
  el.m.value = Math.floor((total % 3600) / 60) || '';
  el.s.value = total % 60 || '';
}
el.chips.addEventListener('click', e=>{
  const b = e.target.closest('[data-sec]'); if(!b) return;
  setForm(Number(b.dataset.sec));
  el.start.focus({ preventScroll: true });
});
el.start.addEventListener('click', ()=>{
  const total = formSeconds();
  if(total < 1){ el.hint.textContent = 'Set a time first, or tap one of the quick buttons.'; return; }
  if(addTimer(el.label.value.replace(/\s+/g, ' ').trim().slice(0, 24), total)){ el.label.value = ''; }
});
el.save.addEventListener('click', ()=>{
  const total = formSeconds();
  if(total < 1){ el.hint.textContent = 'Set a time first, then save it.'; return; }
  if(presets.length >= KITCHEN_MAX_PRESETS){ el.hint.textContent = 'You can keep ' + KITCHEN_MAX_PRESETS + ' saved timers. Delete one first.'; return; }
  presets.push({ label: el.label.value.replace(/\s+/g, ' ').trim().slice(0, 24), total });
  save(); renderPresets();
  el.hint.textContent = 'Saved. Tap it any time to start it.';
});
[el.h, el.m, el.s, el.label].forEach(i=> i.addEventListener('keydown', e=>{ if(e.key === 'Enter'){ e.preventDefault(); el.start.click(); } }));

el.alarm.addEventListener('change', ()=>{ alarmStyle = el.alarm.value; save(); });
el.test.addEventListener('click', ()=>{ stopKitchenAlarm(); ensureAudio(); playKitchenAlarm(alarmStyle); });

// A timer's time is on the clock, so coming back to the tab just redraws it (and rings if one ran out meanwhile).
document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState === 'visible') tick(); });

// Part of the shared "something is running" registry, so the screen stays awake and the More button shows its dot.
// Nothing else pauses a kitchen timer, so pause() does nothing.
registerActivity('kitchen', { isRunning: ()=> anyRunning() || anyRinging(), pause: ()=>{}, more: true });

load();
el.alarm.value = alarmStyle;
render();
// A timer that was running before a reload carries on; one that finished while the page was closed shows as Done.
if(anyRunning()) acquireWake();
syncLoop();
