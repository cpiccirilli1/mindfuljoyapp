// Sit + walk sequence: the list of segments and how the timer shows the current one.
// (The editor for the list lives in sequence-editor.js.)
import { $ } from './dom.js';
import { fmt, updateRing } from './display.js';
import * as calc from './calc.js';

const SEG_NAMES = { sit:'Sitting', walk:'Walking' };
export const MAX_SEGMENTS = 12, MAX_SEG_MIN = 120;

// Shared and changed from several files, so it lives in an object:
//   segments: the list, e.g. [{type:'sit', minutes:20}, ...]
//   lastSeg:  index of the segment the running timer is currently in
export const seq = {
  segments: [{type:'sit',minutes:20},{type:'walk',minutes:10},{type:'sit',minutes:20}],
  lastSeg: 0
};

export const isSeq = () => $('durationSelect').value === 'sequence';

// The arithmetic is in calc.js; these wrappers apply it to the list the timer is using.
export function cleanSegments(list){ return calc.cleanSegments(list, MAX_SEGMENTS, MAX_SEG_MIN); }
export function seqTotalSeconds(){ return calc.segTotalSeconds(seq.segments); }
const segEnds = () => calc.segEnds(seq.segments);
// Seconds into the session at which each segment after the first begins (where the change bell rings).
export function segBoundaries(){ return calc.segBoundaries(seq.segments); }
export function segIndexAt(elapsed){ return calc.segIndexAt(seq.segments, elapsed); }
export function segProgress(elapsed){ return calc.segProgress(seq.segments, elapsed); }
export function spokenSeg(i){ const m = seq.segments[i].minutes; return SEG_NAMES[seq.segments[i].type] + ', ' + m + (m===1 ? ' minute' : ' minutes'); }
function segLabel(i){ return SEG_NAMES[seq.segments[i].type] + ' · ' + (i+1) + ' of ' + seq.segments.length; }
export function sessionLabel(elapsed){ return isSeq() ? segLabel(segIndexAt(elapsed || 0)) : 'Sitting'; }
export function seqSummary(){
  return seq.segments.map(sg=> (sg.type==='walk' ? 'Walk ' : 'Sit ') + sg.minutes).join(' · ');
}

const segStatus = $('segStatus');
// Sequence display: big clock and ring show the current segment; the line
// under the ring shows what is next and the total time left.
export function renderSeq(elapsed){
  const segments = seq.segments;
  const ends = segEnds();
  const i = segIndexAt(elapsed);
  const start = i ? ends[i-1] : 0;
  const segTotal = ends[i] - start;
  const segRemaining = Math.max(0, ends[i] - elapsed);
  $('timeDisplay').textContent = fmt(segRemaining);
  updateRing(segRemaining, segTotal);
  $('phaseLabel').textContent = segLabel(i);
  const totalLeft = Math.max(0, ends[ends.length-1] - elapsed);
  const next = i < segments.length-1
    ? 'Next: ' + SEG_NAMES[segments[i+1].type] + ' (' + segments[i+1].minutes + ' min)'
    : 'Last segment';
  segStatus.textContent = next + ' · Total left ' + fmt(totalLeft);
}
export function renderSeqIdle(){
  segStatus.textContent = seqSummary() + ' · ' + Math.round(seqTotalSeconds()/60) + ' min total';
}
