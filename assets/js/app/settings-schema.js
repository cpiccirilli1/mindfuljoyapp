// The one list of saved settings. Pure data, so it can be tested without a browser.
//
// Each entry is a key in the saved object and either the id of the page control that holds it, or
// `special: true` for the three values that are not a single control (see storage.js).
// The ORDER is the order settings are put back when the page opens: later ones may depend on earlier ones
// (for example the custom length is restored before the length drop-down is chosen).
//
// To add a setting: add a line here and give the control that id in index.html. Saving, restoring and the
// settings in an exported backup file all follow from this list.
export const SCHEMA = [
  { key:'scheme',          id:'schemeSelect' },
  { key:'customLen',       id:'customLenInput' },
  { key:'duration',        id:'durationSelect' },
  { key:'bell',            id:'bellSelect' },
  { key:'volume',          id:'volumeRange' },
  { key:'startEnabled',    id:'startEnabled' },
  { key:'startCount',      id:'startCount' },
  { key:'endEnabled',      id:'endEnabled' },
  { key:'endCount',        id:'endCount' },
  { key:'vibrate',         id:'vibrateEnabled' },
  { key:'prep',            id:'prepSelect' },
  { key:'customTimes',     special:true },   // interval bells at chosen minutes (a list)
  { key:'mode',            special:true },   // interval bells: 'regular' or 'custom'
  { key:'intervalEvery',   id:'intervalEvery' },
  { key:'intervalEnabled', id:'intervalEnabled' },
  { key:'pattern',         id:'patternSelect' },
  { key:'cycles',          id:'cyclesSelect' },
  { key:'breathSound',     id:'breathSoundSelect' },
  { key:'breathCount',     id:'breathCountToggle' },
  { key:'hideTime',        id:'hideTimeToggle' },
  { key:'segEnabled',      id:'segEnabled' },
  { key:'segCount',        id:'segCount' },
  { key:'pomoFocus',       id:'pomoFocus' },
  { key:'pomoShort',       id:'pomoShort' },
  { key:'pomoLong',        id:'pomoLong' },
  { key:'pomoRounds',      id:'pomoRounds' },
  { key:'pomoAuto',        id:'pomoAuto' },
  { key:'cuChime',         id:'cuChime' },
  { key:'segments',        special:true }    // the sit + walk list; restored last
];
export const SETTING_KEYS = SCHEMA.map(f=> f.key);
