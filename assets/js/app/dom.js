// Tiny helper used by every module: find an element by its id.
export const $ = id => document.getElementById(id);

// The play / pause symbol on a timer's main button, set in one place for all the timers.
export function setPlayIcon(btn, running){
  btn.innerHTML = running ? '&#10074;&#10074;' : '&#9654;';
}
