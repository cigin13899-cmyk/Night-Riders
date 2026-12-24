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
3. Zvanična kontakt e-mail adresa je mikija1994@gmail.com i uneta je u privacy.html, terms.html i delete-account.html.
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

ANDROID / GOOGLE PLAY
- Android wrapper koristi Capacitor 9.2.1.
- Paket aplikacije: rs.nightriders.app. Ovaj ID ne treba menjati nakon prvog Play objavljivanja.
- Android preview build: .github/workflows/android-preview.yml. Ručno pokretanje je dostupno u GitHub Actions; APK se preuzima iz Artifacts.
- Potpisani Google Play AAB: .github/workflows/android-release.yml.
- Za release workflow vlasnik repozitorijuma mora bezbedno da doda GitHub Actions secrets: ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS i ANDROID_KEY_PASSWORD. Keystore se nikada ne čuva u repozitorijumu.
- Google Play nalog, identifikacija vlasnika, store listing, testiranje i finalno slanje na pregled obavljaju se kroz Play Console.
- Store listing tekst je pripremljen u PLAY_STORE_LISTING_SR.txt.

DOKUMENTI ZA OBJAVLJIVANJE
- PLAY_STORE_LISTING_SR.txt — pripremljen tekst za Play Store stranicu.
- PLAY_CONSOLE_CHECKLIST_SR.txt — koraci za privatnost, Data Safety, UGC, testiranje i potpisivanje.
- assets/logo.svg i assets/feature-graphic.svg — izvorni store grafički materijal.
- .github/workflows/store-assets.yml — generiše PNG ikonu 512×512 i feature graphic 1024×500 kao GitHub Actions artifact.

- ANDROID_SIGNING_GUIDE_SR.txt — bezbedno generisanje upload keystore-a i podešavanje GitHub Actions secrets.
- Android LIVE koristi samo približnu lokaciju (zaokruženu na tri decimale) i coarse location permission; ne traži fine/background location permission.
