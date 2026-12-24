NIGHT RIDERS — aplikacija za auto-entuzijaste

PROJEKAT
NIGHT RIDERS je besplatna zajednica auto-entuzijasta u Srbiji. Aplikacija radi kao mobilni web/PWA i trenutno je objavljena preko GitHub Pages:
https://cigin13899-cmyk.github.io/Night-Riders/

FUNKCIJE
- Registracija i prijava e-mailom preko Supabase Auth.
- Profili članova i profili automobila.
- NIGHT GARAGE sa fotografijama vozila.
- NIGHT MAP / LIVE lokacije koje član dobrovoljno uključuje; približna lokacija ima kratko vreme važenja.
- NIGHT MEETUPS sa kreiranjem događaja i prijavama dolaska.
- NIGHT CHAT, NIGHT SOCIAL, lajkovi, komentari i obaveštenja.
- Pretraga članova.
- Prijava neprimerenog sadržaja i blokiranje članova (potrebna aktivacija moderation.sql).
- Politika privatnosti: https://cigin13899-cmyk.github.io/Night-Riders/privacy.html
- Uslovi korišćenja: https://cigin13899-cmyk.github.io/Night-Riders/terms.html

SUPABASE
Projekat koristi Supabase. U repozitorijumu se nalaze:
- schema.sql — osnovna baza i RLS pravila.
- social_features.sql — društvene objave, lajkovi, komentari i storage bucket.
- social_notifications.sql — obaveštenja za lajkove i komentare.
- moderation.sql — prijava sadržaja i blokiranje članova.

Javni zahtev za brisanje naloga: https://cigin13899-cmyk.github.io/Night-Riders/delete-account.html

Za funkciju brisanja naloga:
- Supabase Edge Function iz supabase/functions/delete-account/index.ts.
- Konfiguracija je u supabase/config.toml.
- Funkciju je potrebno postaviti u Supabase projektu kao delete-account. Funkcija proverava JWT prijavljenog korisnika, briše njegove fotografije iz member-media, a zatim briše Auth nalog; povezani redovi baze brišu se preko FK cascade pravila.
- Nikada ne stavljati service_role ključ u web aplikaciju. Edge Function koristi server-side SUPABASE_SERVICE_ROLE_KEY.

PRE JAVNOG OBJAVLJIVANJA
1. Pokrenuti moderation.sql u Supabase SQL Editor-u.
2. Postaviti Edge Function delete-account u Supabase i proveriti brisanje probnog naloga.
3. Uneti zvaničnu kontakt e-mail adresu u privacy.html i terms.html.
4. Proveriti sve funkcije na stvarnim Android uređajima i sporijoj mreži.
5. Završiti Google Play listing, Data safety, content rating, screenshots, store icon i potpisani Android App Bundle.
6. Proveriti Google Play pravila za UGC, privatnost, brisanje naloga i testiranje.

BEZBEDNOST
- U config.js se koristi samo javni Supabase publishable/anon ključ.
- Nikada ne objavljivati service_role ključ, lozinke, verifikacione kodove ili privatne tokene.
- LIVE lokacija je dobrovoljna. Korisnik treba da je uključi samo kada to želi i kada je bezbedno.
- Aplikacija ne podržava niti promoviše ulične trke ili opasnu vožnju.

NAPOMENA
Besplatno članstvo ne znači da su hosting, baza ili Google Play infrastruktura nužno besplatni. Objavljivanje na Google Play zahteva poseban Play Console nalog, Android paket, potpisivanje, proveru pravila i odobrenje Google-a.
