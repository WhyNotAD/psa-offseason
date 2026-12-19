# PSA – Zimní off-season: registrace a platby

Jednoduchý web na Netlify. Klient se zaregistruje, vybere termíny, zaplatí přes Stripe a na „Můj účet“ vidí přehled zaplacených tréninků. Žádná databáze – účty a platby žijí ve Stripe.

## Jak to funguje

- **Účet** = Stripe Customer (`metadata.psa_account=1`), heslo je uložené jen jako scrypt hash.
- **Přihlášení** = podepsaná cookie `psa_session` (HttpOnly, Secure, 30 dní).
- **Platba** = Stripe Checkout Session navázaná na zákazníka. Termíny jsou v `metadata.slots`. V ostrém režimu se podle počtu vybraných tréninků použije jedna z 10 hotových cen ve Stripe (`prices` v `config.json`, produkty „PSA Winter Program – N tréninků“, 1–10 × 500 Kč). S testovacím klíčem se cena dopočítá, protože ostré ceny v test módu neexistují.
- **Přehled** = výpis zaplacených Checkout Sessions daného zákazníka.
- **Seznam pro trenéry** = `/admin.html` (heslo z `ADMIN_KEY`).
- Cena, dny a časy jsou v `public/config.json` (jediný zdroj pravdy).

## Nasazení (Netlify projekt už existuje: psa-offseason)

Funkce (přihlášení, platba) fungují jen při nasazení přes Netlify CLI nebo Git. Drag & drop stránek je pro ně nespolehlivý.

1. Rozbal zip, otevři terminál ve složce `psa-offseason` (potřebuješ Node.js).
2. `npx netlify-cli login` (otevře prohlížeč, přihlas se)
3. `npx netlify-cli link --id 1fa2e66f-6962-471a-a28c-544b34a4f4ac`
4. V Netlify → Project configuration → Environment variables (scope včetně **Functions**) nastav:
   - `STRIPE_SECRET_KEY`: restricted key s právy *Customers: Write*, *Checkout Sessions: Write*, *PaymentIntents: Read*, *Charges and Refunds: Read*. Nejdřív testovací (`sk_test_…`/`rk_test_…`), po vyzkoušení živý.
   - `SESSION_SECRET`: náhodný řetězec min. 16 znaků (např. `openssl rand -hex 32`).
   - `ADMIN_KEY`: heslo pro `/admin.html`.
5. `npx netlify-cli deploy --prod` (proměnné se projeví až po nasazení).
6. Vyzkoušej platbu testovací kartou `4242 4242 4242 4242`, libovolné budoucí datum a CVC. Seznam je na `/admin.html`.
7. Přepni `STRIPE_SECRET_KEY` na živý klíč a znovu `npx netlify-cli deploy --prod`. Udělej jednu skutečnou platbu a ve Stripe ji vrať.

Chyba „Platbu se nepodařilo vytvořit“ = podívej se do Netlify → Logs → Functions, bývá to chybějící právo klíče.

Klíče nikdy nedávej do repa ani do chatu.

## Uzávěrka, podmínky, vrácení peněz

- **Uzávěrka dne**: `cutoffHour` v `config.json` (výchozí 20 = den předem ve 20:00 pražského času; 24 = o půlnoci před dnem tréninku; `null` = bez uzávěrky, jde objednat i den, který už proběhl). Hlídá to stránka i server.
- **Podmínky** (nepovinné): přidej do `config.json` klíč `"terms": "text podmínek"` a před platbou se objeví zaškrtávátko se souhlasem. Bez klíče se nic nezobrazuje.
- **Místo konání** (nepovinné): `"location"` v `config.json`, prázdné = nezobrazuje se.
- **Vrácení peněz**: plně vrácená platba ve Stripe se přestane počítat (klientovi zmizí z přehledu, uvolní se den, zmizí ze seznamu pro trenéry). Částečné vrácení nic neuvolní.

## Změna programu

Změna ceny za trénink = nové ceny ve Stripe a nová ID v `prices` (jinak se v ostrém režimu bere stará cena).

Uprav `public/config.json` (dny, časy, cena `price`, `maxSessions`, `location`) a nasaď znovu. Dny musí mít formát `YYYY-MM-DD`, časy `H:MM`.

## Omezení

- Zapomenuté heslo: není e-mailová služba, heslo se resetuje ručně.
- Bez ověření e-mailu a bez limitu pokusů o přihlášení (scrypt je zpomaluje).
- Platby jdou na účet, ke kterému patří `STRIPE_SECRET_KEY`.

## Testy

```
node test/run.mjs      # API proti falešnému Stripe
python3 test/ui.py     # celý tok v prohlížeči (Playwright)
node test/devserver.mjs  # lokální server s falešným Stripe
```

## Zabezpečení

- **Hesla**: v databázi (Stripe) je jen scrypt hash se solí, nikdy heslo samotné.
- **Přihlášení**: podepsaná cookie (HttpOnly, Secure, SameSite). Platí 10 minut od poslední aktivity, nejdéle 24 hodin. Stránka při aktivitě volá `/api/keepalive`, po 10 minutách bez pohybu odhlásí (`public/idle.js`). Admin po 10 minutách nečinnosti zapomene heslo i seznam.
- **Hlavičky** (`netlify.toml`): přísná CSP (jen vlastní skripty, žádný inline skript, proto jsou skripty v `public/*.js`), `X-Frame-Options: DENY`, HSTS, `nosniff`, Referrer-Policy, Permissions-Policy.
- **Hádání hesel**: přihlášení, platba a admin seznam mají omezení 20 požadavků za minutu z jedné IP (Netlify `rateLimit` v configu funkce).
- **Tajemství** (`STRIPE_SECRET_KEY`, `SESSION_SECRET`, `ADMIN_KEY`) jsou jen v Netlify, nikdy v repu. `ADMIN_KEY` ať je dlouhé (aspoň 12 znaků).
