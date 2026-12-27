"""Browser checks for Mindful Joy: the things the unit tests cannot see (real clicks, a real reload, real pages).

Run from the repo root:   python3 tests/browser/smoke.py
Needs:  pip install playwright   and   playwright install chromium
It serves the site itself on a spare port, runs each check, prints PASS / FAIL, and exits 1 if any failed.
(The unit tests are separate:  node --test tests/*.mjs)
"""
import contextlib, functools, http.server, socket, sys, threading, time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]

def serve():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a, **k): pass
    handler = functools.partial(Quiet, directory=str(ROOT))
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', port), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f'http://127.0.0.1:{port}'

results = []
def check(name, ok, detail=''):
    results.append(ok)
    print(('PASS  ' if ok else 'FAIL  ') + name + (('   ' + str(detail)) if detail and not ok else ''))

def set_value(pg, sel, value):
    pg.evaluate("([s,v])=>{const e=document.querySelector(s);e.value=v;e.dispatchEvent(new Event('change',{bubbles:true}))}", [sel, value])

def fresh(browser, base, extra_init=''):
    ctx = browser.new_context(service_workers='block', viewport={'width': 420, 'height': 900})
    ctx.add_init_script("if(!localStorage.getItem('mj.consent.v1'))localStorage.setItem('mj.consent.v1','accepted');" + extra_init)
    pg = ctx.new_page(); pg.errors = []
    pg.on('pageerror', lambda e: pg.errors.append(str(e)))
    pg.goto(base + '/index.html'); pg.wait_for_timeout(400)
    return ctx, pg

def main():
    srv, base = serve()
    with sync_playwright() as p:
        b = p.chromium.launch()

        # 1. Session length is remembered across a reload
        ctx, pg = fresh(b, base)
        set_value(pg, '#durationSelect', '30'); pg.reload(); pg.wait_for_timeout(400)
        check('session length is remembered', pg.input_value('#durationSelect') == '30' and pg.inner_text('#timeDisplay') == '30:00')
        set_value(pg, '#durationSelect', 'custom'); pg.fill('#customLenInput', '37'); pg.reload(); pg.wait_for_timeout(400)
        check('custom length is remembered', pg.input_value('#customLenInput') == '37' and pg.inner_text('#timeDisplay') == '37:00')
        check('no script errors on load', pg.errors == [], pg.errors)

        # 2. Settings are saved once after a burst of clicks
        pg.evaluate("()=>{window.__w=0;const o=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='still.settings.v1')window.__w++;return o.call(this,k,v)}}")
        for _ in range(6): pg.click('#timeDisplay')
        pg.wait_for_timeout(700)
        check('a burst of clicks saves settings at most once', pg.evaluate('window.__w') <= 1, pg.evaluate('window.__w'))
        ctx.close()

        # 3. Play / pause / reset change the button and clock
        ctx, pg = fresh(b, base)
        set_value(pg, '#prepSelect', '0')
        pg.click('#playBtn'); pg.wait_for_timeout(1300)
        running = pg.inner_text('#playBtn')
        pg.click('#playBtn'); paused = pg.inner_text('#playBtn')
        pg.click('#resetBtn')
        check('play shows pause, pause shows play, reset shows 20:00',
              running == '❚❚' and paused == '▶' and pg.inner_text('#timeDisplay') == '20:00', (running, paused))

        # 3b. The ring moves smoothly: many different positions within one second, not one step per second
        pg.evaluate("()=>{window.__r=new Set();const el=document.getElementById('ringProgress');const t0=performance.now();(function f(){window.__r.add(el.style.strokeDashoffset);if(performance.now()-t0<1500)requestAnimationFrame(f)})()}")
        pg.click('#playBtn'); pg.wait_for_timeout(1900)
        steps = pg.evaluate('window.__r.size')
        check('the ring sweeps smoothly (many positions per second)', steps >= 20, steps)
        pg.click('#playBtn'); pg.click('#resetBtn')

        # 3c. The ring stays full during the get-ready countdown, then starts to move
        set_value(pg, '#prepSelect', '3')
        off = lambda: pg.evaluate("document.getElementById('ringProgress').style.strokeDashoffset")
        pg.click('#playBtn'); pg.wait_for_timeout(1200)
        in_prep = pg.inner_text('#phaseLabel').startswith('Starting') and float(off()) == 0
        pg.wait_for_timeout(3000)
        check('ring stays full during the preparation delay, then moves', in_prep and float(off()) > 0, (in_prep, off()))
        pg.click('#playBtn'); pg.click('#resetBtn'); set_value(pg, '#prepSelect', '0')

        # 4. A cut-off session is offered again, and Resume carries on from the right time
        pg.click('#playBtn'); pg.wait_for_timeout(1500)
        page2 = ctx.new_page(); page2.goto(base + '/index.html'); page2.wait_for_timeout(500)
        offered = page2.is_visible('#resumeBar') and 'left' in page2.inner_text('#resumeMsg')
        page2.click('#resumeGo'); page2.wait_for_timeout(1200)
        t = page2.inner_text('#timeDisplay')
        check('resume offered after the app is closed, and carries on', offered and t.startswith('19:5'), (offered, t))
        page2.click('#resetBtn'); page2.reload(); page2.wait_for_timeout(300)
        check('reset clears the saved session', not page2.is_visible('#resumeBar'))
        ctx.close()

        # 4b. The end-of-session screen appears when a session runs out (not on reset), with the Ko-fi note once a day
        def finish_one(page):
            page.evaluate("()=>{const n=Date.now();localStorage.setItem('mj.session.v1',JSON.stringify({kind:'timer',dur:'custom',custom:'1',total:60,running:true,start:n-57500,elapsed:0,savedAt:n}))}")
            page.reload(); page.wait_for_timeout(400); page.click('#resumeGo')
            page.wait_for_selector('#doneOverlay:not([hidden])', timeout=8000)
        ctx, pg = fresh(b, base)
        finish_one(pg)
        first = pg.is_visible('#doneKofi')
        pg.keyboard.press('Escape')
        finish_one(pg)
        check('end screen shows, with the Ko-fi note only the first time each day',
              first and not pg.is_visible('#doneKofi') and 'Session complete' in pg.inner_text('#doneTitle'), (first, pg.is_visible('#doneKofi')))
        pg.click('#doneClose'); pg.click('#resetBtn'); pg.click('#playBtn'); pg.wait_for_timeout(300); pg.click('#resetBtn')
        check('reset does not show the end screen', not pg.is_visible('#doneOverlay'))
        ctx.close()

        # 4c. Install app section in the gear menu: guide note without a prompt, a button when the browser offers one
        ctx, pg = fresh(b, base)
        pg.click('#themeBtn')
        note = pg.inner_text('#installNote')
        pg.evaluate("()=>{const e=new Event('beforeinstallprompt',{cancelable:true});window.__p=0;e.prompt=()=>{window.__p++};e.userChoice=Promise.resolve({outcome:'dismissed'});window.dispatchEvent(e)}")
        shown = pg.is_visible('#installBtn')
        pg.click('#installBtn'); pg.wait_for_timeout(200)
        check('gear menu: Install app note, then a button that opens the browser prompt',
              'install' in note.lower() and shown and pg.evaluate('window.__p') == 1 and not pg.is_visible('#installRow'), (note, shown))
        ctx.close()

        # 5. A session that ended while the app was closed is not offered
        ctx, pg = fresh(b, base)
        pg.evaluate("()=>localStorage.setItem('mj.session.v1', JSON.stringify({kind:'timer',dur:'5',custom:'25',total:300,running:true,start:Date.now()-400000,elapsed:0,savedAt:Date.now()}))")
        pg.reload(); pg.wait_for_timeout(400)
        check('an expired saved session is not offered', not pg.is_visible('#resumeBar'))
        ctx.close()

        # 6. History: backup line and export
        ctx, pg = fresh(b, base)
        now = int(time.time())
        pg.evaluate("s=>localStorage.setItem('mj.history.v1', JSON.stringify({v:1,sessions:s}))",
                    [{'id': f'm-{i}', 't': now - 86400 * i - 600, 'd': 1200, 'k': 'timer'} for i in range(4)])
        pg.reload(); pg.wait_for_timeout(300)
        pg.click('text=More'); pg.click('[data-open=history]'); pg.wait_for_timeout(300)
        before = pg.inner_text('.hist-backup-line')
        with pg.expect_download() as d: pg.click('#histExport')
        pg.wait_for_timeout(300)
        check('History backup: never, then today, and a file downloads',
              'never' in before and 'today' in pg.inner_text('.hist-backup-line') and d.value.suggested_filename.endswith('.json'), before)
        ctx.close()

        # 7. Preview interval bell plays a sound
        ctx, pg = fresh(b, base)
        pg.evaluate("()=>{window.__s=0;const o=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(){window.__s++;return o.apply(this,arguments)}}")
        pg.click('#settingsBtn'); pg.wait_for_timeout(300); pg.click('#previewIntervalBtn'); pg.wait_for_timeout(1200)
        check('Preview interval bell plays one sound', pg.evaluate('window.__s') == 1, pg.evaluate('window.__s'))
        ctx.close()

        # 8. Pages: one <main>, one <h1>, Blog in the menu, Back to top works
        ctx, pg = fresh(b, base)
        bad = []
        for page in ['index', 'about', 'privacy', 'terms', 'articles', 'blog', 'getting-started', 'install-app',
                     'what-is-mindfulness', 'how-mindful-joy-started']:
            pg.goto(f'{base}/{page}.html'); pg.wait_for_timeout(150)
            n = pg.evaluate("[document.querySelectorAll('main').length, document.querySelectorAll('h1').length, document.querySelectorAll('header').length]")
            if n != [1, 1, 1]: bad.append((page, n))
        check('every page has one <main>, one <h1> and one <header>', not bad, bad)
        pg.goto(base + '/index.html'); pg.wait_for_timeout(300); pg.click('#menuBtn')
        check('Blog is in the menu', 'Blog' in pg.inner_text('#menuPop'))
        pg.click('#menuPop >> text=Blog'); pg.click('.credit a'); pg.wait_for_timeout(300)
        pg.evaluate('window.scrollTo(0, document.body.scrollHeight)'); pg.wait_for_timeout(500)
        floating = pg.is_visible('.to-top')
        pg.click('.top-link a'); pg.wait_for_timeout(900)
        check('Back to top (floating button and end-of-post link)', floating and pg.evaluate('scrollY') == 0)
        ctx.close()

        # 9. Every theme: the settings control still works (restores what was saved)
        ctx, pg = fresh(b, base)
        pg.evaluate("s=>localStorage.setItem('still.settings.v1',JSON.stringify(s))", {'scheme': 'lavender', 'bell': 'gong', 'duration': '45'})
        pg.reload(); pg.wait_for_timeout(400)
        check('saved settings are restored on load',
              pg.input_value('#schemeSelect') == 'lavender' and pg.input_value('#bellSelect') == 'gong' and pg.input_value('#durationSelect') == '45')
        ctx.close()
        # 10. Kitchen timer
        ctx, pg = fresh(b, base)
        pg.click('#moreBtn'); pg.click('[data-open="kitchen"]'); pg.wait_for_timeout(200)
        pg.click('#ktChips button >> nth=0'); pg.fill('#ktLabel', 'Eggs'); pg.click('#ktStart'); pg.wait_for_timeout(500)
        pg.click('#ktSave')
        pg.fill('#ktLabel', 'Tea'); pg.click('#ktChips button >> nth=1'); pg.click('#ktStart'); pg.wait_for_timeout(300)
        cards = pg.evaluate("document.querySelectorAll('#ktList > *').length")
        check('kitchen timer: two timers run at once, tab title shows the soonest',
              cards == 2 and 'Eggs' in pg.title() or 'Tea' in pg.title(), (cards, pg.title()))
        pg.reload(); pg.wait_for_timeout(400)
        check('kitchen timers survive a reload', pg.evaluate("document.querySelectorAll('#ktList > *').length") == 2)
        ctx.close()
        # 11. Breathing: optional second counter
        ctx, pg = fresh(b, base)
        pg.click('#tabBtnBreathe')
        off = not pg.is_checked('#breathCountToggle')
        pg.evaluate("()=>{const e=document.getElementById('breathCountToggle');e.checked=true;e.dispatchEvent(new Event('change',{bubbles:true}))}")
        pg.wait_for_timeout(500); pg.reload(); pg.wait_for_timeout(400); pg.click('#tabBtnBreathe')
        check('Breathe: Count seconds is off by default, and the choice is remembered', off and pg.is_checked('#breathCountToggle'))
        ctx.close()
        # 12. Breathing circle holds still when the device asks for reduced motion
        ctx = b.new_context(service_workers='block', viewport={'width': 420, 'height': 900}, reduced_motion='reduce')
        ctx.add_init_script("localStorage.setItem('mj.consent.v1','accepted');")
        pg = ctx.new_page(); pg.goto(base + '/index.html'); pg.wait_for_timeout(400); pg.click('#tabBtnBreathe')
        t = "getComputedStyle(document.querySelector('.breath-circle')).transform"
        before = pg.evaluate(t); pg.click('#breathPlayBtn'); pg.wait_for_timeout(1500)
        check('Breathe: with reduced motion the circle does not change size', pg.evaluate(t) == before, (before, pg.evaluate(t)))
        pg.click('#breathPlayBtn'); ctx.close()
        # 13. Hide the time on the Timer ring
        ctx, pg = fresh(b, base)
        pg.click('.eye-btn'); pg.wait_for_timeout(300)
        blurred = pg.evaluate("getComputedStyle(document.getElementById('timeDisplay')).filter").startswith('blur')
        pg.reload(); pg.wait_for_timeout(400)
        check('Timer: the eye button blurs the time, and the choice is remembered',
              blurred and pg.evaluate("document.body.classList.contains('time-hidden')"))
        ctx.close()
        b.close()
    srv.shutdown()
    failed = results.count(False)
    print(f'\n{len(results) - failed} passed, {failed} failed')
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    main()
