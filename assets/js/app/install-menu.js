// "Install app" section of the gear menu. Loaded on every page through data-menu.js, because the gear menu is on every page.
//
// Three cases:
//  - Chrome, Edge and most Android browsers tell the page when it can be installed (beforeinstallprompt);
//    the button then opens the browser's own install dialog.
//  - iPhone and iPad have no install button for web pages: the menu explains Share > Add to Home Screen.
//  - Anywhere else (desktop Firefox and Safari, or a browser that has not offered the prompt yet) the menu
//    points to the install guide.
// Nothing shows once the site is already running as an installed app.
const pop = document.getElementById('themePop');

const installed = () =>
  (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;

const isIOS = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);   // iPadOS reports itself as a Mac

if(pop && !installed()){
  let offer = null;   // the browser's install prompt, once it has been offered

  const sec = document.createElement('div');
  sec.className = 'data-sec';
  sec.id = 'installSec';
  sec.innerHTML =
    '<p class="data-title">Install app</p>'
    + '<div class="data-row" id="installRow" hidden><button type="button" id="installBtn">Install Mindful Joy</button></div>'
    + '<p class="data-note" id="installNote"></p>';
  pop.appendChild(sec);

  const row = sec.querySelector('#installRow');
  const note = sec.querySelector('#installNote');
  const GUIDE = ' <a href="install-app.html">Install guide</a>';

  function show(){
    if(offer){
      row.hidden = false;
      note.innerHTML = 'Opens from your home screen or desktop, starts quickly and works offline.';
    } else if(isIOS()){
      row.hidden = true;
      note.innerHTML = 'On iPhone and iPad: tap the <strong>Share</strong> button in Safari, then <strong>Add to Home Screen</strong>.' + GUIDE;
    } else {
      row.hidden = true;
      note.innerHTML = 'Use your browser’s install option (often an icon in the address bar or an Install item in its menu).' + GUIDE;
    }
  }
  show();

  window.addEventListener('beforeinstallprompt', e=>{
    e.preventDefault();      // keep the browser's own mini prompt out of the way; the button below is the offer
    offer = e;
    show();
  });
  window.addEventListener('appinstalled', ()=>{ offer = null; sec.remove(); });

  sec.querySelector('#installBtn').addEventListener('click', ()=>{
    if(!offer) return;
    const p = offer;
    offer = null;            // a prompt can only be used once
    p.prompt();
    Promise.resolve(p.userChoice).then(choice=>{
      if(choice && choice.outcome === 'accepted'){ sec.remove(); } else { show(); }
    }).catch(show);
  });
}
