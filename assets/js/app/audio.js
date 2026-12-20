// Bell sounds (Web Audio), the synthesized fallback chime, and vibration.
import { settings } from './state.js';

let audioCtx = null;
function wakeAudio(){
  if(audioCtx && audioCtx.state === 'suspended'){ audioCtx.resume(); }
}
export function ensureAudio(){
  if(!audioCtx){ audioCtx = new (window.AudioContext||window.webkitAudioContext)(); }
  wakeAudio();
}
// Browsers pause audio in hidden tabs; wake it up when the tab returns.
document.addEventListener('visibilitychange', ()=>{
  if(document.visibilityState === 'visible') wakeAudio();
});

// Real bell recordings (CC0), loaded from assets/audio/. See assets/audio/CREDITS.txt.
// They are loaded on demand: only the chosen bell and the interval bell are needed, so the other
// bells are not downloaded or decoded unless the person picks one.
const SOUND_FILES = { bowl:'assets/audio/bowl.mp3', burma:'assets/audio/burma.mp3', singing:'assets/audio/singing.mp3', gong:'assets/audio/gong.mp3', interval:'assets/audio/interval.mp3' };
export const BELL_OPTIONS = [
  { id:'bowl',    name:'Singing Bowl' },
  { id:'burma',   name:'Burmese Bell' },
  { id:'singing', name:'Singing Bell' },
  { id:'gong',    name:'Zen Gong' }
];
const BELL_GAP = 4;          // seconds between strikes when several bells are set
export const INTERVAL_GAIN = 0.8;
const downloads = {};        // id -> Promise<ArrayBuffer|null>   (the file, not yet turned into sound)
const buffers = {};          // id -> Promise<AudioBuffer|null>   (decoded and ready to play)
let activeSources = [];

function decodeBuf(ctx, arr){
  return new Promise((res, rej)=>{
    const p = ctx.decodeAudioData(arr, res, rej);
    if(p && p.catch) p.catch(rej);
  });
}
// Download a recording (no audio context needed, so this is safe before the first tap).
function download(id){
  if(!SOUND_FILES[id]) return Promise.resolve(null);
  if(!downloads[id]){
    downloads[id] = fetch(SOUND_FILES[id])
      .then(r=>{ if(!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
      .catch(()=>{ delete downloads[id]; return null; });   // forget a failure so a later try can work
  }
  return downloads[id];
}
// Download and decode a recording the first time it is needed. Resolves to null if it cannot be used.
function loadSound(id){
  if(!buffers[id]){
    buffers[id] = download(id).then(ab=>{
      if(!ab) throw new Error('no data');
      ensureAudio();
      return decodeBuf(audioCtx, ab);
    }).catch(()=>{ delete buffers[id]; return null; });
  }
  return buffers[id];
}
// When the browser is idle, fetch the two files a session will need, so the first bell is quick.
// (This only downloads them; nothing is decoded until the person starts something.)
function prefetchSoon(){
  const go = ()=>{ download(settings.bellSound); download('interval'); };
  if('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 3000 });
  else setTimeout(go, 1500);
}

// Synthesized fallback, only used if a recording fails to decode.
function synthChime(freq, dur){
  ensureAudio();
  const ctx = audioCtx, now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.connect(ctx.destination);
  [1, 2.01, 2.76, 4.18].forEach((mult,i)=>{
    const osc = ctx.createOscillator();
    osc.type = 'sine'; osc.frequency.value = freq * mult;
    const g = ctx.createGain(); g.gain.value = [1,0.46,0.26,0.12][i];
    osc.connect(g).connect(master);
    osc.start(now); osc.stop(now + dur + 0.4);
  });
  master.gain.exponentialRampToValueAtTime(0.5, now + 0.02);
  master.gain.exponentialRampToValueAtTime(0.0001, now + dur);
}

export function playSound(id, count, gain){
  ensureAudio();
  const ctx = audioCtx;
  loadSound(id).then(buf=>{
    if(!buf){ synthChime(id==='interval' ? 880 : 392, 3); return; }
    const t0 = ctx.currentTime + 0.03;
    for(let i=0;i<count;i++){
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain(); g.gain.value = gain * settings.volume;
      src.connect(g).connect(ctx.destination);
      src.start(t0 + i*BELL_GAP);
      activeSources.push(src);
      src.onended = ()=>{ activeSources = activeSources.filter(x=>x!==src); };
    }
  });
}
export function stopBells(){
  activeSources.forEach(s=>{ try{ s.stop(); }catch(e){} });
  activeSources = [];
  bookToken++;
  booked.forEach(b=>{ try{ b.src.stop(); }catch(e){} });   // booked bells too, ringing or not
  booked = [];
}

// ----- Bells booked ahead on the audio clock -----
// A page timer is paused or slowed down by phones when the screen locks, but sound that was booked on the
// audio clock keeps its time. So when a session starts, every bell still to come is booked in advance
// (scheduleBells). Pausing, resetting or changing a bell setting cancels them and books them again.
// If booking fails, or the audio is suspended, the timer rings the bells itself as it always did.
let booked = [];             // { src, when } for bells booked but possibly not yet started
let bookToken = 0;           // lets a newer booking cancel an older one that is still loading
let bookMaster = null;       // one volume control for every booked bell, so the slider works live
export function applyVolume(){
  if(bookMaster) bookMaster.gain.value = settings.volume;
}
// Is the audio clock running right now?
export const audioHealthy = () => !!audioCtx && audioCtx.state === 'running';

// Stop bells that are booked but have not started yet. A bell already ringing is left to ring out.
export function cancelScheduled(){
  bookToken++;
  const now = audioCtx ? audioCtx.currentTime : 0;
  booked.forEach(b=>{ if(b.when > now){ try{ b.src.stop(); }catch(e){} } });
  booked = [];
}

// What to ring for a kind of bell: the recording, how many strikes, how loud. null if that bell is switched off.
function bellPlan(kind){
  if(kind === 'interval') return settings.intervalEnabled ? { id:'interval', count:1, gain:INTERVAL_GAIN } : null;
  const on = kind==='start' ? settings.startEnabled : kind==='end' ? settings.endEnabled : kind==='segment' ? settings.segEnabled : false;
  if(!on) return null;
  const count = kind==='start' ? settings.startCount : kind==='end' ? settings.endCount : settings.segCount;
  return { id: settings.bellSound, count: count || 1, gain: 0.9 };
}

// events: [{ at: clock time in ms (Date.now() style), kind: 'start'|'end'|'segment'|'interval' }]
// Resolves to true if every bell is booked, false if the caller should ring them itself.
export async function scheduleBells(events){
  cancelScheduled();
  const token = bookToken;
  const plans = events.map(e=> ({ at: e.at, plan: bellPlan(e.kind) })).filter(e=> e.plan);
  if(!plans.length) return true;                       // nothing to ring: nothing to book
  try{ ensureAudio(); }catch(e){ return false; }
  const ids = [...new Set(plans.map(p=> p.plan.id))];
  const bufs = await Promise.all(ids.map(loadSound));
  if(token !== bookToken) return false;                // a newer booking took over while loading
  if(bufs.some(b=> !b)) return false;                  // a recording is missing: let the timer do it
  if(audioCtx.state !== 'running'){ try{ await audioCtx.resume(); }catch(e){} }
  if(token !== bookToken || audioCtx.state !== 'running') return false;
  const byId = {}; ids.forEach((id, i)=>{ byId[id] = bufs[i]; });
  const due = Date.now();
  const future = plans.filter(p=> p.at > due);         // anything already due was rung by the timer while loading

  if(!bookMaster){ bookMaster = audioCtx.createGain(); bookMaster.connect(audioCtx.destination); }
  applyVolume();
  const nowMs = Date.now(), base = audioCtx.currentTime;
  future.forEach(({ at, plan })=>{
    const t0 = base + Math.max(0.02, (at - nowMs) / 1000);
    for(let i=0;i<plan.count;i++){
      const src = audioCtx.createBufferSource();
      src.buffer = byId[plan.id];
      const g = audioCtx.createGain(); g.gain.value = plan.gain;
      src.connect(g).connect(bookMaster);
      const when = t0 + i * BELL_GAP;
      src.start(when);
      const rec = { src, when };
      booked.push(rec);
      src.onended = ()=>{ booked = booked.filter(x=> x !== rec); };
    }
  });
  return true;
}

// kind: 'start' | 'end' | 'segment' use the chosen bell (count strikes); 'interval' is always the fixed higher bell.
export function chime(kind, count){
  if(kind === 'interval') playSound('interval', 1, INTERVAL_GAIN);
  else playSound(settings.bellSound, count || 1, 0.9);
}

// Vibration (phones and tablets whose browser supports it; most iPhones do not). Off unless switched on in Bell Settings.
export const VIBRATE_OK = typeof navigator.vibrate === 'function';
const VIBRATE_PATTERNS = { start:[200], end:[300,150,300,150,300] };
function vibrate(kind){
  if(!settings.vibrate || !VIBRATE_OK) return;
  try{ navigator.vibrate(VIBRATE_PATTERNS[kind]); }catch(e){}
}

// Ring (and/or vibrate for) a bell, respecting the Bell Settings switches.
// soundBooked: the bell's sound was already booked on the audio clock (scheduleBells), so only vibrate.
export function playBell(kind, soundBooked){
  if(kind==='start' || kind==='end') vibrate(kind);   // independent of whether the bell sound itself is on
  if(soundBooked) return;
  if(kind==='start' && !settings.startEnabled) return;
  if(kind==='end' && !settings.endEnabled) return;
  if(kind==='interval' && !settings.intervalEnabled) return;
  if(kind==='segment' && !settings.segEnabled) return;
  chime(kind, kind==='start' ? settings.startCount : kind==='end' ? settings.endCount : kind==='segment' ? settings.segCount : 1);
}
prefetchSoon();

// ----- Kitchen timer alarms -----
// Made in the browser (no sound files). 'classic' imitates a wind-up kitchen timer: a hammer rattling against a
// small bell, about 18 strikes a second for a second and a half. 'digital' is the four-beep pattern of an oven.
// Each call plays one burst and returns its length in seconds; kitchen.js repeats it until the alarm is stopped.
let kitchenNodes = [];
export function playKitchenAlarm(style){
  if(style === 'bell'){ playSound(settings.bellSound, 2, 0.9); return 5; }
  try{ ensureAudio(); }catch(e){ return 0; }
  const ctx = audioCtx, t0 = ctx.currentTime + 0.03;
  const master = ctx.createGain();
  master.gain.value = Math.max(0.0001, 0.5 * settings.volume);
  master.connect(ctx.destination);
  kitchenNodes.push(master);
  const tone = (type, freq, at, len, peak)=>{
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type; osc.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t0 + at);
    g.gain.exponentialRampToValueAtTime(peak, t0 + at + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
    osc.connect(g).connect(master);
    osc.start(t0 + at); osc.stop(t0 + at + len + 0.02);
    kitchenNodes.push(osc);
    osc.onended = ()=>{ kitchenNodes = kitchenNodes.filter(x=> x !== osc); };
  };
  const finish = len =>{ setTimeout(()=>{ kitchenNodes = kitchenNodes.filter(x=> x !== master); try{ master.disconnect(); }catch(e){} }, (len + 1) * 1000); return len; };
  if(style === 'digital'){
    for(let group=0; group<2; group++){
      for(let i=0;i<4;i++) tone('square', 2400, group*0.9 + i*0.16, 0.09, 0.32);
    }
    return finish(2.2);
  }
  // classic: each strike is a bright, quickly fading bell (two inharmonic partials), slightly uneven like a real hammer
  const strikes = 27, gap = 1 / 18;
  for(let i=0;i<strikes;i++){
    const at = i * gap + (Math.random() - 0.5) * 0.008;
    const lift = 1 + (Math.random() - 0.5) * 0.012;
    tone('sine', 2650 * lift, at, 0.17, i % 2 ? 0.42 : 0.55);
    tone('sine', 4100 * lift, at, 0.09, 0.22);
  }
  return finish(strikes * gap + 0.3);
}
export function stopKitchenAlarm(){
  kitchenNodes.forEach(n=>{ try{ if(n.stop) n.stop(); else n.disconnect(); }catch(e){} });
  kitchenNodes = [];
}

// ----- Gentle cues for the breathing pacer -----
// Short, soft tones made right in the browser (a sine wave with a gentle fade in and out), so there are
// no sound files and nothing to license. Inhale glides up, exhale glides down, hold is one steady note.
// Each note: from/to = starting and ending pitch in Hz, at = delay in seconds, len = length in seconds.
const BREATH_CUES = {
  inhale: [{ from:330, to:440, at:0,   len:0.8 }],
  hold:   [{ from:392, to:392, at:0,   len:0.5, soft:0.7 }],
  exhale: [{ from:440, to:330, at:0,   len:0.8 }],
  done:   [{ from:392, to:392, at:0,   len:0.9 }, { from:523, to:523, at:0.22, len:1.2 }]
};
const BREATH_GAIN = 0.22;   // quiet on purpose; the Bell Settings volume scales it
// Optional second counter: a quiet tick on every second of a breath phase, booked on the audio clock so the
// ticks stay even. The first tick of a phase is a little higher so you can hear where each phase starts; when
// the phase tones are on, that first tick is left out because the tone already marks the start.
const COUNT_GAIN = 0.13;
let countBuses = [];
export function stopBreathCount(){
  countBuses.forEach(b=>{ try{ b.disconnect(); }catch(e){} });
  countBuses = [];
}
export function playBreathCount(seconds){
  if(!settings.breathCount) return;
  try{ ensureAudio(); }catch(e){ return; }
  const ctx = audioCtx, t0 = ctx.currentTime + 0.02;
  const peak = Math.max(0.0001, COUNT_GAIN * settings.volume);
  const bus = ctx.createGain(); bus.connect(ctx.destination);
  countBuses.push(bus);
  for(let k = settings.breathSound ? 1 : 0; k < seconds; k++){
    const start = t0 + k, end = start + 0.12;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(peak, start + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = k === 0 ? 880 : 660;
    osc.connect(g).connect(bus);
    osc.start(start); osc.stop(end + 0.02);
  }
}
export function playBreathCue(kind){
  if(!settings.breathSound) return;
  const notes = BREATH_CUES[kind];
  if(!notes) return;
  try{ ensureAudio(); }catch(e){ return; }
  const ctx = audioCtx, t0 = ctx.currentTime + 0.02;
  const peak = Math.max(0.0001, BREATH_GAIN * settings.volume);
  notes.forEach(n=>{
    const start = t0 + n.at, end = start + n.len;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, start);
    master.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak * (n.soft || 1)), start + 0.06);
    master.gain.exponentialRampToValueAtTime(0.0001, end);
    master.connect(ctx.destination);
    // the note itself plus a faint octave above it, for a rounder "boop"
    [[1, 1], [2, 0.16]].forEach(([mult, level])=>{
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.from * mult, start);
      if(n.to !== n.from) osc.frequency.exponentialRampToValueAtTime(n.to * mult, start + n.len * 0.7);
      const g = ctx.createGain(); g.gain.value = level;
      osc.connect(g).connect(master);
      osc.start(start); osc.stop(end + 0.05);
    });
  });
}
