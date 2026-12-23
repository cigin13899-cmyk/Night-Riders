NIGHT RIDERS — MVP SOURCE v1.0

ŠTA JE UKLJUČENO
- Mobilni web/PWA interfejs (jedan kod za Android, iPhone i web browser).
- Besplatna registracija/prijava e-mailom preko Supabase Auth.
- Javni profili i automobili; članovi mogu da uređuju samo svoje podatke.
- Objavljivanje okupljanja i prijava članova na događaje.
- Mapa Srbije (OpenStreetMap/Leaflet) i LIVE lokacije samo za prijavljene članove.
- LIVE je dobrovoljan, koordinate se zaokružuju na približno 1 km, zapis ističe za 3 minuta, a isključivanjem se briše.
- SQL šema i RLS pravila u schema.sql.

ŠTA NIJE AUTOMATSKI ZAVRŠENO
Ovaj paket je izvorni MVP koji treba povezati sa stvarnim Supabase projektom i postaviti na HTTPS hosting. Nije već objavljena internet aplikacija i nije APK/IPA. Potrebno je testiranje registracije, e-mail potvrde, baze, lokacije, pravila privatnosti i moderacije pre javnog puštanja.

KAKO POVEZATI BACKEND (sa telefona može preko Chrome-a)
1. Otvori https://supabase.com i napravi nalog/projekat (free plan za početak).
2. U projektu otvori SQL Editor, nalepi ceo sadržaj fajla schema.sql i klikni Run.
3. U Project Settings > API kopiraj Project URL i anon/publishable key. NIKADA ne kopiraj service_role ključ.
4. Kopiraj config.example.js u novi fajl config.js i unesi URL i anon/publishable key.
5. U Authentication > URL Configuration podesi Site URL na adresu budućeg sajta i dozvoljene redirect URL adrese.
6. Postavi sve fajlove na HTTPS hosting (npr. Netlify ili Vercel). Uključujući config.js. Ne objavljuj ključ service_role.
7. Testiraj registraciju, potvrdu e-maila, prijavu, profil, automobil, kreiranje događaja, prijavu na događaj i uključivanje/isključivanje LIVE lokacije.

VAŽNE NAPOMENE
- Google nalog sam po sebi nije hosting ni backend.
- Javni prikaz: događaji/profili/automobili; pisanje i LIVE: samo prijavljeni članovi. LIVE je ograničen RLS pravilima na prijavljene članove.
- Koordinate LIVE se zaokružuju na 2 decimale; to je približno 1 km, ali stvarna preciznost varira. Korisnik mora ručno da uključi deljenje.
- Za produkciju dodati prijavljivanje zloupotreba, administratorsku moderaciju, blokiranje korisnika, brisanje naloga/podataka, pravila privatnosti i uslove korišćenja. SQL trenutno daje osnovne politike, nije kompletan sistem moderacije.
- Supabase i hosting imaju svoje uslove i moguće limite/naplatu. Besplatno članstvo u aplikaciji ne znači da infrastruktura nema troškove.
- Za Google Play i Apple App Store potrebni su posebni developerski nalozi i dodatni koraci. PWA može prvo da radi preko browsera i da se doda na početni ekran.

BEZBEDNOST
Ne šalji mi lozinke, privatne ključeve, service_role ključ, SMS kodove ni e-mail verifikacione linkove. Ako želiš pomoć oko povezivanja, pošalji samo javni Project URL i anon/publishable key ili ih unesi lokalno u config.js; nikada service_role.
