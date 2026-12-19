import subprocess, time, re, os, sys
from playwright.sync_api import sync_playwright

here = os.path.dirname(os.path.abspath(__file__))
srv = subprocess.Popen(['node', os.path.join(here, 'devserver.mjs')], stdout=subprocess.PIPE, text=True)
port = re.search(r'PORT=(\d+)', srv.stdout.readline()).group(1)
base = f'http://127.0.0.1:{port}'
fails = 0
def ok(c, m):
    global fails
    print(('OK   ' if c else 'FAIL ') + m)
    if not c: fails += 1

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 390, 'height': 844})
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        csp = []
        pg.on('console', lambda m: 'Content Security Policy' in m.text and csp.append(m.text))
        pg.add_init_script('window.__psaNow = () => Date.parse("2026-12-10T10:00:00Z")')
        pg.route('**/fonts.googleapis.com/**', lambda r: r.abort())
        pg.route('**/fonts.gstatic.com/**', lambda r: r.abort())

        pg.goto(base + '/')
        pg.wait_for_selector('.cal-day')
        def cell(label):
            return pg.locator(f'button.cal-day[aria-label="{label}"]')
        ok(pg.locator('.nav').inner_text().startswith('Přihlásit'), 'nepřihlášený vidí odkaz Přihlásit se / Registrace')
        ok(cell('středa 16. 12.').count() == 1 and cell('středa 30. 12.').count() == 1, 'kalendář obsahuje středy 16. 12. a 30. 12.')
        # bez uzávěrky jde vybrat i den, který už proběhl
        late = ctx.new_page()
        late.add_init_script('window.__psaNow = () => Date.parse("2026-12-20T10:00:00Z")')
        late.route('**/fonts.googleapis.com/**', lambda r: r.abort())
        late.route('**/fonts.gstatic.com/**', lambda r: r.abort())
        late.goto(base + '/')
        late.wait_for_selector('.cal-day')
        ok(late.locator('button.cal-day[aria-label="neděle 13. 12."]').count() == 1 and late.locator('.cal-day.closed').count() == 0, 'bez uzávěrky: proběhlý den 13. 12. jde pořád vybrat')
        ok('Uzávěrka' not in late.locator('body').inner_text(), 'bez uzávěrky: stránka o uzávěrce nepíše')
        late.close()
        # výběr 3 termínů bez přihlášení
        def pick(label, t):
            cell(label).click(); pg.locator('.panel .slot').nth(t).click()
        pick('neděle 13. 12.', 0)   # ne 13.12. 12:00
        ok(cell('pondělí 14. 12.').evaluate('e => e.classList.contains("blocked")'), 'po výběru 13.12. je pondělí 14.12. zablokované')
        cell('pondělí 14. 12.').click()
        ok(pg.locator('.panel .slot').count() == 3 and all(pg.locator('.panel .slot').nth(i).is_disabled() for i in range(3)), 'zablokovaný den: všechny tři časy jsou nevybratelné')
        ok('nejde vybrat' in pg.locator('.panel .hint').inner_text(), 'zablokovaný den vysvětlí proč')
        pick('úterý 15. 12.', 1)   # út 15.12. 16:00
        pick('čtvrtek 17. 12.', 0)   # čt 17.12. 9:00
        ok(cell('pátek 18. 12.').evaluate('e => e.classList.contains("blocked")'), 'po výběru 17.12. je pátek 18.12. zablokovaný')
        ok(cell('neděle 20. 12.').evaluate('e => !e.classList.contains("blocked")'), 'neděle 20.12. (sobota mezi) zůstává volná')
        cell('čtvrtek 17. 12.').click(); pg.locator('.panel .slot').nth(0).click()   # odznačit 17.12.
        ok(cell('pátek 18. 12.').evaluate('e => !e.classList.contains("blocked")'), 'po odznačení 17.12. je pátek zase volný')
        pick('čtvrtek 17. 12.', 0)   # čt 17.12. 9:00 znovu
        ok('1 500' in pg.locator('.tot').inner_text().replace(' ', ' ').replace('\n', ' '), 'cena 3 × 500 = 1 500 Kč')
        ok(pg.locator('#tc').count() == 0, 'podmínky jsou vypnuté (nejsou v configu)')
        pg.locator('.bar .btn').click()
        pg.wait_for_url('**/login.html**')
        ok('login.html' in pg.url, 'platba bez přihlášení pošle na přihlášení')
        pg.screenshot(path='/tmp/ui_login.png')
        # registrace
        pg.get_by_role('tab', name='Nová registrace').click()
        pg.fill('input[autocomplete=name]', 'Honza Novák')
        pg.fill('input[type=email]', 'honza@x.cz')
        pg.fill('input[type=tel]', '+420 777 111 222')
        pg.fill('input[type=password]', 'heslo1234')
        pg.get_by_role('button', name='VYTVOŘIT ÚČET').click()
        pg.wait_for_url(base + '/')
        pg.wait_for_selector('.cal-day')
        ok(pg.locator('.nav').inner_text().startswith('Můj účet · Honza Novák'), 'po registraci jsem přihlášený')
        ok('null' not in pg.locator('body').inner_text() and 'undefined' not in pg.locator('body').inner_text(), 'na stránce není null/undefined')
        ok(pg.locator('.chosen li').count() == 3, 'výběr se po přihlášení obnovil (3 termíny)')
        pg.screenshot(path='/tmp/ui_index.png')
        # platba
        pg.locator('.bar .btn').click()
        pg.wait_for_url('**/ucet.html**')
        pg.wait_for_selector('.tbl')
        ok(pg.locator('.ok-badge').count() == 1, 'po platbě: PLATBA PŘIJATA')
        ok(pg.locator('.tbl tbody tr').count() == 3, 'přehled ukazuje 3 zaplacené tréninky')
        print('  řádky:', [r.replace('\n', ' | ') for r in pg.locator('.tbl tbody tr').all_inner_texts()])
        print('  souhrn:', pg.locator('.sum').inner_text().replace(' ', ' '))
        pg.screenshot(path='/tmp/ui_ucet.png')
        # zpět na výběr: zaplacené termíny jsou označené
        pg.get_by_text('← Výběr termínů').click()
        pg.wait_for_selector('.cal-day.paid')
        ok(pg.locator('.cal-day.paid').count() == 3, 'v kalendáři jsou 3 dny označené jako zaplacené')
        pg.locator('.cal-day.paid').first.click()
        ok(pg.locator('.panel .slot.paid').first.is_disabled(), 'zaplacený termín nejde znovu vybrat')
        # odhlášení a nový login
        pg.get_by_text('Odhlásit').click()
        pg.locator('.nav a', has_text='Přihlásit').wait_for()
        ok(pg.locator('.nav').inner_text().startswith('Přihlásit'), 'po odhlášení zase Přihlásit se')
        pg.goto(base + '/ucet.html')
        pg.wait_for_url('**/login.html**')
        pg.fill('input[type=email]', 'honza@x.cz')
        pg.fill('input[type=password]', 'spatne')
        pg.get_by_role('button', name='PŘIHLÁSIT SE').click()
        pg.wait_for_selector('.msg.bad')
        ok('Špatný e-mail nebo heslo' in pg.locator('.msg').inner_text(), 'špatné heslo ukáže chybu')
        pg.fill('input[type=password]', 'heslo1234')
        pg.get_by_role('button', name='PŘIHLÁSIT SE').click()
        pg.wait_for_url('**/ucet.html**')
        pg.wait_for_selector('.tbl')
        ok(pg.locator('.tbl tbody tr').count() == 3, 'po novém přihlášení je přehled zachovaný')
        # admin
        pg.goto(base + '/admin.html')
        pg.fill('input[type=password]', 'tajne-heslo')
        pg.get_by_role('button', name='OTEVŘÍT').click()
        pg.wait_for_selector('.tbl')
        ok('Honza Novák' in pg.locator('main').inner_text(), 'admin seznam ukazuje účastníka')
        pg.screenshot(path='/tmp/ui_admin.png', full_page=True)
        ok(csp == [], 'žádné porušení CSP na žádné stránce (index, login, účet, admin) ' + str(csp))
        # odhlášení po 10 minutách nečinnosti (falešné hodiny prohlížeče)
        def clock_page(url):
            p2 = ctx.new_page()
            p2.route('**/fonts.googleapis.com/**', lambda r: r.abort())
            p2.route('**/fonts.gstatic.com/**', lambda r: r.abort())
            p2.clock.install()
            p2.goto(base + url)
            return p2
        idle = clock_page('/ucet.html')
        idle.wait_for_selector('.tbl')
        idle.clock.fast_forward('11:00')
        idle.wait_for_url('**/login.html**')
        ok('idle=1' in idle.url and 'next=/ucet.html' in idle.url, 'po 11 minutách nečinnosti: přesměrování na přihlášení')
        idle.wait_for_selector('.msg')
        ok('odhlášen po 10 minutách' in idle.locator('.msg').inner_text(), 'přihlašovací stránka vysvětlí, proč jsi odhlášen')
        idle.goto(base + '/ucet.html')
        idle.wait_for_url('**/login.html**')
        ok(True, 'odhlášení je skutečné: účet bez nového přihlášení nejde otevřít')
        idle.close()
        # aktivní člověk zůstane přihlášený a stránka prodlužuje přihlášení na serveru
        idle = ctx.new_page()
        pings = []
        idle.on('request', lambda r: '/api/keepalive' in r.url and pings.append(r.url))
        idle.route('**/fonts.googleapis.com/**', lambda r: r.abort())
        idle.route('**/fonts.gstatic.com/**', lambda r: r.abort())
        idle.clock.install()
        idle.goto(base + '/login.html')
        idle.fill('input[type=email]', 'honza@x.cz'); idle.fill('input[type=password]', 'heslo1234')
        idle.get_by_role('button', name='PŘIHLÁSIT SE').click()
        idle.wait_for_url(base + '/')
        idle.wait_for_selector('.cal-day')
        idle.clock.fast_forward('00:01')
        for _ in range(6):
            idle.mouse.move(50 + _ * 10, 60)
            idle.clock.fast_forward('02:00')
            idle.wait_for_timeout(150)
        ok(idle.url == base + '/' and idle.locator('.nav').inner_text().startswith('Můj účet'), 'aktivní člověk po 12 minutách zůstává přihlášený')
        ok(len(pings) >= 3, f'stránka při aktivitě prodlužuje přihlášení (keepalive voláno {len(pings)}×)')
        idle.clock.fast_forward('11:00')
        idle.wait_for_url('**/login.html**')
        ok('idle=1' in idle.url, 'hlavní stránka: po 11 minutách bez pohybu odhlášení')
        idle.close()
        # admin: po 10 minutách nečinnosti zmizí heslo i seznam
        idle = clock_page('/admin.html')
        idle.fill('input[type=password]', 'tajne-heslo')
        idle.get_by_role('button', name='OTEVŘÍT').click()
        idle.wait_for_selector('.tbl')
        idle.clock.fast_forward('11:00')
        idle.wait_for_selector('input[type=password]')
        ok('Honza' not in idle.locator('main').inner_text() and 'Odhlášeno po 10 minutách' in idle.locator('main').inner_text(), 'admin po 10 minutách nečinnosti: seznam zmizel, chce znovu heslo')
        ok(idle.evaluate("() => sessionStorage.getItem('adminKey')") is None, 'admin: heslo je smazané z prohlížeče')
        idle.close()
        # CSP opravdu platí: vložený inline skript se nespustí
        blocked = ctx.new_page()
        blocked.goto(base + '/login.html')
        ran = blocked.evaluate("() => { window.__x = 0; const s = document.createElement('script'); s.textContent = 'window.__x = 1'; document.body.append(s); return window.__x }")
        ok(ran == 0, 'CSP blokuje vložený inline skript')
        blocked.close()
        ok(errs == [], 'žádné JS chyby ' + str(errs))
        b.close()
finally:
    srv.terminate()
sys.exit(1 if fails else 0)
