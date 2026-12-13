// Tests for the timer's arithmetic: the clock text, sit + walk segments, interval bells, the bell timeline
// and saved sessions. Run them with:  node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../assets/js/app/calc.js';

// ----- clock text -----
test('fmtClock', () => {
  assert.equal(C.fmtClock(0), '00:00');
  assert.equal(C.fmtClock(75), '01:15');
  assert.equal(C.fmtClock(59.6), '01:00');          // rounds to the nearest second
  assert.equal(C.fmtClock(3600), '1:00:00');
  assert.equal(C.fmtClock(3725), '1:02:05');
  assert.equal(C.fmtClock(-4), '00:00');            // never negative
});

// ----- sit + walk -----
const seg = [{ type:'sit', minutes:20 }, { type:'walk', minutes:10 }, { type:'sit', minutes:20 }];

test('segments: total, ends and boundaries', () => {
  assert.equal(C.segTotalSeconds(seg), 3000);
  assert.deepEqual(C.segEnds(seg), [1200, 1800, 3000]);
  assert.deepEqual(C.segBoundaries(seg), [1200, 1800]);   // the change bell rings twice, not at the very end
  assert.deepEqual(C.segBoundaries([{ type:'sit', minutes:5 }]), []);
});

test('segIndexAt finds the current segment', () => {
  assert.equal(C.segIndexAt(seg, 0), 0);
  assert.equal(C.segIndexAt(seg, 1199.9), 0);
  assert.equal(C.segIndexAt(seg, 1200), 1);          // a boundary belongs to the next segment
  assert.equal(C.segIndexAt(seg, 1799), 1);
  assert.equal(C.segIndexAt(seg, 1800), 2);
  assert.equal(C.segIndexAt(seg, 99999), 2);          // past the end: the last one
});

test('segProgress gives the ring its figures for the current segment', () => {
  assert.deepEqual(C.segProgress(seg, 0), { index: 0, remaining: 1200, total: 1200 });
  assert.deepEqual(C.segProgress(seg, 300), { index: 0, remaining: 900, total: 1200 });
  assert.deepEqual(C.segProgress(seg, 1200), { index: 1, remaining: 600, total: 600 });   // second segment starts full
  assert.deepEqual(C.segProgress(seg, 2990), { index: 2, remaining: 10, total: 1200 });
  assert.deepEqual(C.segProgress(seg, 5000), { index: 2, remaining: 0, total: 1200 });
});

test('cleanSegments repairs or rejects what it is given', () => {
  assert.equal(C.cleanSegments('nope'), null);
  assert.equal(C.cleanSegments([]), null);
  assert.deepEqual(C.cleanSegments([{ type:'walk', minutes:'7' }, { type:'??', minutes:0 }, null, { minutes:500 }]),
    [{ type:'walk', minutes:7 }, { type:'sit', minutes:1 }, { type:'sit', minutes:1 }, { type:'sit', minutes:120 }]);
  const many = Array.from({ length: 20 }, () => ({ type:'sit', minutes:5 }));
  assert.equal(C.cleanSegments(many).length, 12);
  assert.equal(C.cleanSegments(many, 3).length, 3);
});

// ----- interval bells -----
test('regular interval bells stop before the end', () => {
  const o = { enabled:true, mode:'regular', everyMin:5, customTimes:[], total:20*60 };
  assert.deepEqual(C.intervalPoints(o), [300, 600, 900]);              // not at 1200: the end bell covers that
  assert.deepEqual(C.intervalPoints({ ...o, everyMin:'10' }), [600]);
  assert.deepEqual(C.intervalPoints({ ...o, everyMin:30 }), []);       // longer than the session
});

test('custom interval bells are sorted and kept inside the session', () => {
  const o = { enabled:true, mode:'custom', everyMin:5, customTimes:[12, 3, 25, 7], total:20*60 };
  assert.deepEqual(C.intervalPoints(o), [180, 420, 720]);              // 25 is past the end
});

test('interval bells are off when switched off', () => {
  assert.deepEqual(C.intervalPoints({ enabled:false, mode:'regular', everyMin:5, customTimes:[], total:3600 }), []);
});

// ----- bell timeline -----
const T0 = 1_000_000_000_000;

test('timeline during the get-ready countdown starts with the start bell', () => {
  const ev = C.bellTimeline({ phase:'prep', phaseStart:T0, phaseTotal:5, total:600, now:T0 + 1000,
    intervals:[300], boundaries:[] });
  assert.deepEqual(ev, [
    { at: T0 + 5000, kind:'start' },
    { at: T0 + 5000 + 300_000, kind:'interval' },
    { at: T0 + 5000 + 600_000, kind:'end' }
  ]);
});

test('timeline during the session has no start bell and drops bells already past', () => {
  const ev = C.bellTimeline({ phase:'session', phaseStart:T0, phaseTotal:600, total:600, now:T0 + 400_000,
    intervals:[300, 500], boundaries:[] });
  assert.deepEqual(ev, [{ at: T0 + 500_000, kind:'interval' }, { at: T0 + 600_000, kind:'end' }]);
});

test('timeline for sit + walk includes the change bells', () => {
  const ev = C.bellTimeline({ phase:'session', phaseStart:T0, phaseTotal:3000, total:3000, now:T0,
    intervals:[], boundaries:C.segBoundaries(seg) });
  assert.deepEqual(ev.map(e => e.kind), ['segment', 'segment', 'end']);
  assert.deepEqual(ev.map(e => e.at - T0), [1_200_000, 1_800_000, 3_000_000]);
});

test('resuming part-way: paused time shifts the timeline', () => {
  // started at T0, paused for good at 100 s, resumed 60 s later: the new start is "now - elapsed"
  const now = T0 + 160_000, start = now - 100_000;
  const ev = C.bellTimeline({ phase:'session', phaseStart:start, phaseTotal:600, total:600, now, intervals:[300], boundaries:[] });
  assert.equal(ev[0].at - now, 200_000);      // 300 s mark is 200 s away
  assert.equal(ev[1].at - now, 500_000);      // end is 500 s away
});

// ----- a saved session -----
test('savedElapsed follows the clock while running and the saved figure while paused', () => {
  assert.equal(C.savedElapsed({ running:true, start:T0 - 90_000, elapsed:0 }, T0), 90);
  assert.equal(C.savedElapsed({ running:false, start:T0 - 90_000, elapsed:42 }, T0), 42);
});

// ----- kitchen timers -----
test('parseHMS turns the three boxes into seconds', () => {
  assert.equal(C.parseHMS(0, 5, 0), 300);
  assert.equal(C.parseHMS('1', '30', '15'), 5415);
  assert.equal(C.parseHMS('', '', '45'), 45);
  assert.equal(C.parseHMS(-3, 'abc', 2.9), 2);          // bad input counts as 0; fractions are dropped
  assert.equal(C.parseHMS(500, 0, 0), 99 * 3600 + 59 * 60 + 59);   // capped
});

test('kitchenLeft follows the clock only while running', () => {
  assert.equal(C.kitchenLeft({ state:'running', endAt: T0 + 90_500, left: 0 }, T0), 90.5);
  assert.equal(C.kitchenLeft({ state:'running', endAt: T0 - 5, left: 0 }, T0), 0);
  assert.equal(C.kitchenLeft({ state:'paused', endAt: 0, left: 42 }, T0), 42);
  assert.equal(C.kitchenLeft({ state:'idle', endAt: 0, left: 600 }, T0), 600);
  assert.equal(C.kitchenLeft({ state:'ringing', endAt: T0 - 1, left: 9 }, T0), 0);
});

test('cleanKitchen restores running timers, ends the ones that ran out, and drops rubbish', () => {
  const saved = {
    alarm: 'digital',
    timers: [
      { id:'a', label:'  Pasta   water ', total: 600, state:'running', endAt: T0 + 300_000 },
      { id:'b', label:'Eggs', total: 390, state:'running', endAt: T0 - 60_000 },      // ended while closed
      { id:'c', label:'Rice', total: 900, state:'paused', left: 420 },
      { id:'d', label:'x'.repeat(60), total: 60, state:'ringing', endAt: T0 - 1000 },
      { id:'e', label:'bad', total: 0, state:'running', endAt: T0 + 1000 },            // no length: dropped
      null,
      { id:'f', total: 30 }, { id:'g', total: 30 }                                      // a fifth valid one is cut
    ],
    presets: [{ label:'Soft egg', total: 390 }, { label:'bad', total: 0 }, { label:'Tea', total: 240 }]
  };
  const c = C.cleanKitchen(saved, T0);
  assert.equal(c.alarm, 'digital');
  assert.equal(c.timers.length, 4);
  assert.deepEqual(c.timers.map(t => t.state), ['running', 'done', 'paused', 'done']);
  assert.equal(c.timers[0].label, 'Pasta water');
  assert.equal(c.timers[0].left, 300);
  assert.equal(c.timers[2].left, 420);
  assert.equal(c.timers[3].label.length, 24);
  assert.deepEqual(c.presets, [{ label:'Soft egg', total: 390 }, { label:'Tea', total: 240 }]);
  assert.deepEqual(C.cleanKitchen('nope', T0), { timers: [], presets: [], alarm: 'classic' });
});
