// The timer's arithmetic, with no page code in it, so it runs in the browser and in the tests
// (tests/calc.test.mjs). The files that draw things (display.js, sequence.js, intervals.js, timer.js) call these.

// 75 -> "01:15", 3725 -> "1:02:05"
export function fmtClock(s){
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s/3600), m = Math.floor((s%3600)/60), sec = s%60;
  const mm = String(m).padStart(2,'0'), ss = String(sec).padStart(2,'0');
  return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
}

// ----- Sit + walk segments: [{ type:'sit'|'walk', minutes }] -----

// A safe copy of a list from outside (saved data, a file). Null if nothing usable is in it.
export function cleanSegments(list, maxSegments = 12, maxMinutes = 120){
  if(!Array.isArray(list)) return null;
  const out = list.slice(0, maxSegments).map(x=>({
    type: x && x.type === 'walk' ? 'walk' : 'sit',
    minutes: Math.min(maxMinutes, Math.max(1, Math.round(Number(x && x.minutes)) || 1))
  }));
  return out.length ? out : null;
}
export function segTotalSeconds(segments){ return segments.reduce((t,sg)=> t + sg.minutes*60, 0); }
// Cumulative end time, in seconds, of each segment.
export function segEnds(segments){ let t = 0; return segments.map(sg=> (t += sg.minutes*60)); }
// Where each segment after the first begins: the times the change bell rings.
export function segBoundaries(segments){ return segEnds(segments).slice(0, -1); }
// Which segment (0, 1, 2...) a moment `elapsed` seconds into the session falls in. Past the end gives the last one.
export function segIndexAt(segments, elapsed){
  const ends = segEnds(segments);
  for(let i=0;i<ends.length;i++){ if(elapsed < ends[i]) return i; }
  return ends.length - 1;
}

// The segment a moment falls in, as { index, remaining, total } in seconds: what the ring shows in a sequence.
export function segProgress(segments, elapsed){
  const ends = segEnds(segments);
  const index = segIndexAt(segments, elapsed);
  const start = index ? ends[index-1] : 0;
  return { index, remaining: Math.max(0, ends[index] - elapsed), total: ends[index] - start };
}

// ----- Interval bells -----

// Seconds into the session at which an interval bell rings, in order. Only times before the end count.
//   enabled: interval bells switched on     mode: 'regular' (every N minutes) or 'custom' (chosen minutes)
export function intervalPoints({ enabled, mode, everyMin, customTimes, total }){
  const pts = [];
  if(!enabled) return pts;
  if(mode === 'regular'){
    const step = Number(everyMin) * 60;
    if(step > 0) for(let t=step; t<total; t+=step) pts.push(t);
  } else {
    (customTimes || []).forEach(m=>{
      const t = m*60;
      if(t>0 && t<total) pts.push(t);
    });
  }
  return pts.sort((a,b)=>a-b);
}

// ----- Bell timeline -----

// Every bell still to come, as clock times in milliseconds: [{ at, kind }] with kind 'start' | 'interval' | 'segment' | 'end'.
//   phase       'prep' (the get-ready countdown) or 'session'
//   phaseStart  clock time the current phase began       phaseTotal  its length in seconds
//   total       the session length in seconds            now         the current clock time
//   intervals   from intervalPoints()                    boundaries  from segBoundaries(), or [] if not a sequence
export function bellTimeline({ phase, phaseStart, phaseTotal, total, now, intervals, boundaries }){
  // the clock time at which the session itself (not the get-ready countdown) is at zero seconds
  const sessionStart = phase === 'prep' ? phaseStart + phaseTotal*1000 : phaseStart;
  const ev = [];
  if(phase === 'prep') ev.push({ at: sessionStart, kind: 'start' });
  intervals.forEach(t=> ev.push({ at: sessionStart + t*1000, kind: 'interval' }));
  boundaries.forEach(t=> ev.push({ at: sessionStart + t*1000, kind: 'segment' }));
  ev.push({ at: sessionStart + total*1000, kind: 'end' });
  return ev.filter(e=> e.at > now);
}

// ----- A saved session (see timer.js: saveSession) -----

// Seconds already sat in a saved session: from the clock while it was running, or the saved figure while paused.
export function savedElapsed(rec, now){
  return rec.running ? (now - rec.start)/1000 : rec.elapsed;
}

// ----- Kitchen timers (kitchen.js) -----
// A kitchen timer is { id, label, total, state, endAt, left, ... }, all times in seconds except endAt (clock ms).
//   state: 'running' (counts down to endAt) | 'paused' and 'idle' (hold `left`) | 'ringing' | 'done'
export const KITCHEN_MAX_TIMERS = 4;
export const KITCHEN_MAX_PRESETS = 8;
export const KITCHEN_MAX_SECONDS = 99 * 3600 + 59 * 60 + 59;

// Hours, minutes and seconds typed into three boxes -> seconds (blank or bad boxes count as 0, capped at 99:59:59).
export function parseHMS(h, m, s){
  const n = v => Math.max(0, Math.floor(Number(v) || 0));
  return Math.min(KITCHEN_MAX_SECONDS, n(h) * 3600 + n(m) * 60 + n(s));
}

// Seconds left on a timer at the moment `now` (ms).
export function kitchenLeft(t, now){
  return t.state === 'running' ? Math.max(0, (t.endAt - now) / 1000) : (t.state === 'done' || t.state === 'ringing' ? 0 : t.left);
}

// A safe copy of what was saved on the device. A timer that ran out while the page was closed becomes 'done'.
export function cleanKitchen(data, now){
  const out = { timers: [], presets: [], alarm: 'classic' };
  if(!data || typeof data !== 'object') return out;
  if(data.alarm === 'digital' || data.alarm === 'bell') out.alarm = data.alarm;
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const label = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 24);
  (Array.isArray(data.timers) ? data.timers : []).slice(0, KITCHEN_MAX_TIMERS).forEach((x, i)=>{
    if(!x || typeof x !== 'object') return;
    const total = Math.min(KITCHEN_MAX_SECONDS, Math.floor(num(x.total)));
    if(total < 1) return;
    const t = { id: String(x.id || 'k' + i).slice(0, 20), label: label(x.label), total, state: 'idle', endAt: 0, left: total };
    if(x.state === 'running' && num(x.endAt) > 0){
      t.endAt = num(x.endAt);
      if(t.endAt > now){ t.state = 'running'; t.left = (t.endAt - now) / 1000; } else { t.state = 'done'; t.left = 0; }
    } else if(x.state === 'paused'){
      t.state = 'paused'; t.left = Math.min(total, Math.max(1, num(x.left)));
    } else if(x.state === 'done' || x.state === 'ringing'){
      t.state = 'done'; t.left = 0; t.endAt = num(x.endAt);
    }
    out.timers.push(t);
  });
  (Array.isArray(data.presets) ? data.presets : []).slice(0, KITCHEN_MAX_PRESETS).forEach(x=>{
    const total = x && Math.min(KITCHEN_MAX_SECONDS, Math.floor(num(x.total)));
    if(total >= 1) out.presets.push({ label: label(x.label), total });
  });
  return out;
}
