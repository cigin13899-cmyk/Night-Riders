const db = window.supabase.createClient(
  window.NR_CONFIG.SUPABASE_URL,
  window.NR_CONFIG.SUPABASE_ANON_KEY
);

let user = null;
let map = null;
let markers = [];
let localPositionMarker = null;
let installPrompt = null;
let liveWatcher = null;
let liveRefreshTimer = null;
let mapRefreshTimer = null;
let lastKnownPosition = null;
let lastPublishedAt = 0;

let chatChannel = null;
let chatMessages = [];
let chatProfiles = {};

let editingEventId = null;

/* NIGHT RIDERS OBAVEŠTENJA */

let notifications = [];
let notificationsChannel = null;
let notificationsPanelOpen = false;
let notificationsFilter = "all";
let notificationDismissBound = false;
let notificationPreviousFocus = null;
let blockedUserIds = new Set();
let garageFavoritesOnly = false;

const $ = id => document.getElementById(id);

function message(text) {
  const toast = $("toast");
  if (!toast) return;

  toast.textContent = text;
  toast.style.display = "block";

  clearTimeout(message.timer);

  message.timer = setTimeout(() => {
    toast.style.display = "none";
  }, 3500);
}

function showTab(tab) {
  const targetView = $(tab);
  if (!targetView?.classList.contains("view")) return;

  // Svaka nova sekcija počinje od vrha, uz glatko pomeranje.
  window.scrollTo({ top: 0, behavior: "smooth" });

  document.querySelectorAll(".view").forEach(view => {
    const active = view.id === tab;
    view.classList.toggle("active", active);
    view.setAttribute("aria-hidden", String(!active));
  });

  document.querySelectorAll("nav button[data-tab]").forEach(button => {
    const active = button.dataset.tab === tab;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });

  const announcement = $("nrPageAnnouncement");
  if (announcement) {
    const heading = targetView.querySelector("h1, h2");
    announcement.textContent = heading?.textContent?.trim() || "NIGHT RIDERS";
  }

  if (tab === "home") loadHomeDashboard();

  if (tab === "mapView") {
    if (!map) initializeMap();
    if (map) {
      setTimeout(() => map.invalidateSize(), 180);
      loadLiveLocations();
    }
  }

  if (tab === "garage") loadGarage();

  if (tab === "community") {
    loadPrivateInbox();
    loadMembers();
    loadChat();
    loadSocialFeed();
  }

  if (tab === "events") loadMeetups();
  if (tab === "world") createNightWorld();
}

function setupPageAnnouncements() {
  if ($("nrPageAnnouncement")) return;
  const region = document.createElement("div");
  region.id = "nrPageAnnouncement";
  region.className = "nr-sr-only";
  region.setAttribute("role", "status");
  region.setAttribute("aria-live", "polite");
  region.setAttribute("aria-atomic", "true");
  region.textContent = "NIGHT RIDERS";
  document.body.appendChild(region);

  document.querySelectorAll(".view").forEach(view => {
    view.setAttribute("aria-hidden", String(!view.classList.contains("active")));
  });
  document.querySelectorAll("nav button[data-tab]").forEach(button => {
    if (button.classList.contains("active")) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
}

function updateAccount() {
  $("authCard")?.classList.toggle("hidden", !!user);
  $("profileCard")?.classList.toggle("hidden", !user);

  if ($("signedInAs")) {
    $("signedInAs").textContent = user
      ? "Prijavljen: " + user.email
      : "";
  }
}

function clearAccountPrivateUI() {
  ["pName", "pCity", "pBio", "carName", "carYear", "carEngine"].forEach(id => {
    const field = $(id);
    if (field) field.value = "";
  });

  ["profilePhoto", "garagePhotos"].forEach(id => {
    const field = $(id);
    if (field) field.value = "";
  });

  const avatar = $("profileAvatar");
  if (avatar) {
    avatar.replaceChildren();
    avatar.textContent = "◉";
  }

  const inbox = $("nrPrivateInbox");
  if (inbox) inbox.textContent = "Prijavi se da vidiš prijatelje i privatne razgovore.";

  if ($("liveStatus")) $("liveStatus").textContent = "LIVE je isključen.";
  renderProfileProgress();
}

async function register() {
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;

  if (!email || password.length < 8) {
    return message("Unesi ispravan email i lozinku od najmanje 8 karaktera.");
  }

  const { data, error } = await db.auth.signUp({
    email,
    password,
    options: {
      data: {
        username: email.split("@")[0],
        display_name: email.split("@")[0]
      }
    }
  });

  if (error) return message(error.message);

  user = data.user;

  if (data.session) {
    await loadEverything();
    message("Uspešna registracija!");
  } else {
    message("Proveri email i potvrdi registraciju.");
  }
}

async function login() {
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;

  const { data, error } = await db.auth.signInWithPassword({
    email,
    password
  });

  if (error) return message(error.message);

  user = data.user;
  await loadEverything();
  message("Uspešno si prijavljen!");
}

async function logout() {
  const button = $("signOut");
  if (button) {
    button.disabled = true;
    button.textContent = "ODJAVLJIVANJE...";
  }

  try {
    // Brisanje LIVE zapisa je najbolje-effort: ne sme da spreči odjavu.
    if (user) {
      const { error: liveError } = await db.from("live_locations")
        .delete()
        .eq("user_id", user.id);
      if (liveError) console.warn("LIVE zapis nije obrisan pri odjavi:", liveError);
    }

    // Privatni prikaz i realtime veze čistimo tek kada Supabase potvrdi odjavu.
    const { error } = await db.auth.signOut();
    if (error) throw error;

    stopLiveWatcher();
    stopChatRealtime();
    stopNotificationsRealtime();

    user = null;
    chatMessages = [];
    chatProfiles = {};
    notifications = [];
    notificationsPanelOpen = false;
    clearAccountPrivateUI();

    updateAccount();
    renderNotifications();
    message("Uspešno si se odjavio.");
    showTab("home");
    await loadEverything();
  } catch (error) {
    console.error("Odjava:", error);
    message("Odjava nije uspela. Proveri internet vezu i pokušaj ponovo.");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "ODJAVI SE";
    }
  }
}

async function deleteMyAccount() {
  if (!user) return message("Prvo se prijavi.");
  const confirmed = window.confirm(
    "Da li sigurno želiš trajno da obrišeš NIGHT RIDERS nalog? Ova radnja ne može da se poništi."
  );
  if (!confirmed) return;

  const phrase = window.prompt('Za potvrdu upiši OBRISI:');
  if (phrase !== "OBRISI") {
    message("Brisanje naloga je otkazano.");
    return;
  }

  const button = $("deleteAccount");
  if (button) {
    button.disabled = true;
    button.textContent = "BRISANJE NALOGA...";
  }

  try {
    const { error } = await db.functions.invoke("delete-account", {
      method: "POST"
    });
    if (error) throw error;

    await db.auth.signOut().catch(() => {});
    user = null;
    stopLiveWatcher();
    stopChatRealtime();
    stopNotificationsRealtime();
    message("Nalog i povezani podaci su obrisani.");
    window.setTimeout(() => window.location.reload(), 900);
  } catch (error) {
    console.error("Brisanje naloga:", error);
    message("Brisanje nije uspelo. Proveri da li je funkcija za brisanje postavljena u Supabase.");
    if (button) {
      button.disabled = false;
      button.textContent = "OBRIŠI MOJ NALOG";
    }
  }
}

async function loadProfile() {
  if (!user) return;

  const { data, error } = await db
    .from("profiles")
    .select("display_name,city,bio,avatar_path")
    .eq("id", user.id)
    .maybeSingle();

  if (error) return message(error.message);

  $("pName").value = data?.display_name || "";
  $("pCity").value = data?.city || "";
  $("pBio").value = data?.bio || "";

  const avatar = $("profileAvatar");

  if (avatar) {
    avatar.replaceChildren();

    if (data?.avatar_path) {
      const img = document.createElement("img");
      img.src = publicPhotoUrl(data.avatar_path);
      img.alt = "Fotografija profila";
      avatar.appendChild(img);
    } else {
      avatar.textContent = "◉";
    }
  }
  renderProfileProgress();
}

async function saveProfile() {
  if (!user) return message("Prvo se prijavi.");

  const { error } = await db.from("profiles").upsert({
    id: user.id,
    display_name: $("pName").value.trim() || "Novi član",
    city: $("pCity").value.trim(),
    bio: $("pBio").value.trim()
  }, { onConflict: "id" });

  if (error) return message(error.message);

  message("Profil je sačuvan!");
  await loadMembers();
}

async function uploadProfilePhoto() {
  if (!user) return message("Prvo se prijavi.");

  const file = $("profilePhoto").files[0];
  if (!file) return message("Izaberi fotografiju.");

  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type) || file.size > 5 * 1024 * 1024) {
    return message("Izaberi JPG, PNG, WEBP ili GIF sliku manju od 5 MB.");
  }

  const path = `${user.id}/profile/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;

  const { error: uploadError } = await db.storage
    .from("member-media")
    .upload(path, file, { upsert: true });

  if (uploadError) return message(uploadError.message);

  const { error } = await db.from("profiles")
    .update({ avatar_path: path })
    .eq("id", user.id);

  if (error) return message(error.message);

  $("profilePhoto").value = "";
  await loadProfile();
  await loadMembers();

  message("Fotografija profila je sačuvana!");
}

async function loadCars() {
  if (!user) return;

  const { data, error } = await db
    .from("cars")
    .select("make,model,make_model,year,engine")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) return message(error.message);

  $("carName").value = data?.make_model || [data?.make, data?.model].filter(Boolean).join(" ") || "";
  $("carYear").value = data?.year || "";
  $("carEngine").value = data?.engine || "";
  renderProfileProgress();
}

async function saveCar() {
  if (!user) return message("Prvo se prijavi.");

  const button = $("saveCar");
  const nameField = $("carName");
  const yearField = $("carYear");
  const engineField = $("carEngine");
  const name = nameField?.value.trim() || "";
  const yearText = yearField?.value.trim() || "";
  const year = yearText ? Number(yearText) : null;
  const engine = engineField?.value.trim() || "";

  if (!name) {
    nameField?.focus();
    return message("Unesi marku i model automobila.");
  }
  if (yearText && (!Number.isInteger(year) || year < 1950 || year > new Date().getFullYear() + 1)) {
    yearField?.focus();
    return message("Unesi ispravno godište automobila.");
  }

  if (button) {
    button.disabled = true;
    button.textContent = "ČUVAM AUTOMOBIL...";
  }

  try {
    const payload = {
      user_id: user.id,
      // U aktivnoj Supabase tabeli postoji i obavezna kolona "make".
      // Čuvamo pun naziv u oba polja radi kompatibilnosti sa starom i novom šemom.
      make: name,
      model: name,
      make_model: name,
      year,
      engine
    };

    // Sačuvaj po jedinstvenom user_id i odmah zatraži potvrdu upisanog reda.
    const { data, error } = await db.from("cars")
      .upsert(payload, { onConflict: "user_id" })
      .select("user_id,make,model,make_model,year,engine")
      .single();

    if (error) throw error;
    if (!data || data.user_id !== user.id || (data.make_model || [data.make, data.model].filter(Boolean).join(" ")) !== name || data.make !== name || data.model !== name) {
      throw new Error("Baza nije potvrdila čuvanje automobila. Pokušaj ponovo.");
    }

    // Ponovo učitaj podatke iz baze da polja prikazuju stvarno sačuvane vrednosti.
    await loadCars();
    await Promise.all([loadLiveLocations(), loadGarage()]);
    message("Automobil je uspešno sačuvan: " + data.make_model + (data.year ? " • " + data.year : ""));
  } catch (error) {
    console.error("Čuvanje automobila:", error);
    message("Automobil nije sačuvan: " + (error?.message || "Nepoznata greška"));
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "SAČUVAJ AUTOMOBIL";
    }
  }
}

/* MAPA I LIVE VOZAČI */

function initializeMap() {
  if (!window.L || map || !$("map")) return;

  map = L.map("map").setView([44.0, 20.9], 7);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap"
  }).addTo(map);
}


function centerMapOnMe() {
  if (!map) return message("Mapa trenutno nije dostupna.");
  if (!navigator.geolocation) return message("Ovaj uređaj ne podržava GPS lokaciju.");
  const button = $("nrMapLocate");
  if (button) {
    button.disabled = true;
    button.textContent = "PRONALAZIM LOKACIJU…";
  }
  navigator.geolocation.getCurrentPosition(position => {
    const lat = Number(position.coords.latitude);
    const lon = Number(position.coords.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      message("Lokacija nije mogla biti očitana.");
    } else {
      map.setView([lat, lon], 14, { animate: true });
      if (localPositionMarker) map.removeLayer(localPositionMarker);
      localPositionMarker = L.circleMarker([lat, lon], {
        radius: 9, color: "#fff", weight: 3, fillColor: "#f0182d", fillOpacity: 1
      }).addTo(map).bindPopup("Tvoja trenutna pozicija — prikazana samo na ovom uređaju.");
      localPositionMarker.openPopup();
      message("Mapa je centrirana na tvoju poziciju. Lokacija nije objavljena.");
    }
    if (button) {
      button.disabled = false;
      button.textContent = "⌖ CENTRIRAJ MOJU POZICIJU";
    }
  }, error => {
    const reasons = {
      1: "Dozvoli pristup lokaciji u podešavanjima pregledača.",
      2: "GPS lokacija trenutno nije dostupna.",
      3: "Isteklo je vreme za očitavanje lokacije."
    };
    message(reasons[error.code] || "Lokacija nije dostupna.");
    if (button) {
      button.disabled = false;
      button.textContent = "⌖ CENTRIRAJ MOJU POZICIJU";
    }
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 });
}

function clearMarkers() {
  if (!map) return;

  markers.forEach(marker => map.removeLayer(marker));
  markers = [];
}

function makeDriverPopup(name, car, city, isMe) {
  const wrapper = document.createElement("div");

  const heading = document.createElement("b");
  heading.textContent = isMe ? "TI — " + name : name;
  wrapper.appendChild(heading);

  const vehicle = document.createElement("p");
  vehicle.textContent = car || "Automobil nije dodat";
  wrapper.appendChild(vehicle);

  if (city) {
    const location = document.createElement("small");
    location.textContent = city;
    wrapper.appendChild(location);
  }

  const status = document.createElement("p");
  status.textContent = "● LIVE";
  status.style.color = "#ef2638";
  wrapper.appendChild(status);

  return wrapper;
}

function makeDriverIcon(name, car, isMe) {
  const wrapper = document.createElement("div");

  wrapper.style.cssText =
    "display:flex;flex-direction:column;align-items:center;min-width:110px;transform:translateY(-3px);";

  const label = document.createElement("div");

  label.style.cssText =
    "background:#090a0d;border:1px solid #ef2638;border-radius:7px;padding:4px 8px;color:white;font-size:12px;font-weight:900;white-space:nowrap;text-align:center;box-shadow:0 2px 9px #000;";

  label.textContent = isMe ? "★ " + name : name;
  wrapper.appendChild(label);

  const carLabel = document.createElement("div");

  carLabel.style.cssText =
    "background:#1b1d23;color:#ff6976;border:1px solid #ef2638;border-radius:5px;padding:3px 6px;margin-top:3px;font-size:10px;font-weight:bold;max-width:145px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";

  carLabel.textContent = car || "Automobil nije dodat";
  wrapper.appendChild(carLabel);

  const vehicleIcon = document.createElement("div");
  vehicleIcon.textContent = "🚘";

  vehicleIcon.style.cssText =
    "font-size:29px;line-height:34px;text-shadow:0 2px 5px #000;margin-top:1px;";

  wrapper.appendChild(vehicleIcon);

  return L.divIcon({
    className: "nr-driver-marker",
    html: wrapper.outerHTML,
    iconSize: [150, 78],
    iconAnchor: [75, 76]
  });
}

async function loadLiveLocations() {
  if (!user || !map) return;

  const { data: locations, error } = await db
    .from("live_locations")
    .select("user_id,lat_approx,lon_approx,latitude,longitude,expires_at,share_until")
    .gt("share_until", new Date().toISOString());

  if (error) {
    console.error("LIVE učitavanje:", error);
    message("LIVE učitavanje: " + error.message);
    return;
  }

  clearMarkers();

  if (!locations?.length) return;

  const ids = [...new Set(locations.map(item => item.user_id))];

  const [profilesResult, carsResult] = await Promise.all([
    db.from("profiles")
      .select("id,display_name,city,avatar_path")
      .in("id", ids),

    db.from("cars")
      .select("user_id,make_model,year,engine")
      .in("user_id", ids)
  ]);

  if (profilesResult.error) {
    message("Greška profila: " + profilesResult.error.message);
    return;
  }

  if (carsResult.error) {
    message("Greška automobila: " + carsResult.error.message);
    return;
  }

  const profiles = Object.fromEntries(
    (profilesResult.data || []).map(item => [item.id, item])
  );

  const cars = Object.fromEntries(
    (carsResult.data || []).map(item => [item.user_id, item])
  );

  locations.forEach(location => {
    const lat = location.latitude ?? location.lat_approx;
    const lon = location.longitude ?? location.lon_approx;

    if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) {
      return;
    }

    const profile = profiles[location.user_id] || {};
    const car = cars[location.user_id] || {};
    const isMe = location.user_id === user.id;

    const name = profile.display_name || "NIGHT RIDERS član";

    const vehicle = [
      car.make_model,
      car.year,
      car.engine
    ].filter(Boolean).join(" • ");

    const icon = makeDriverIcon(name, vehicle, isMe);

    const marker = L.marker(
      [Number(lat), Number(lon)],
      { icon }
    ).addTo(map);

    marker.bindPopup(
      makeDriverPopup(name, vehicle, profile.city, isMe)
    );

    markers.push(marker);
  });
}

/* LIVE LOKACIJA — PRECIZNIJI GPS */

function stopLiveWatcher() {
  if (liveWatcher !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(liveWatcher);
  }

  liveWatcher = null;

  if (liveRefreshTimer) {
    clearInterval(liveRefreshTimer);
    liveRefreshTimer = null;
  }

  lastKnownPosition = null;
  lastPublishedAt = 0;
}

async function publishLivePosition(position, force = false) {
  if (!user) return;

  lastKnownPosition = position;

  const now = Date.now();

  if (!force && now - lastPublishedAt < 15000) return;

  const latitude = Number(position.coords.latitude.toFixed(3));
  const longitude = Number(position.coords.longitude.toFixed(3));
  // LIVE zapis automatski ističe za 2 minuta ako aplikacija prestane da šalje lokaciju.
  const expiresAt = new Date(now + 2 * 60 * 1000).toISOString();

  const { error } = await db.from("live_locations").upsert({
    user_id: user.id,
    lat_approx: latitude,
    lon_approx: longitude,
    latitude: latitude,
    longitude: longitude,
    expires_at: expiresAt,
    share_until: expiresAt,
    updated_at: new Date().toISOString()
  }, { onConflict: "user_id" });

  if (error) {
    message("LIVE greška: " + error.message);
    return;
  }

  lastPublishedAt = now;

  if ($("liveStatus")) {
    $("liveStatus").textContent =
      "LIVE je uključen. Deli se samo približna lokacija." +
      (Number.isFinite(position.coords.accuracy)
        ? " Tačnost GPS-a: oko " + Math.round(position.coords.accuracy) + " m."
        : "");
  }

  if (map) {
    map.setView([latitude, longitude], 13);
  }

  await loadLiveLocations();
}

function startLive() {
  if (!user) {
    message("Prvo se prijavi.");
    showTab("profile");
    return;
  }

  if (!navigator.geolocation) {
    return message("GPS lokacija nije dostupna.");
  }

  if (liveWatcher !== null) {
    return message("LIVE je već uključen.");
  }

  const consent = window.confirm(
    "Uključuješ NIGHT RIDERS LIVE. Članovi koji koriste mapu videće tvoju približnu lokaciju i automobil. Lokacija se zaokružuje, automatski ističe nakon 2 minuta bez ažuriranja i možeš je odmah obrisati dugmetom ISKLJUČI LIVE. Nastaviti?"
  );
  if (!consent) return;

  if ($("liveStatus")) {
    $("liveStatus").textContent = "Tražim tvoju lokaciju...";
  }

  liveWatcher = navigator.geolocation.watchPosition(
    async position => {
      lastKnownPosition = position;
      await publishLivePosition(position);
    },
    async error => {
      let text = "Nije moguće očitati lokaciju.";

      if (error.code === 1) {
        text = "Dozvoli pristup lokaciji u podešavanjima telefona.";
      } else if (error.code === 2) {
        text = "Lokacija nije dostupna. Proveri GPS.";
      } else if (error.code === 3) {
        text = "GPS nije odgovorio. Pokušaj ponovo.";
      }

      stopLiveWatcher();
      if (user) {
        const { error: cleanupError } = await db.from("live_locations")
          .delete()
          .eq("user_id", user.id);
        if (cleanupError) console.error("LIVE čišćenje:", cleanupError);
      }
      if ($("liveStatus")) $("liveStatus").textContent = text;
      message(text);
      await loadLiveLocations();
    },
    {
      enableHighAccuracy: false,
      maximumAge: 10000,
      timeout: 30000
    }
  );

  liveRefreshTimer = setInterval(async () => {
    if (lastKnownPosition && user) {
      await publishLivePosition(lastKnownPosition, true);
    }
  }, 15000);
}

async function stopLive() {
  stopLiveWatcher();

  if (!user) return message("Prvo se prijavi.");

  const { error } = await db.from("live_locations")
    .delete()
    .eq("user_id", user.id);

  if (error) return message(error.message);

  if ($("liveStatus")) {
    $("liveStatus").textContent = "LIVE je isključen.";
  }

  message("LIVE lokacija je obrisana!");
  await loadLiveLocations();
}

function publicPhotoUrl(path) {
  if (!path) return "";

  return db.storage
    .from("member-media")
    .getPublicUrl(path).data.publicUrl;
}

/* NIGHT GARAGE — PROFILI AUTOMOBILA */

function garageStyles() {
  if ($("nrGarageStyles")) return;

  const style = document.createElement("style");
  style.id = "nrGarageStyles";

  style.textContent = `
    .garage-item {
      cursor:pointer;
      overflow:hidden;
      transition:transform .2s,border-color .2s;
    }
    .garage-item:hover {
      transform:translateY(-3px);
      border-color:#ef2638;
    }
    .garage-photo {
      height:190px;
      overflow:hidden;
      background:#101218;
      display:flex;
      align-items:center;
      justify-content:center;
    }
    .garage-photo img {
      width:100%;
      height:100%;
      object-fit:cover;
    }
    .nr-garage-overlay {
      position:fixed;
      inset:0;
      z-index:99999;
      background:rgba(0,0,0,.92);
      display:flex;
      align-items:center;
      justify-content:center;
      padding:12px;
      overflow:auto;
    }
    .nr-garage-window {
      background:#111319;
      border:1px solid #393d46;
      border-radius:14px;
      width:min(850px,100%);
      max-height:95vh;
      overflow:auto;
      padding:18px;
      color:white;
      position:relative;
    }
    .nr-garage-close {
      position:sticky;
      top:0;
      float:right;
      z-index:3;
      background:#a71929;
      color:white;
      border:0;
      border-radius:8px;
      padding:9px 14px;
      cursor:pointer;
    }
    .nr-garage-cover {
      width:100%;
      max-height:390px;
      object-fit:cover;
      border-radius:10px;
      background:#08090c;
    }
    .nr-garage-gallery {
      display:grid;
      grid-template-columns:repeat(auto-fill,minmax(125px,1fr));
      gap:10px;
      margin:15px 0;
    }
    .nr-garage-photo {
      position:relative;
      min-width:0;
      border:1px solid #383c45;
      border-radius:9px;
      overflow:hidden;
      background:#08090c;
    }
    .nr-garage-photo img {
      width:100%;
      height:115px;
      object-fit:cover;
      display:block;
      cursor:zoom-in;
    }
    .nr-garage-photo.dragging {
      opacity:.35;
      border:2px dashed #ef2638;
    }
    .nr-garage-photo.drag-over {
      border:2px solid #ef2638;
    }
    .nr-garage-photo-actions {
      display:flex;
      flex-wrap:wrap;
      gap:4px;
      padding:5px;
    }
    .nr-garage-photo-actions button {
      flex:1;
      min-width:40px;
      padding:6px 4px;
      font-size:11px;
    }
    .nr-garage-fields {
      display:grid;
      grid-template-columns:repeat(2,minmax(0,1fr));
      gap:9px;
    }
    .nr-garage-fields input,
    .nr-garage-fields textarea {
      width:100%;
      box-sizing:border-box;
      background:#080a0e;
      color:white;
      border:1px solid #3b404b;
      border-radius:7px;
      padding:11px;
    }
    .nr-garage-fields textarea {
      grid-column:1/-1;
      min-height:90px;
    }
    .nr-garage-actions {
      display:flex;
      flex-wrap:wrap;
      gap:8px;
      margin:12px 0;
    }
    .nr-garage-actions button {
      flex:1;
      min-width:130px;
    }
    .nr-garage-lightbox {
      position:fixed;
      inset:0;
      z-index:100001;
      background:rgba(0,0,0,.97);
      display:flex;
      align-items:center;
      justify-content:center;
      padding:12px;
    }
    .nr-garage-lightbox img {
      max-width:95vw;
      max-height:88vh;
      object-fit:contain;
    }
    .nr-garage-lightbox button {
      position:absolute;
      top:15px;
      right:15px;
      background:#a71929;
      color:white;
      border:0;
      border-radius:8px;
      padding:10px 14px;
    }
    @media(max-width:550px) {
      .nr-garage-fields {grid-template-columns:1fr;}
      .nr-garage-fields textarea {grid-column:auto;}
      .nr-garage-window {padding:12px;}
      .garage-photo {height:155px;}
    }
  `;

  document.head.appendChild(style);
}

async function getGaragePhotos(carId) {
  let result = await db
    .from("garage_photos")
    .select("id,car_id,user_id,storage_path,created_at,sort_order")
    .eq("car_id", carId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  if (result.error) {
    result = await db
      .from("garage_photos")
      .select("id,car_id,user_id,storage_path,created_at")
      .eq("car_id", carId)
      .order("created_at", { ascending: true });
  }

  return result;
}

function closeGarageProfile() {
  $("nrGarageOverlay")?.remove();
}

function openGarageLightbox(url, photos = [], currentIndex = 0) {
  $("nrGarageLightbox")?.remove();

  const box = document.createElement("div");
  box.id = "nrGarageLightbox";
  box.className = "nr-garage-lightbox";

  const img = document.createElement("img");
  img.src = url;
  img.alt = "Fotografija automobila";

  const close = document.createElement("button");
  close.textContent = "ZATVORI";
  close.addEventListener("click", () => box.remove());

  box.addEventListener("click", event => {
    if (event.target === box) box.remove();
  });

  box.append(img, close);

  if (photos.length > 1) {
    const previous = document.createElement("button");
    previous.textContent = "‹";
    previous.style.cssText =
      "left:12px;right:auto;top:50%;font-size:30px;padding:5px 16px;";

    previous.addEventListener("click", () => {
      currentIndex = (currentIndex - 1 + photos.length) % photos.length;
      img.src = publicPhotoUrl(photos[currentIndex].storage_path);
    });

    const next = document.createElement("button");
    next.textContent = "›";
    next.style.cssText =
      "right:12px;top:50%;font-size:30px;padding:5px 16px;";

    next.addEventListener("click", () => {
      currentIndex = (currentIndex + 1) % photos.length;
      img.src = publicPhotoUrl(photos[currentIndex].storage_path);
    });

    box.append(previous, next);
  }

  document.body.appendChild(box);
}

async function saveGaragePhotoOrder(photos) {
  if (!user) return;

  for (let index = 0; index < photos.length; index++) {
    const { error } = await db
      .from("garage_photos")
      .update({ sort_order: index })
      .eq("id", photos[index].id)
      .eq("user_id", user.id);

    if (error) {
      message("Redosled fotografija nije sačuvan: " + error.message);
      return false;
    }
  }

  return true;
}


async function shareGarageCar(car) {
  if (!car?.id) return;
  const url = new URL(window.location.href);
  url.hash = "nr-car-" + car.id;
  const payload = {
    title: "NIGHT RIDERS GARAGE — " + (car.make_model || "Automobil"),
    text: [car.make_model || "Automobil", car.year || "", car.engine || ""].filter(Boolean).join(" • "),
    url: url.toString()
  };
  if (navigator.share) {
    try { await navigator.share(payload); return; }
    catch (error) { if (error?.name === "AbortError") return; }
  }
  try {
    await navigator.clipboard.writeText(url.toString());
    message("Link automobila je kopiran!");
  } catch {
    window.prompt("Kopiraj link automobila:", url.toString());
  }
}

async function openGarageProfile(carId) {
  garageStyles();
  closeGarageProfile();

  const { data: car, error } = await db
    .from("garage_cars")
    .select("*")
    .eq("id", carId)
    .single();

  if (error || !car) {
    return message("Automobil nije pronađen.");
  }

  const [{ data: photos, error: photosError }, { data: profile }] =
    await Promise.all([
      getGaragePhotos(carId),
      db.from("profiles")
        .select("display_name,city")
        .eq("id", car.user_id)
        .maybeSingle()
    ]);

  if (photosError) return message(photosError.message);

  const gallery = photos || [];
  const isOwner = !!user && user.id === car.user_id;

  const overlay = document.createElement("div");
  overlay.id = "nrGarageOverlay";
  overlay.className = "nr-garage-overlay";

  const windowBox = document.createElement("div");
  windowBox.className = "nr-garage-window";

  const close = document.createElement("button");
  close.className = "nr-garage-close";
  close.textContent = "✕ ZATVORI";
  close.addEventListener("click", closeGarageProfile);

  const title = document.createElement("h2");
  title.textContent = car.make_model || "Automobil";

  const owner = document.createElement("p");
  owner.className = "notice";
  owner.textContent =
    "Vlasnik: " + (profile?.display_name || "NIGHT RIDERS član") +
    (profile?.city ? " • " + profile.city : "");

  const details = document.createElement("p");
  details.className = "small";
  details.textContent =
    [car.year, car.engine].filter(Boolean).join(" • ") ||
    "Detalji nisu navedeni.";

  const shareCar = document.createElement("button");
  shareCar.type = "button";
  shareCar.className = "nr-garage-share";
  shareCar.textContent = "↗ PODELI AUTOMOBIL";
  shareCar.addEventListener("click", () => shareGarageCar(car));

  const cover = document.createElement("img");
  cover.className = "nr-garage-cover";
  cover.alt = car.make_model || "Automobil";

  if (gallery.length) {
    cover.src = publicPhotoUrl(gallery[0].storage_path);
    cover.addEventListener("click", () =>
      openGarageLightbox(cover.src, gallery, 0)
    );
  } else {
    cover.style.display = "none";
  }

  const descriptionHeading = document.createElement("h3");
  descriptionHeading.textContent = "O AUTOMOBILU";

  const description = document.createElement("p");
  description.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere;";
  description.textContent = car.description || "Vlasnik još nije dodao opis.";

  const galleryHeading = document.createElement("h3");
  galleryHeading.textContent = "GALERIJA (" + gallery.length + ")";

  const galleryBox = document.createElement("div");
  galleryBox.className = "nr-garage-gallery";

  function renderGallery() {
    galleryBox.replaceChildren();

    gallery.forEach((photo, index) => {
      const item = document.createElement("div");
      item.className = "nr-garage-photo";
      item.draggable = isOwner;
      item.dataset.index = index;

      const img = document.createElement("img");
      img.src = publicPhotoUrl(photo.storage_path);
      img.alt = "Fotografija automobila " + (index + 1);

      img.addEventListener("click", () =>
        openGarageLightbox(img.src, gallery, index)
      );

      item.appendChild(img);

      if (isOwner) {
        item.addEventListener("dragstart", event => {
          event.dataTransfer.setData("text/plain", String(index));
          item.classList.add("dragging");
        });

        item.addEventListener("dragend", () => {
          item.classList.remove("dragging");
          galleryBox.querySelectorAll(".drag-over").forEach(el =>
            el.classList.remove("drag-over")
          );
        });

        item.addEventListener("dragover", event => {
          event.preventDefault();
          item.classList.add("drag-over");
        });

        item.addEventListener("dragleave", () => {
          item.classList.remove("drag-over");
        });

        item.addEventListener("drop", async event => {
          event.preventDefault();
          item.classList.remove("drag-over");

          const from = Number(event.dataTransfer.getData("text/plain"));
          const to = index;

          if (!Number.isInteger(from) || from === to) return;

          const moved = gallery.splice(from, 1)[0];
          gallery.splice(to, 0, moved);

          const saved = await saveGaragePhotoOrder(gallery);
          if (!saved) return;

          renderGallery();
          cover.src = publicPhotoUrl(gallery[0]?.storage_path || "");
          message("Redosled fotografija je sačuvan.");
        });

        const actions = document.createElement("div");
        actions.className = "nr-garage-photo-actions";

        const coverButton = document.createElement("button");
        coverButton.className = "secondary";
        coverButton.textContent = index === 0 ? "NASLOVNA ★" : "NASLOVNA";
        coverButton.disabled = index === 0;

        coverButton.addEventListener("click", async () => {
          const moved = gallery.splice(index, 1)[0];
          gallery.unshift(moved);

          const saved = await saveGaragePhotoOrder(gallery);
          if (!saved) return;

          cover.src = publicPhotoUrl(gallery[0].storage_path);
          renderGallery();
          message("Naslovna fotografija je promenjena.");
        });

        const deleteButton = document.createElement("button");
        deleteButton.textContent = "OBRIŠI";
        deleteButton.style.background = "#8d1724";

        deleteButton.addEventListener("click", async () => {
          if (!confirm("Da li sigurno želiš da obrišeš ovu fotografiju?")) {
            return;
          }

          const { error } = await db.from("garage_photos")
            .delete()
            .eq("id", photo.id)
            .eq("user_id", user.id);

          if (error) return message(error.message);

          await db.storage.from("member-media")
            .remove([photo.storage_path]);

          gallery.splice(index, 1);
          await saveGaragePhotoOrder(gallery);

          if (gallery.length) {
            cover.style.display = "block";
            cover.src = publicPhotoUrl(gallery[0].storage_path);
          } else {
            cover.style.display = "none";
          }

          renderGallery();
          galleryHeading.textContent = "GALERIJA (" + gallery.length + ")";
          message("Fotografija je obrisana.");

          await loadGarage();
        });

        actions.append(coverButton, deleteButton);
        item.appendChild(actions);
      }

      galleryBox.appendChild(item);
    });

    galleryHeading.textContent = "GALERIJA (" + gallery.length + ")";
  }

  renderGallery();

  windowBox.append(
    close,
    title,
    owner,
    details,
    shareCar,
    cover,
    descriptionHeading,
    description,
    galleryHeading,
    galleryBox
  );

  if (isOwner) {
    const editHeading = document.createElement("h3");
    editHeading.textContent = "UREDI AUTOMOBIL";

    const fields = document.createElement("div");
    fields.className = "nr-garage-fields";

    const nameInput = document.createElement("input");
    nameInput.placeholder = "Marka i model";
    nameInput.value = car.make_model || "";

    const yearInput = document.createElement("input");
    yearInput.placeholder = "Godište";
    yearInput.type = "number";
    yearInput.value = car.year || "";

    const engineInput = document.createElement("input");
    engineInput.placeholder = "Motor";
    engineInput.value = car.engine || "";

    const descriptionInput = document.createElement("textarea");
    descriptionInput.placeholder = "Opis automobila...";
    descriptionInput.value = car.description || "";

    fields.append(nameInput, yearInput, engineInput, descriptionInput);

    const editActions = document.createElement("div");
    editActions.className = "nr-garage-actions";

    const saveButton = document.createElement("button");
    saveButton.textContent = "SAČUVAJ IZMENE";

    saveButton.addEventListener("click", async () => {
      const makeModel = nameInput.value.trim();

      if (!makeModel) return message("Unesi marku i model.");

      saveButton.disabled = true;

      const { error } = await db.from("garage_cars")
        .update({
          make_model: makeModel,
          year: Number(yearInput.value) || null,
          engine: engineInput.value.trim(),
          description: descriptionInput.value.trim()
        })
        .eq("id", car.id)
        .eq("user_id", user.id);

      saveButton.disabled = false;

      if (error) return message("Izmena nije uspela: " + error.message);

      title.textContent = makeModel;

      details.textContent =
        [Number(yearInput.value) || "", engineInput.value.trim()]
          .filter(Boolean).join(" • ");

      description.textContent =
        descriptionInput.value.trim() || "Vlasnik još nije dodao opis.";

      message("Podaci automobila su sačuvani!");
      await loadGarage();
    });

    const uploadHeading = document.createElement("h3");
    uploadHeading.textContent = "DODAJ FOTOGRAFIJE";

    const uploadInput = document.createElement("input");
    uploadInput.type = "file";
    uploadInput.accept = "image/*";
    uploadInput.multiple = true;
    uploadInput.style.cssText = "width:100%;margin:8px 0;";

    const uploadButton = document.createElement("button");
    uploadButton.textContent = "DODAJ U GALERIJU";

    uploadButton.addEventListener("click", async () => {
      const files = [...uploadInput.files];

      if (!files.length) return message("Izaberi fotografije.");

      if (files.some(file =>
        !file.type.startsWith("image/") ||
        file.size > 5 * 1024 * 1024
      )) {
        return message("Svaka fotografija mora biti slika manja od 5 MB.");
      }

      uploadButton.disabled = true;

      let added = 0;

      for (const file of files) {
        const path =
          `${user.id}/${car.id}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;

        const { error: uploadError } = await db.storage
          .from("member-media")
          .upload(path, file);

        if (uploadError) {
          message("Greška pri slanju fotografije: " + uploadError.message);
          continue;
        }

        const { error: insertError } = await db
          .from("garage_photos")
          .insert({
            car_id: car.id,
            user_id: user.id,
            storage_path: path,
            sort_order: gallery.length + added
          });

        if (insertError) {
          await db.storage.from("member-media").remove([path]);
          message("Greška pri čuvanju fotografije: " + insertError.message);
          continue;
        }

        added++;
      }

      uploadButton.disabled = false;
      uploadInput.value = "";

      if (added) {
        message("Dodato fotografija: " + added);
        await openGarageProfile(car.id);
        await loadGarage();
      }
    });

    const deleteCarButton = document.createElement("button");
    deleteCarButton.textContent = "OBRIŠI AUTOMOBIL";
    deleteCarButton.style.background = "#8d1724";

    deleteCarButton.addEventListener("click", async () => {
      if (!confirm("Da li sigurno želiš da obrišeš automobil i njegove fotografije?")) {
        return;
      }

      const { data: carPhotos, error: fetchError } = await db
        .from("garage_photos")
        .select("id,storage_path")
        .eq("car_id", car.id);

      if (fetchError) return message(fetchError.message);

      const { error: photoDeleteError } = await db
        .from("garage_photos")
        .delete()
        .eq("car_id", car.id)
        .eq("user_id", user.id);

      if (photoDeleteError) return message(photoDeleteError.message);

      if (carPhotos?.length) {
        await db.storage.from("member-media")
          .remove(carPhotos.map(photo => photo.storage_path));
      }

      const { error: carDeleteError } = await db
        .from("garage_cars")
        .delete()
        .eq("id", car.id)
        .eq("user_id", user.id);

      if (carDeleteError) {
        return message("Automobil nije obrisan: " + carDeleteError.message);
      }

      closeGarageProfile();
      message("Automobil je obrisan iz Garaže.");
      await loadGarage();
    });

    editActions.append(saveButton, deleteCarButton);

    windowBox.append(
      editHeading,
      fields,
      editActions,
      uploadHeading,
      uploadInput,
      uploadButton
    );

    const dragNote = document.createElement("p");
    dragNote.className = "notice";
    dragNote.textContent =
      "Fotografije možeš prevući mišem/prstom da promeniš njihov redosled. Prva fotografija je naslovna.";

    windowBox.appendChild(dragNote);
  }

  overlay.addEventListener("click", event => {
    if (event.target === overlay) closeGarageProfile();
  });

  windowBox.addEventListener("click", event => event.stopPropagation());

  overlay.appendChild(windowBox);
  document.body.appendChild(overlay);

  const escapeHandler = event => {
    if (event.key === "Escape") {
      closeGarageProfile();
      document.removeEventListener("keydown", escapeHandler);
    }
  };

  document.addEventListener("keydown", escapeHandler);
}

function getGarageFavorites() {
  try {
    const saved = JSON.parse(localStorage.getItem("nrGarageFavorites") || "[]");
    return new Set(Array.isArray(saved) ? saved.filter(id => typeof id === "string") : []);
  } catch { return new Set(); }
}

function toggleGarageFavorite(carId) {
  const favorites = getGarageFavorites();
  if (favorites.has(String(carId))) favorites.delete(String(carId));
  else favorites.add(String(carId));
  try {
    localStorage.setItem("nrGarageFavorites", JSON.stringify([...favorites]));
  } catch {
    message("Favoriti nisu mogli biti sačuvani na ovom uređaju.");
    return;
  }
  loadGarage();
}

async function loadGarage() {
  garageStyles();

  const list = $("garageList");
  if (!list) return;

  list.replaceChildren();

  const { data: cars, error } = await db
    .from("garage_cars")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    list.textContent = "Greška pri učitavanju Garaže: " + error.message;
    return;
  }

  await refreshBlockedUsers();
  const visibleCars = (cars || []).filter(car => !blockedUserIds.has(car.user_id));

  if (!visibleCars.length) {
    list.textContent = "Još nema automobila u Garaži. Budi prvi!";
    return;
  }

  const userIds = [...new Set(visibleCars.map(car => car.user_id))];

  const { data: profiles } = await db
    .from("profiles")
    .select("id,display_name,city")
    .in("id", userIds);

  const names = Object.fromEntries(
    (profiles || []).map(profile => [
      profile.id,
      { displayName: profile.display_name || "NIGHT RIDERS", city: profile.city || "" }
    ])
  );

  // Ukloni prethodne kontrole pre ponovnog renderovanja da se ne dupliraju.
  ["nrGarageSearch", "nrGarageCount"].forEach(id => $(id)?.remove());
  list.parentElement.querySelector(".nr-garage-favorites-toggle")?.remove();
  const garageSearch = document.createElement("input");
  garageSearch.id = "nrGarageSearch";
  garageSearch.className = "field";
  garageSearch.type = "search";
  garageSearch.maxLength = 100;
  garageSearch.placeholder = "Pretraži marku, model, motor ili vlasnika...";
  garageSearch.setAttribute("aria-label", "Pretraga NIGHT GARAGE automobila");
  const garageCount = document.createElement("p");
  garageCount.id = "nrGarageCount";
  garageCount.className = "notice";
  garageCount.style.margin = "8px 0 12px";
  const favoritesToggle = document.createElement("button");
  favoritesToggle.type = "button";
  favoritesToggle.className = "nr-garage-favorites-toggle secondary";
  favoritesToggle.textContent = garageFavoritesOnly ? "★ PRIKAŽI SVE" : "☆ SAMO MOJI FAVORITI";
  favoritesToggle.setAttribute("aria-pressed", String(garageFavoritesOnly));
  favoritesToggle.addEventListener("click", () => {
    garageFavoritesOnly = !garageFavoritesOnly;
    loadGarage();
  });
  list.parentElement.insertBefore(garageSearch, list);
  list.parentElement.insertBefore(favoritesToggle, list);
  list.parentElement.insertBefore(garageCount, list);

  for (const car of visibleCars) {
    const { data: photos } = await getGaragePhotos(car.id);
    const gallery = photos || [];

    const card = document.createElement("div");
    card.className = "garage-item";
    card.setAttribute("role", "button");
    card.tabIndex = 0;

    const photo = document.createElement("div");
    photo.className = "garage-photo";

    if (gallery.length) {
      const img = document.createElement("img");
      img.src = publicPhotoUrl(gallery[0].storage_path);
      img.alt = car.make_model || "Automobil";
      img.loading = "lazy";
      img.decoding = "async";
      photo.appendChild(img);
    } else {
      photo.textContent = "🚘";
      photo.style.fontSize = "55px";
    }

    const info = document.createElement("div");
    info.className = "garage-info";

    const name = document.createElement("b");
    name.textContent = car.make_model || "Automobil";

    const details = document.createElement("p");
    details.className = "small";
    details.textContent =
      [car.year, car.engine].filter(Boolean).join(" • ");

    const owner = document.createElement("p");
    owner.className = "notice";
    const ownerProfile = names[car.user_id] || { displayName: "NIGHT RIDERS", city: "" };
    owner.textContent =
      "Član: " + ownerProfile.displayName + (ownerProfile.city ? " • " + ownerProfile.city : "");

    const extra = document.createElement("p");
    extra.className = "notice";
    extra.textContent = gallery.length
      ? "📷 " + gallery.length + " fotografija • Otvori profil automobila"
      : "Otvori profil automobila";

    info.append(name, details, owner, extra);

    const favorite = document.createElement("button");
    favorite.type = "button";
    favorite.className = "nr-garage-favorite";
    const isFavorite = getGarageFavorites().has(String(car.id));
    favorite.textContent = isFavorite ? "★ SAČUVANO U FAVORITIMA" : "☆ DODAJ U FAVORITE";
    favorite.setAttribute("aria-pressed", String(isFavorite));
    favorite.addEventListener("click", event => {
      event.stopPropagation();
      toggleGarageFavorite(String(car.id));
    });
    info.appendChild(favorite);

    if (user && user.id !== car.user_id) {
      const moderation = document.createElement("div");
      moderation.className = "nr-chat-moderation";
      const report = document.createElement("button");
      report.type = "button";
      report.textContent = "PRIJAVI GARAŽU";
      report.addEventListener("click", event => {
        event.stopPropagation();
        reportMemberContent(car.user_id, "profile", car.id);
      });
      const block = document.createElement("button");
      block.type = "button";
      block.textContent = "BLOKIRAJ ČLANA";
      block.addEventListener("click", event => {
        event.stopPropagation();
        blockMember(car.user_id);
      });
      moderation.append(report, block);
      info.appendChild(moderation);
    }

    card.dataset.carId = String(car.id);
    card.id = "nr-car-" + car.id;
    card.dataset.search = [
      car.make_model, car.year, car.engine, car.description, names[car.user_id]?.displayName, names[car.user_id]?.city
    ].filter(Boolean).join(" ").toLocaleLowerCase("sr");
    card.append(photo, info);

    card.addEventListener("click", () => openGarageProfile(car.id));

    card.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openGarageProfile(car.id);
      }
    });

    list.appendChild(card);
  }

  const filterGarage = () => {
    const query = garageSearch.value.trim().toLocaleLowerCase("sr");
    let shown = 0;
    list.querySelectorAll(".garage-item").forEach(card => {
      const matchesSearch = card.dataset.search.includes(query);
      const isFavorite = getGarageFavorites().has(String(card.dataset.carId || ""));
      const match = matchesSearch && (!garageFavoritesOnly || isFavorite);
      card.hidden = !match;
      if (match) shown++;
    });
    garageCount.textContent = shown + " / " + visibleCars.length + " AUTOMOBILA PRIKAZANO" + (garageFavoritesOnly ? " • FAVORITI" : "");
  };
  garageSearch.addEventListener("input", filterGarage);
  filterGarage();

  if (window.location.hash.startsWith("#nr-car-")) {
    const carId = decodeURIComponent(window.location.hash.slice("#nr-car-".length));
    const car = visibleCars.find(item => String(item.id) === carId);
    if (car) {
      window.setTimeout(() => {
        document.getElementById("nr-car-" + carId)?.scrollIntoView({ behavior: "smooth", block: "center" });
        openGarageProfile(carId);
      }, 180);
    }
  }
}

function setupGaragePhotoPreview() {
  const input = $("garagePhotos");
  if (!input || $("nrGaragePhotoPreview")) return;
  const preview = document.createElement("div");
  preview.id = "nrGaragePhotoPreview";
  preview.className = "nr-garage-photo-preview";
  preview.setAttribute("aria-live", "polite");
  input.insertAdjacentElement("afterend", preview);

  input.addEventListener("change", () => {
    preview.replaceChildren();
    const files = [...(input.files || [])];
    if (files.length > 5) {
      input.value = "";
      return message("Možeš izabrati najviše 5 fotografija.");
    }
    if (files.some(file =>
      !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type) ||
      file.size > 5 * 1024 * 1024
    )) {
      input.value = "";
      return message("Izaberi JPG, PNG, WEBP ili GIF fotografije do 5 MB.");
    }
    files.forEach(file => {
      const image = document.createElement("img");
      image.src = URL.createObjectURL(file);
      image.alt = "Pregled fotografije automobila";
      image.onload = () => URL.revokeObjectURL(image.src);
      preview.appendChild(image);
    });
    if (files.length) {
      const count = document.createElement("small");
      count.textContent = files.length + " / 5 FOTOGRAFIJA SPREMNO";
      preview.appendChild(count);
    }
  });
}

async function addGarageCar() {
  if (!user) {
    message("Prvo se prijavi.");
    showTab("profile");
    return;
  }

  const makeModel = $("garageMakeModel").value.trim();
  const year = Number($("garageYear").value) || null;
  const engine = $("garageEngine").value.trim();
  const description = $("garageDescription").value.trim();
  const files = [...$("garagePhotos").files];

  if (!makeModel) return message("Unesi marku i model automobila.");

  if (files.length > 5) {
    return message("Možeš dodati najviše 5 fotografija po automobilu.");
  }

  if (files.some(file =>
    !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type) ||
    file.size > 5 * 1024 * 1024
  )) {
    return message("Svaka fotografija mora biti JPG, PNG, WEBP ili GIF i manja od 5 MB.");
  }

  if (year && (year < 1950 || year > new Date().getFullYear() + 1)) {
    return message("Unesi ispravno godište automobila.");
  }

  if (description.length > 800) {
    return message("Opis automobila može imati najviše 800 karaktera.");
  }

  const { data: car, error } = await db
    .from("garage_cars")
    .insert({
      user_id: user.id,
      // Aktivna baza zahteva kolonu make; make_model ostaje radi prikaza u aplikaciji.
      make: makeModel,
      model: makeModel,
      make_model: makeModel,
      year,
      engine,
      description
    })
    .select()
    .single();

  if (error) return message(error.message);

  for (let index = 0; index < files.length; index++) {
    const file = files[index];

    const path =
      `${user.id}/${car.id}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;

    const { error: uploadError } = await db.storage
      .from("member-media")
      .upload(path, file);

    if (uploadError) {
      message("Automobil je dodat, ali fotografija nije poslata.");
      continue;
    }

    const { error: photoError } = await db
      .from("garage_photos")
      .insert({
        car_id: car.id,
        user_id: user.id,
        storage_path: path,
        sort_order: index
      });

    if (photoError) message(photoError.message);
  }

  $("garageMakeModel").value = "";
  $("garageYear").value = "";
  $("garageEngine").value = "";
  $("garageDescription").value = "";
  $("garagePhotos").value = "";
  $("nrGaragePhotoPreview")?.replaceChildren();

  message("Automobil je dodat u NIGHT GARAGE!");
  await loadGarage();
}


/* NIGHT SOCIAL — OBJAVE, LAJKOVI I KOMENTARI */

function clearSocialImagePreview() {
  const file = $("nrSocialImage");
  const preview = $("nrSocialPreview");
  if (file) file.value = "";
  if (preview) preview.replaceChildren();
  const hint = $("nrSocialFileHint");
  if (hint) hint.textContent = "Fotografija do 8 MB. Dozvoljeni formati: JPG, PNG, WEBP ili GIF.";
}

function createSocialInterface() {
  const community = $("community");
  if (!community || $("nrSocialCard")) return;

  const card = document.createElement("div");
  card.className = "card nr-social-card";
  card.id = "nrSocialCard";

  const heading = document.createElement("div");
  heading.className = "nr-social-heading";
  heading.innerHTML = '<div><small>SHARE YOUR RIDE</small><b>NIGHT <span>SOCIAL</span></b></div><i>COMMUNITY FEED</i>';

  const form = document.createElement("div");
  form.className = "nr-social-compose";

  const caption = document.createElement("textarea");
  caption.id = "nrSocialCaption";
  caption.maxLength = 1000;
  caption.placeholder = "Podeli priču, fotografiju ili trenutak sa puta...";
  caption.setAttribute("aria-label", "Tekst objave");
  const counter = document.createElement("small");
  counter.id = "nrSocialCounter";
  counter.className = "nr-social-hint";
  counter.textContent = "0 / 1000 karaktera";
  caption.addEventListener("input", () => {
    counter.textContent = caption.value.length + " / 1000 karaktera";
  });

  const controls = document.createElement("div");
  controls.className = "nr-social-compose-controls";

  const fileLabel = document.createElement("label");
  fileLabel.className = "nr-social-file-label";
  fileLabel.htmlFor = "nrSocialImage";
  fileLabel.textContent = "＋ DODAJ FOTOGRAFIJU";

  const file = document.createElement("input");
  file.type = "file";
  file.id = "nrSocialImage";
  file.accept = "image/jpeg,image/png,image/webp,image/gif";
  file.hidden = true;

  const publish = document.createElement("button");
  publish.id = "nrSocialPublish";
  publish.type = "button";
  publish.textContent = "OBJAVI ↗";

  const hint = document.createElement("small");
  hint.className = "nr-social-hint";
  hint.id = "nrSocialFileHint";
  hint.textContent = "Fotografija do 8 MB. Dozvoljeni formati: JPG, PNG, WEBP ili GIF.";

  const preview = document.createElement("div");
  preview.id = "nrSocialPreview";
  preview.className = "nr-social-preview";
  preview.setAttribute("aria-live", "polite");

  file.addEventListener("change", () => {
    preview.replaceChildren();
    const selected = file.files?.[0];
    if (!selected) {
      hint.textContent = "Fotografija do 8 MB. Dozvoljeni formati: JPG, PNG, WEBP ili GIF.";
      return;
    }
    if (!["image/jpeg","image/png","image/webp","image/gif"].includes(selected.type) || selected.size > 8 * 1024 * 1024) {
      file.value = "";
      hint.textContent = "Neispravna slika. Izaberi JPG, PNG, WEBP ili GIF do 8 MB.";
      return message("Fotografija mora biti JPG, PNG, WEBP ili GIF i manja od 8 MB.");
    }
    hint.textContent = "Izabrano: " + selected.name;
    const image = document.createElement("img");
    image.src = URL.createObjectURL(selected);
    image.alt = "Pregled fotografije pre objavljivanja";
    image.onload = () => URL.revokeObjectURL(image.src);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "nr-social-preview-remove";
    remove.textContent = "UKLONI SLIKU ✕";
    remove.addEventListener("click", clearSocialImagePreview);
    preview.append(image, remove);
  });
  publish.addEventListener("click", publishSocialPost);

  controls.append(fileLabel, publish);
  form.append(caption, counter, controls, file, hint, preview);

  const feedTitle = document.createElement("div");
  feedTitle.className = "nr-social-feed-title";
  const feedLabel = document.createElement("span");
  feedLabel.textContent = "NAJNOVIJE IZ EKIPE";
  const feedActions = document.createElement("div");
  feedActions.className = "nr-social-feed-actions";
  const feedStatus = document.createElement("i");
  feedStatus.textContent = "● COMMUNITY FEED";
  const refresh = document.createElement("button");
  refresh.type = "button";
  refresh.id = "nrSocialRefresh";
  refresh.className = "nr-social-refresh";
  refresh.textContent = "OSVEŽI ↻";
  refresh.addEventListener("click", async () => {
    refresh.disabled = true;
    refresh.textContent = "UČITAVAM...";
    await loadSocialFeed();
    refresh.disabled = false;
    refresh.textContent = "OSVEŽI ↻";
  });
  feedActions.append(feedStatus, refresh);
  feedTitle.append(feedLabel, feedActions);

  const feedSearch = document.createElement("input");
  feedSearch.id = "nrSocialSearch";
  feedSearch.className = "field nr-social-search";
  feedSearch.type = "search";
  feedSearch.maxLength = 80;
  feedSearch.placeholder = "Pretraži objave, članove ili gradove...";
  feedSearch.setAttribute("aria-label", "Pretraga NIGHT SOCIAL objava");
  feedSearch.addEventListener("input", () => filterSocialFeed());

  const feed = document.createElement("div");
  feed.id = "nrSocialFeed";
  feed.className = "nr-social-feed";
  feed.textContent = "Učitavanje objava...";

  const note = document.createElement("p");
  note.className = "nr-social-note";
  note.textContent = "Budi korektan prema ekipi. Bez opasne vožnje, uvreda i tuđih privatnih podataka.";

  card.append(heading, form, feedTitle, feedSearch, feed, note);
  community.prepend(card);
}

function socialAvatar(profile) {
  const avatar = document.createElement("div");
  avatar.className = "nr-social-avatar";
  if (profile?.avatar_path) {
    const img = document.createElement("img");
    img.src = publicPhotoUrl(profile.avatar_path);
    img.alt = "Profil";
    avatar.appendChild(img);
  } else {
    avatar.textContent = (profile?.display_name || "N").trim().charAt(0).toUpperCase();
  }
  return avatar;
}

function socialTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("sr-RS", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit"
  });
}

async function publishSocialPost() {
  if (!user) {
    message("Prijavi se da bi objavio sadržaj.");
    showTab("profile");
    return;
  }

  const caption = $("nrSocialCaption");
  const fileInput = $("nrSocialImage");
  const button = $("nrSocialPublish");
  const body = caption?.value.trim() || "";
  const file = fileInput?.files?.[0] || null;

  if (!body && !file) return message("Dodaj tekst ili fotografiju u objavu.");
  if (body.length > 1000) return message("Objava može imati najviše 1000 karaktera.");
  if (file && (!["image/jpeg","image/png","image/webp","image/gif"].includes(file.type) || file.size > 8 * 1024 * 1024)) {
    return message("Dozvoljene su JPG, PNG, WEBP ili GIF slike do 8 MB.");
  }

  button.disabled = true;
  button.textContent = "OBJAVLJUJEM...";
  let imagePath = null;

  try {
    if (file) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      imagePath = user.id + "/posts/" + Date.now() + "-" + safeName;
      const { error: uploadError } = await db.storage
        .from("member-media")
        .upload(imagePath, file, { upsert: false, contentType: file.type });
      if (uploadError) throw uploadError;
    }

    const { error } = await db.from("social_posts").insert({
      user_id: user.id,
      body,
      image_path: imagePath
    });
    if (error) throw error;

    caption.value = "";
    $("nrSocialCounter").textContent = "0 / 1000 karaktera";
    clearSocialImagePreview();
    message("Objava je uspešno podeljena!");
    await loadSocialFeed();
  } catch (error) {
    console.error("NIGHT SOCIAL objava:", error);
    message(error.message || "Objava nije sačuvana. Proveri da li je aktivirana NIGHT SOCIAL baza.");
  } finally {
    button.disabled = false;
    button.textContent = "OBJAVI ↗";
  }
}

async function toggleSocialLike(postId, liked) {
  if (!user) return message("Prijavi se da lajkuješ objave.");
  const result = liked
    ? await db.from("social_post_likes").delete().eq("post_id", postId).eq("user_id", user.id)
    : await db.from("social_post_likes").insert({ post_id: postId, user_id: user.id });
  if (result.error) return message(result.error.message);
  await loadSocialFeed();
}

async function submitSocialComment(postId, input, button) {
  if (!user) return message("Prijavi se da komentarišeš.");
  const body = input.value.trim();
  if (!body) return message("Napiši komentar.");
  if (body.length > 500) return message("Komentar može imati najviše 500 karaktera.");
  button.disabled = true;
  const { error } = await db.from("social_post_comments").insert({
    post_id: postId,
    user_id: user.id,
    body
  });
  button.disabled = false;
  if (error) return message(error.message);
  input.value = "";
  await loadSocialFeed();
}

async function deleteSocialPost(postId) {
  if (!user || !confirm("Obrisati ovu objavu?")) return;
  const { data: post, error: readError } = await db
    .from("social_posts").select("image_path").eq("id", postId).eq("user_id", user.id).maybeSingle();
  if (readError) return message(readError.message);
  const { error } = await db.from("social_posts").delete().eq("id", postId).eq("user_id", user.id);
  if (error) return message(error.message);
  if (post?.image_path) {
    const { error: storageError } = await db.storage.from("member-media").remove([post.image_path]);
    if (storageError) console.warn("NIGHT SOCIAL slika nije obrisana:", storageError);
  }
  message("Objava je obrisana.");
  await loadSocialFeed();
}

async function deleteSocialComment(commentId) {
  if (!user || !commentId) return;
  if (!window.confirm("Obrisati svoj komentar?")) return;
  const { error } = await db.from("social_post_comments")
    .delete().eq("id", commentId).eq("user_id", user.id);
  if (error) return message("Komentar nije obrisan: " + error.message);
  message("Komentar je obrisan.");
  await loadSocialFeed();
}

async function refreshBlockedUsers() {
  if (!user) { blockedUserIds = new Set(); return; }
  const { data, error } = await db.from("blocked_users")
    .select("blocked_user_id").eq("blocker_id", user.id);
  if (error) {
    blockedUserIds = new Set();
    if (error.code !== "42P01" && error.code !== "PGRST205") console.warn("Blokirani članovi:", error.message);
    return;
  }
  blockedUserIds = new Set((data || []).map(item => item.blocked_user_id));
}

async function reportMemberContent(reportedUserId, contentType, contentId) {
  if (!user) return message("Prijavi se da prijaviš sadržaj.");
  if (!reportedUserId || reportedUserId === user.id) return;
  const reason = window.prompt("Opiši razlog prijave (uznemiravanje, uvrede, neprimeren sadržaj ili drugo):");
  if (!reason || reason.trim().length < 3) return message("Prijava je otkazana ili je razlog prekratak.");
  const { error } = await db.from("user_reports").insert({
    reporter_id: user.id, reported_user_id: reportedUserId,
    content_type: contentType, content_id: contentId ? String(contentId) : null,
    reason: reason.trim().slice(0, 500)
  });
  if (error) return message("Prijava nije poslata. Proveri da li je aktiviran moderation.sql.");
  message("Prijava je poslata administratoru na pregled.");
}

async function blockMember(targetUserId) {
  if (!user) return message("Prijavi se da blokiraš člana.");
  if (!targetUserId || targetUserId === user.id) return;
  if (!window.confirm("Blokirati ovog člana? Njegove objave i poruke biće sakrivene kod tebe.")) return;
  const { error } = await db.from("blocked_users").insert({ blocker_id: user.id, blocked_user_id: targetUserId });
  if (error && error.code !== "23505") return message("Blokiranje nije uspelo. Proveri da li je aktiviran moderation.sql.");
  await refreshBlockedUsers();
  message("Član je blokiran.");
  await Promise.all([loadSocialFeed(), loadChat(), loadMeetups(), loadMembers(), loadGarage()]);
}

function openSocialImage(src, altText) {
  if (!src) return;
  document.getElementById("nrSocialLightbox")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "nrSocialLightbox";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Uvećana fotografija objave");
  overlay.style.cssText = "position:fixed;inset:0;z-index:100020;background:rgba(0,0,0,.96);display:flex;align-items:center;justify-content:center;padding:18px;";
  const image = document.createElement("img");
  image.src = src;
  image.alt = altText || "Fotografija NIGHT RIDERS objave";
  image.style.cssText = "display:block;max-width:100%;max-height:86vh;object-fit:contain;border-radius:8px;box-shadow:0 12px 45px #000;";
  image.addEventListener("click", event => event.stopPropagation());
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "ZATVORI ✕";
  close.setAttribute("aria-label", "Zatvori uvećanu fotografiju");
  close.style.cssText = "position:absolute;top:14px;right:14px;width:auto;margin:0;padding:11px 15px;background:#b70d27;color:white;border:1px solid #ff5262;border-radius:6px;font-weight:900;";
  const dismiss = () => { overlay.remove(); document.removeEventListener("keydown", onKeyDown); };
  const onKeyDown = event => { if (event.key === "Escape") dismiss(); };
  close.addEventListener("click", dismiss);
  overlay.addEventListener("click", dismiss);
  overlay.append(image, close);
  document.body.appendChild(overlay);
  document.addEventListener("keydown", onKeyDown);
  close.focus();
}



function filterSocialFeed() {
  const query = ($("nrSocialSearch")?.value || "").trim().toLocaleLowerCase("sr");
  const feed = $("nrSocialFeed");
  if (!feed) return;
  let visible = 0;
  feed.querySelectorAll(".nr-social-post").forEach(post => {
    const match = (post.dataset.search || "").includes(query);
    post.hidden = !match;
    if (match) visible++;
  });
  let count = $("nrSocialSearchCount");
  if (!count) {
    count = document.createElement("small");
    count.id = "nrSocialSearchCount";
    count.className = "nr-social-search-count";
    feed.insertAdjacentElement("beforebegin", count);
  }
  count.textContent = query ? visible + " OBJAVA PRONAĐENO" : "";
}

async function shareSocialPost(postId, postText = "") {
  const url = new URL(window.location.href);
  url.hash = "nr-social-post-" + postId;
  const shareData = {
    title: "NIGHT RIDERS — objava iz ekipe",
    text: (postText || "Pogledaj objavu u NIGHT RIDERS zajednici.").slice(0, 180),
    url: url.toString()
  };
  if (navigator.share) {
    try {
      await navigator.share(shareData);
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(url.toString());
    message("Link objave je kopiran. Podeli ga sa ekipom!");
  } catch {
    window.prompt("Kopiraj link NIGHT RIDERS objave:", url.toString());
  }
}

async function loadSocialFeed() {
  const feed = $("nrSocialFeed");
  if (!feed) return;

  const { data: posts, error } = await db
    .from("social_posts")
    .select("id,user_id,body,image_path,created_at")
    .order("created_at", { ascending: false })
    .limit(30);

  if (error) {
    feed.textContent = error.code === "42P01" || error.code === "PGRST205"
      ? "NIGHT SOCIAL baza još nije aktivirana. Potrebno je jednom pokrenuti social_features.sql u Supabase SQL Editor-u."
      : "Objave trenutno nisu dostupne: " + error.message;
    return;
  }

  await refreshBlockedUsers();
  const visiblePosts = (posts || []).filter(post => !blockedUserIds.has(post.user_id));

  feed.replaceChildren();
  if (!visiblePosts.length) {
    const empty = document.createElement("p");
    empty.className = "nr-social-empty";
    empty.textContent = "Još nema objava. Budi prvi koji će podeliti svoju vožnju!";
    feed.appendChild(empty);
    return;
  }

  const postIds = visiblePosts.map(post => post.id);
  const [{ data: likes }, { data: comments }] = await Promise.all([
    db.from("social_post_likes").select("post_id,user_id").in("post_id", postIds),
    db.from("social_post_comments").select("id,post_id,user_id,body,created_at").in("post_id", postIds).order("created_at", { ascending: true })
  ]);
  const ids = [...new Set([
    ...visiblePosts.map(post => post.user_id),
    ...(comments || []).map(comment => comment.user_id)
  ])];
  const { data: profiles } = await db
    .from("profiles")
    .select("id,display_name,city,avatar_path")
    .in("id", ids);

  const profileById = Object.fromEntries((profiles || []).map(profile => [profile.id, profile]));
  const likesByPost = {};
  (likes || []).forEach(like => {
    (likesByPost[like.post_id] ||= []).push(like.user_id);
  });
  const commentsByPost = {};
  (comments || []).filter(comment => !blockedUserIds.has(comment.user_id)).forEach(comment => {
    (commentsByPost[comment.post_id] ||= []).push(comment);
  });

  visiblePosts.forEach(post => {
    const author = profileById[post.user_id] || {};
    const article = document.createElement("article");
    article.className = "nr-social-post";
    article.id = "nr-social-post-" + post.id;
    article.dataset.search = [author.display_name, author.city, post.body].filter(Boolean).join(" ").toLocaleLowerCase("sr");

    const top = document.createElement("div");
    top.className = "nr-social-post-top";
    const identity = document.createElement("div");
    identity.className = "nr-social-post-identity";
    identity.appendChild(socialAvatar(author));

    const authorText = document.createElement("div");
    authorText.className = "nr-social-author";
    const name = document.createElement("b");
    name.textContent = author.display_name || "NIGHT RIDERS član";
    const city = document.createElement("small");
    city.textContent = (author.city || "Srbija") + " • " + socialTime(post.created_at);
    authorText.append(name, city);
    identity.appendChild(authorText);
    top.appendChild(identity);

    if (user && user.id !== post.user_id) {
      const report = document.createElement("button");
      report.className = "nr-social-delete";
      report.textContent = "PRIJAVI";
      report.addEventListener("click", () => reportMemberContent(post.user_id, "social_post", post.id));
      const block = document.createElement("button");
      block.className = "nr-social-delete";
      block.textContent = "BLOKIRAJ";
      block.addEventListener("click", () => blockMember(post.user_id));
      top.append(report, block);
    }

    if (user?.id === post.user_id) {
      const remove = document.createElement("button");
      remove.className = "nr-social-delete";
      remove.textContent = "OBRIŠI";
      remove.addEventListener("click", () => deleteSocialPost(post.id));
      top.appendChild(remove);
    }
    article.appendChild(top);

    if (post.body) {
      const text = document.createElement("p");
      text.className = "nr-social-post-text";
      text.textContent = post.body;
      article.appendChild(text);
    }
    if (post.image_path) {
      const image = document.createElement("img");
      image.className = "nr-social-post-image";
      image.src = publicPhotoUrl(post.image_path);
      image.alt = "Fotografija NIGHT RIDERS objave — dodirni za uvećanje";
      image.loading = "lazy";
      image.tabIndex = 0;
      image.setAttribute("role", "button");
      image.setAttribute("aria-label", "Uvećaj fotografiju objave");
      image.style.cursor = "zoom-in";
      image.addEventListener("click", () => openSocialImage(image.src, image.alt));
      image.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openSocialImage(image.src, image.alt);
        }
      });
      article.appendChild(image);
    }

    const postLikes = likesByPost[post.id] || [];
    const liked = !!user && postLikes.includes(user.id);
    const actions = document.createElement("div");
    actions.className = "nr-social-actions";
    const like = document.createElement("button");
    like.className = "nr-social-like" + (liked ? " liked" : "");
    like.textContent = (liked ? "♥" : "♡") + "  " + postLikes.length + " LAJKOVA";
    like.addEventListener("click", () => toggleSocialLike(post.id, liked));
    actions.appendChild(like);

    const share = document.createElement("button");
    share.type = "button";
    share.className = "nr-social-share";
    share.textContent = "↗ PODELI";
    share.setAttribute("aria-label", "Podeli ovu NIGHT RIDERS objavu");
    share.addEventListener("click", () => shareSocialPost(post.id, post.body));
    actions.appendChild(share);

    const commentCount = (commentsByPost[post.id] || []).length;
    const commentLabel = document.createElement("span");
    commentLabel.textContent = "▤  " + commentCount + " KOMENTARA";
    actions.appendChild(commentLabel);
    article.appendChild(actions);

    const commentList = document.createElement("div");
    commentList.className = "nr-social-comments";
    (commentsByPost[post.id] || []).slice(-5).forEach(comment => {
      const row = document.createElement("p");
      const commentAuthor = profileById[comment.user_id]?.display_name || "Član";
      const strong = document.createElement("b");
      strong.textContent = commentAuthor + ": ";
      row.append(strong, document.createTextNode(comment.body));
      if (user?.id === comment.user_id) {
        const removeComment = document.createElement("button");
        removeComment.type = "button";
        removeComment.className = "nr-comment-report";
        removeComment.textContent = "OBRIŠI";
        removeComment.addEventListener("click", () => deleteSocialComment(comment.id));
        row.appendChild(removeComment);
      }
      if (user && comment.user_id !== user.id) {
        const reportComment = document.createElement("button");
        reportComment.type = "button";
        reportComment.className = "nr-comment-report";
        reportComment.textContent = "PRIJAVI";
        reportComment.addEventListener("click", () =>
          reportMemberContent(comment.user_id, "comment", comment.id)
        );
        row.appendChild(reportComment);
      }
      commentList.appendChild(row);
    });
    article.appendChild(commentList);

    const commentForm = document.createElement("div");
    commentForm.className = "nr-social-comment-form";
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 500;
    input.placeholder = user ? "Napiši komentar..." : "Prijavi se za komentarisanje";
    input.disabled = !user;
    const send = document.createElement("button");
    send.textContent = "POŠALJI";
    send.disabled = !user;
    send.addEventListener("click", () => submitSocialComment(post.id, input, send));
    input.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        submitSocialComment(post.id, input, send);
      }
    });
    commentForm.append(input, send);
    article.appendChild(commentForm);

    feed.appendChild(article);
  });
  filterSocialFeed();
  if (window.location.hash.startsWith("#nr-social-post-")) {
    const target = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
    if (target) setTimeout(() => target.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
  }
}

/* ČLANOVI */


async function shareCrewProfile(member) {
  if (!member?.id) return;
  const url = new URL(window.location.href);
  url.hash = "nr-member-" + member.id;
  const payload = {
    title: "NIGHT RIDERS — " + (member.display_name || "Član zajednice"),
    text: [member.display_name || "NIGHT RIDERS član", member.city || ""].filter(Boolean).join(" • "),
    url: url.toString()
  };
  if (navigator.share) {
    try { await navigator.share(payload); return; }
    catch (error) { if (error?.name === "AbortError") return; }
  }
  try {
    await navigator.clipboard.writeText(url.toString());
    message("Link profila je kopiran!");
  } catch {
    window.prompt("Kopiraj link profila:", url.toString());
  }
}

function openCrewProfile(member, car, visits = 0) {
  $("nrCrewProfileOverlay")?.remove();

  const overlay = document.createElement("div");
  overlay.id = "nrCrewProfileOverlay";
  overlay.setAttribute("role", "presentation");
  overlay.style.cssText = "position:fixed;inset:0;z-index:100005;background:rgba(0,0,0,.93);display:flex;align-items:center;justify-content:center;padding:14px;overflow:auto;";

  const closeProfile = () => {
    document.removeEventListener("keydown", onProfileKeydown);
    overlay.remove();
  };
  const onProfileKeydown = event => {
    if (event.key === "Escape") closeProfile();
  };
  document.addEventListener("keydown", onProfileKeydown);

  const panel = document.createElement("section");
  panel.style.cssText = "width:min(520px,100%);max-height:92vh;overflow:auto;background:linear-gradient(145deg,#191b23,#0b0d12);border:1px solid #7f2632;border-radius:16px;padding:18px;color:#fff;box-shadow:0 18px 60px #000;";

  const top = document.createElement("div");
  top.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:10px;border-bottom:1px solid #353944;padding-bottom:12px;";
  const brand = document.createElement("b");
  brand.textContent = "NIGHT RIDERS / DRIVER PROFILE";
  brand.style.cssText = "font-size:10px;letter-spacing:1.5px;color:#ff6976;";
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "✕";
  close.style.cssText = "width:auto;margin:0;padding:7px 12px;background:#a71929;";
  close.setAttribute("aria-label", "Zatvori profil člana");
  close.addEventListener("click", closeProfile);
  top.append(brand, close);

  const identity = document.createElement("div");
  identity.style.cssText = "display:flex;align-items:center;gap:14px;padding:20px 0 14px;";
  const avatar = document.createElement("div");
  avatar.style.cssText = "width:82px;height:82px;flex:0 0 82px;border-radius:50%;overflow:hidden;border:3px solid #ef2638;background:#252932;display:flex;align-items:center;justify-content:center;font-size:30px;font-weight:900;";
  if (member.avatar_path) {
    const img = document.createElement("img");
    img.src = publicPhotoUrl(member.avatar_path);
    img.alt = "Fotografija člana";
    img.style.cssText = "width:100%;height:100%;object-fit:cover;";
    avatar.appendChild(img);
  } else {
    avatar.textContent = (member.display_name || "N").trim().charAt(0).toUpperCase();
  }

  const identityText = document.createElement("div");
  identityText.style.cssText = "min-width:0;";
  const name = document.createElement("h2");
  name.textContent = member.display_name || "Novi član";
  name.style.cssText = "margin:0 0 5px;font-size:23px;font-style:italic;overflow-wrap:anywhere;";
  const city = document.createElement("p");
  city.textContent = "📍 " + (member.city || "Lokacija nije navedena");
  city.style.cssText = "margin:0;color:#b8bdc8;font-size:12px;";
  identityText.append(name, city);
  identity.append(avatar, identityText);

  const shareProfile = document.createElement("button");
  shareProfile.type = "button";
  shareProfile.className = "nr-crew-share";
  shareProfile.textContent = "↗ PODELI PROFIL";
  shareProfile.addEventListener("click", () => shareCrewProfile(member));

  const divider = document.createElement("div");
  divider.style.cssText = "height:1px;background:#30343e;margin:4px 0 14px;";

  const makeInfo = (label, value) => {
    const item = document.createElement("div");
    item.style.cssText = "padding:12px;background:#11141b;border:1px solid #30343e;border-radius:9px;margin:8px 0;";
    const heading = document.createElement("small");
    heading.textContent = label;
    heading.style.cssText = "display:block;color:#ff7782;font-size:9px;font-weight:900;letter-spacing:1.5px;margin-bottom:5px;";
    const content = document.createElement("div");
    content.textContent = value;
    content.style.cssText = "font-size:13px;line-height:1.5;overflow-wrap:anywhere;color:#f1f2f5;";
    item.append(heading, content);
    return item;
  };

  const carText = car
    ? [car.make_model, car.year, car.engine].filter(Boolean).join(" • ")
    : "Član još nije dodao automobil.";
  panel.append(top, identity, shareProfile, divider);
  panel.appendChild(makeInfo("GARAGE / AUTOMOBIL", carText));
  panel.appendChild(makeInfo("NIGHT MEETUPS / DOLASCI", String(visits) + (visits === 1 ? " okupljanje" : " okupljanja")));
  panel.appendChild(makeInfo("O ČLANU", member.bio || "Ovaj član još nije dodao opis."));
  const joined = member.created_at
    ? new Date(member.created_at).toLocaleDateString("sr-RS", { day:"2-digit", month:"long", year:"numeric" })
    : "Nije dostupno";
  panel.appendChild(makeInfo("ČLAN OD", joined));

  if (user && member.id !== user.id) {
    addFriendControls(member, panel).catch(error => console.error("NIGHT FRIENDS:", error));
    const moderation = document.createElement("div");
    moderation.className = "nr-chat-moderation";
    moderation.style.cssText = "margin-top:14px;";
    const report = document.createElement("button");
    report.type = "button";
    report.textContent = "PRIJAVI ČLANA";
    report.addEventListener("click", () =>
      reportMemberContent(member.id, "profile", member.id)
    );
    const block = document.createElement("button");
    block.type = "button";
    block.textContent = "BLOKIRAJ ČLANA";
    block.addEventListener("click", () => {
      overlay.remove();
      blockMember(member.id);
    });
    moderation.append(report, block);
    panel.appendChild(moderation);
  }

  const footer = document.createElement("p");
  footer.textContent = "NIGHT RIDERS • BUILT BY THE COMMUNITY";
  footer.style.cssText = "text-align:center;color:#737985;font-size:9px;letter-spacing:1.5px;margin:17px 0 0;";
  panel.appendChild(footer);

  overlay.addEventListener("click", event => {
    if (event.target === overlay) closeProfile();
  });
  overlay.appendChild(panel);
  document.body.appendChild(overlay);
  close.focus();
}

let privateMessageChannel = null;

async function openPrivateConversation(member) {
  if (!user || !member?.id || member.id === user.id) return;
  const low = user.id < member.id ? user.id : member.id;
  const high = user.id < member.id ? member.id : user.id;
  const { data: friendship, error: friendError } = await db.from("friendships")
    .select("user_low").eq("user_low", low).eq("user_high", high).maybeSingle();
  if (friendError || !friendship) return message("Privatne poruke su dostupne samo NIGHT FRIENDS članovima.");

  let { data: conversation, error } = await db.from("private_conversations")
    .select("id,user_low,user_high").eq("user_low", low).eq("user_high", high).maybeSingle();
  if (error) return message("Razgovor nije učitan: " + error.message);
  if (!conversation) {
    const created = await db.from("private_conversations")
      .insert({ user_low: low, user_high: high })
      .select("id,user_low,user_high").single();
    if (created.error && created.error.code !== "23505") return message("Razgovor nije pokrenut: " + created.error.message);
    if (created.data) conversation = created.data;
    else {
      const retry = await db.from("private_conversations").select("id,user_low,user_high")
        .eq("user_low", low).eq("user_high", high).single();
      if (retry.error) return message("Razgovor nije pronađen: " + retry.error.message);
      conversation = retry.data;
    }
  }
  showPrivateMessages(conversation, member);
}

async function showPrivateMessages(conversation, member) {
  if (privateMessageChannel) {
    await db.removeChannel(privateMessageChannel);
    privateMessageChannel = null;
  }
  document.getElementById("nrPrivateMessageOverlay")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "nrPrivateMessageOverlay";
  overlay.style.cssText = "position:fixed;inset:0;z-index:100010;background:rgba(0,0,0,.88);display:flex;align-items:center;justify-content:center;padding:12px;";
  const panel = document.createElement("section");
  panel.style.cssText = "width:min(520px,100%);max-height:88vh;display:flex;flex-direction:column;background:#11141b;border:1px solid #ef2638;border-radius:14px;padding:14px;color:white;box-shadow:0 12px 40px #000;";
  const header = document.createElement("div");
  header.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:1px solid #343944;padding-bottom:10px;";
  const title = document.createElement("strong");
  title.textContent = "🔒 PRIVATNO • " + (member.display_name || "NIGHT RIDERS član");
  title.style.cssText = "font-size:14px;color:#ff7782;";
  const close = document.createElement("button");
  close.type = "button"; close.textContent = "✕";
  close.addEventListener("click", () => { if (privateMessageChannel) db.removeChannel(privateMessageChannel); privateMessageChannel = null; overlay.remove(); });
  header.append(title, close);
  const note = document.createElement("small");
  note.textContent = "Poruke su vidljive samo učesnicima razgovora.";
  note.style.cssText = "color:#9da3ae;margin:9px 0;";
  const messages = document.createElement("div");
  messages.style.cssText = "min-height:180px;max-height:52vh;overflow-y:auto;background:#080a0e;border:1px solid #292d35;border-radius:10px;padding:10px;";
  const form = document.createElement("form");
  form.style.cssText = "display:flex;gap:8px;margin-top:10px;";
  const input = document.createElement("input");
  input.type = "text"; input.maxLength = 2000; input.required = true;
  input.placeholder = "Napiši privatnu poruku…";
  input.style.cssText = "flex:1;min-width:0;background:#20242d;color:white;border:1px solid #454b58;border-radius:8px;padding:12px;";
  const send = document.createElement("button");
  send.type = "submit"; send.textContent = "POŠALJI";
  form.append(input, send);
  panel.append(header, note, messages, form);
  overlay.appendChild(panel);
  overlay.addEventListener("click", event => { if (event.target === overlay) close.click(); });
  document.body.appendChild(overlay);

  const render = rows => {
    messages.replaceChildren();
    if (!rows.length) {
      const empty = document.createElement("p"); empty.textContent = "Ovo je početak vašeg razgovora."; empty.style.color = "#9da3ae"; messages.appendChild(empty);
    }
    rows.forEach(row => {
      const item = document.createElement("div");
      item.style.cssText = "max-width:85%;margin:8px 0;padding:9px 11px;border-radius:10px;overflow-wrap:anywhere;background:" + (row.sender_id === user.id ? "#5b1d28;margin-left:auto;" : "#242936;margin-right:auto;");
      const body = document.createElement("div"); body.textContent = row.body;
      const stamp = document.createElement("small"); stamp.textContent = new Date(row.created_at).toLocaleString("sr-RS",{hour:"2-digit",minute:"2-digit",day:"2-digit",month:"2-digit"}); stamp.style.cssText = "display:block;color:#c0c4ce;font-size:10px;margin-top:5px;";
      item.append(body, stamp); messages.appendChild(item);
    });
    messages.scrollTop = messages.scrollHeight;
  };
  const load = async () => {
    const { data, error } = await db.from("private_messages").select("id,sender_id,body,created_at")
      .eq("conversation_id", conversation.id).order("created_at", { ascending: true }).limit(200);
    if (error) { message("Poruke nisu učitane: " + error.message); return; }
    render(data || []);
  };
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const body = input.value.trim();
    if (!body) return;
    send.disabled = true;
    const { error } = await db.from("private_messages").insert({
      conversation_id: conversation.id, sender_id: user.id, body
    });
    send.disabled = false;
    if (error) return message("Poruka nije poslata: " + error.message);
    input.value = "";
    await load();
  });
  await load();
  privateMessageChannel = db.channel("nr-private-" + conversation.id)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "private_messages", filter: "conversation_id=eq." + conversation.id }, () => load())
    .subscribe();
}

async function loadPrivateInbox() {
  const host = $("nrPrivateInbox");
  if (!host) return;
  host.replaceChildren();

  if (!user) {
    host.textContent = "Prijavi se da vidiš prijatelje i privatne razgovore.";
    return;
  }

  const heading = document.createElement("p");
  heading.className = "notice";
  heading.textContent = "Učitavam prijatelje i razgovore…";
  host.appendChild(heading);

  const [conversationResult, requestResult, friendshipResult] = await Promise.all([
    db.from("private_conversations")
      .select("id,user_low,user_high")
      .or("user_low.eq." + user.id + ",user_high.eq." + user.id),
    db.from("friend_requests")
      .select("id,requester_id,recipient_id,created_at")
      .eq("recipient_id", user.id)
      .eq("status", "pending")
      .order("created_at", { ascending: false }),
    db.from("friendships")
      .select("user_low,user_high")
      .or("user_low.eq." + user.id + ",user_high.eq." + user.id)
  ]);

  if (conversationResult.error || requestResult.error || friendshipResult.error) {
    host.textContent = "NIGHT FRIENDS trenutno nije moguće učitati. " +
      (conversationResult.error || requestResult.error || friendshipResult.error).message;
    return;
  }

  const conversations = conversationResult.data || [];
  const requests = requestResult.data || [];
  const friendships = friendshipResult.data || [];
  const friendIds = friendships.map(row => row.user_low === user.id ? row.user_high : row.user_low);
  const otherIds = [...new Set([
    ...friendIds,
    ...conversations.map(row => row.user_low === user.id ? row.user_high : row.user_low),
    ...requests.map(row => row.requester_id)
  ])];

  let profiles = [];
  if (otherIds.length) {
    const result = await db.from("profiles")
      .select("id,display_name,city,avatar_path")
      .in("id", otherIds);
    if (result.error) {
      host.textContent = "Profili prijatelja nisu učitani: " + result.error.message;
      return;
    }
    profiles = result.data || [];
  }
  const profileById = Object.fromEntries(profiles.map(profile => [profile.id, profile]));

  let recentMessages = [];
  if (conversations.length) {
    const result = await db.from("private_messages")
      .select("conversation_id,body,created_at,sender_id")
      .in("conversation_id", conversations.map(row => row.id))
      .order("created_at", { ascending: false })
      .limit(100);
    if (result.error) {
      console.warn("NIGHT INBOX poruke:", result.error);
    } else {
      recentMessages = result.data || [];
    }
  }
  const latestByConversation = {};
  recentMessages.forEach(row => {
    if (!latestByConversation[row.conversation_id]) {
      latestByConversation[row.conversation_id] = row;
    }
  });

  host.replaceChildren();
  const addSection = (titleText, emptyText) => {
    const section = document.createElement("div");
    section.style.cssText = "display:grid;gap:8px;margin-top:12px;";
    const title = document.createElement("b");
    title.textContent = titleText;
    title.style.cssText = "font-size:11px;letter-spacing:1px;color:#ff7782;";
    section.appendChild(title);
    const empty = document.createElement("p");
    empty.className = "muted small";
    empty.textContent = emptyText;
    section.appendChild(empty);
    host.appendChild(section);
    return { section, empty };
  };

  const friendsSection = addSection("MOJI NIGHT FRIENDS • " + friendIds.length, "Još nemaš prijatelje. Otvori profil člana i pošalji zahtev za prijateljstvo.");
  friendIds.sort((a, b) =>
    (profileById[a]?.display_name || "").localeCompare(profileById[b]?.display_name || "", "sr")
  ).forEach(friendId => {
    const profile = profileById[friendId] || {};
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:11px;padding:10px;background:linear-gradient(135deg,#1b202a,#11151c);border:1px solid #343b49;border-radius:10px;";
    const avatar = document.createElement("div");
    avatar.style.cssText = "width:42px;height:42px;flex:0 0 42px;border-radius:50%;overflow:hidden;display:grid;place-items:center;background:#2a1720;border:1px solid #a52a3b;color:#ff8794;font-weight:900;";
    if (profile.avatar_path) {
      const image = document.createElement("img");
      image.src = publicPhotoUrl(profile.avatar_path);
      image.alt = "";
      image.loading = "lazy";
      image.style.cssText = "width:100%;height:100%;object-fit:cover;";
      avatar.appendChild(image);
    } else {
      avatar.textContent = (profile.display_name || "N").trim().charAt(0).toUpperCase();
    }
    const identity = document.createElement("div");
    identity.style.cssText = "flex:1;min-width:0;overflow:hidden;";
    const name = document.createElement("strong");
    name.textContent = profile.display_name || "NIGHT RIDERS član";
    name.style.cssText = "display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
    const city = document.createElement("small");
    city.textContent = profile.city || "NIGHT RIDERS";
    city.style.cssText = "display:block;color:#9da3ae;margin-top:3px;";
    identity.append(name, city);
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "PORUKA";
    button.style.cssText = "width:auto;flex:0 0 auto;margin:0;padding:9px 12px;";
    button.addEventListener("click", () => openPrivateConversation({ id: friendId, display_name: profile.display_name || "NIGHT RIDERS član" }));
    row.append(avatar, identity, button);
    friendsSection.empty.remove();
    friendsSection.section.appendChild(row);
  });

  const requestSection = addSection("ZAHTEVI ZA PRIJATELJSTVO", "Nema novih zahteva.");
  requests.forEach(request => {
    const profile = profileById[request.requester_id] || {};
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:9px;background:#171b24;border:1px solid #343b49;border-radius:8px;";
    const name = document.createElement("span");
    name.textContent = profile.display_name || "NIGHT RIDERS član";
    name.style.cssText = "flex:1;min-width:110px;font-weight:800;";
    const accept = document.createElement("button");
    accept.type = "button";
    accept.textContent = "PRIHVATI";
    accept.style.cssText = "width:auto;margin:0;padding:8px 10px;";
    accept.addEventListener("click", async () => {
      accept.disabled = true;
      const result = await db.from("friend_requests")
        .update({ status: "accepted" }).eq("id", request.id);
      if (result.error) {
        accept.disabled = false;
        return message("Zahtev nije prihvaćen: " + result.error.message);
      }
      message("Sada ste NIGHT FRIENDS.");
      await Promise.all([loadPrivateInbox(), loadMembers()]);
    });
    const decline = document.createElement("button");
    decline.type = "button";
    decline.textContent = "ODBIJ";
    decline.className = "secondary";
    decline.style.cssText = "width:auto;margin:0;padding:8px 10px;";
    decline.addEventListener("click", async () => {
      decline.disabled = true;
      const result = await db.from("friend_requests")
        .update({ status: "declined" }).eq("id", request.id);
      if (result.error) {
        decline.disabled = false;
        return message("Zahtev nije odbijen: " + result.error.message);
      }
      await loadPrivateInbox();
    });
    row.append(name, accept, decline);
    requestSection.empty.remove();
    requestSection.section.appendChild(row);
  });

  const conversationSection = addSection("PRIVATNI RAZGOVORI", "Još nemaš privatnih razgovora.");
  conversations.forEach(conversation => {
    const otherId = conversation.user_low === user.id ? conversation.user_high : conversation.user_low;
    const profile = profileById[otherId] || {};
    const latest = latestByConversation[conversation.id];
    const row = document.createElement("button");
    row.type = "button";
    row.className = "secondary";
    row.style.cssText = "display:flex;flex-direction:column;align-items:flex-start;text-align:left;margin:0;padding:11px;background:#171b24;border:1px solid #343b49;";
    const name = document.createElement("strong");
    name.textContent = profile.display_name || "NIGHT RIDERS član";
    const preview = document.createElement("small");
    preview.style.cssText = "display:block;color:#aeb4c0;margin-top:4px;font-weight:400;overflow-wrap:anywhere;";
    preview.textContent = latest
      ? (latest.sender_id === user.id ? "Ti: " : "") + latest.body
      : "Otvori razgovor";
    row.append(name, preview);
    row.addEventListener("click", () => showPrivateMessages(conversation, profile));
    conversationSection.empty.remove();
    conversationSection.section.appendChild(row);
  });

  if (!conversations.length && !requests.length && !friendIds.length) {
    const note = document.createElement("p");
    note.className = "muted small";
    note.textContent = "Dodaj prijatelje iz profila članova da započneš privatne razgovore.";
    host.appendChild(note);
  }
}

async function addFriendControls(member, panel) {
  if (!user || !member?.id || member.id === user.id) return;
  const host = document.createElement("div");
  host.style.cssText = "display:grid;gap:8px;margin:14px 0;padding:12px;background:#10131a;border:1px solid #343b49;border-radius:10px;";
  const heading = document.createElement("b");
  heading.textContent = "NIGHT FRIENDS";
  heading.style.cssText = "color:#ff7782;font-size:11px;letter-spacing:1.5px;";
  const status = document.createElement("p");
  status.className = "muted small";
  status.textContent = "Proveravam status prijateljstva…";
  host.append(heading, status);
  const moderation = panel.querySelector(".nr-chat-moderation");
  panel.insertBefore(host, moderation || panel.lastElementChild);

  const addButton = (label, action, secondary = false) => {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.style.cssText = "width:100%;margin:0;padding:11px;background:" + (secondary ? "#242936" : "linear-gradient(110deg,#a71929,#ef2638)") + ";";
    el.addEventListener("click", action);
    host.appendChild(el);
  };

  const refresh = async () => {
    host.querySelectorAll("button").forEach(el => el.remove());
    const low = user.id < member.id ? user.id : member.id;
    const high = user.id < member.id ? member.id : user.id;
    const [friendResult, requestResult] = await Promise.all([
      db.from("friendships").select("user_low").eq("user_low", low).eq("user_high", high).maybeSingle(),
      db.from("friend_requests").select("id,requester_id,recipient_id")
        .eq("status", "pending")
        .or("and(requester_id.eq." + user.id + ",recipient_id.eq." + member.id + "),and(requester_id.eq." + member.id + ",recipient_id.eq." + user.id + ")")
        .maybeSingle()
    ]);
    if (friendResult.error || requestResult.error) {
      status.textContent = "NIGHT FRIENDS nije dostupan. Proveri da li je SQL aktiviran.";
      console.warn("NIGHT FRIENDS:", friendResult.error || requestResult.error);
      return;
    }
    if (friendResult.data) {
      status.textContent = "Već ste NIGHT FRIENDS.";
      addButton("✉ OTVORI PRIVATNI RAZGOVOR", () => openPrivateConversation(member));
      return;
    }
    const request = requestResult.data;
    if (request?.requester_id === user.id) {
      status.textContent = "Zahtev za prijateljstvo je poslat.";
      addButton("OTKAŽI ZAHTEV", async () => {
        const { error } = await db.from("friend_requests").update({status:"cancelled"}).eq("id", request.id);
        if (error) return message("Greška: " + error.message);
        await refresh();
      }, true);
      return;
    }
    if (request?.recipient_id === user.id) {
      status.textContent = "Ovaj član ti je poslao zahtev za prijateljstvo.";
      addButton("PRIHVATI ZAHTEV", async () => {
        const { error } = await db.from("friend_requests").update({status:"accepted"}).eq("id", request.id);
        if (error) return message("Greška: " + error.message);
        status.textContent = "Zahtev prihvaćen. Sada ste NIGHT FRIENDS.";
        host.querySelectorAll("button").forEach(el => el.remove());
      });
      addButton("ODBIJ ZAHTEV", async () => {
        const { error } = await db.from("friend_requests").update({status:"declined"}).eq("id", request.id);
        if (error) return message("Greška: " + error.message);
        await refresh();
      }, true);
      return;
    }
    status.textContent = "Poveži se sa ovim članom.";
    addButton("＋ DODAJ PRIJATELJA", async () => {
      const { error } = await db.from("friend_requests").insert({requester_id:user.id,recipient_id:member.id});
      if (error) return message(error.code === "23505" ? "Zahtev već postoji." : "Zahtev nije poslat: " + error.message);
      message("Zahtev za prijateljstvo je poslat.");
      await refresh();
    });
  };
  await refresh();
}

async function loadMembers() {
  const list = $("memberList");
  if (!list) return;

  list.replaceChildren();

  const { data, error } = await db
    .from("profiles")
    .select("id,display_name,city,bio,avatar_path,created_at")
    .order("created_at", { ascending: false });

  if (error) {
    list.textContent = "Greška pri učitavanju članova: " + error.message;
    return;
  }

  await refreshBlockedUsers();
  const visibleMembers = (data || []).filter(member => !blockedUserIds.has(member.id));

  if (!visibleMembers.length) {
    list.textContent = "Još nema članova.";
    return;
  }

  const ids = visibleMembers.map(member => member.id);
  const { data: cars, error: carsError } = await db
    .from("cars")
    .select("user_id,make_model,year,engine")
    .in("user_id", ids);

  if (carsError) console.warn("NIGHT CREW automobili:", carsError);

  const carByUser = Object.fromEntries(
    (cars || []).map(car => [car.user_id, car])
  );

  // NIGHT RIDERS RANK — brojimo dolaske na objavljena okupljanja.
  let attendanceByUser = {};
  if (user) {
    const { data: events, error: eventsError } = await db
      .from("events")
      .select("id")
      .eq("status", "published");

    if (!eventsError && events?.length) {
      const eventIds = events.map(event => event.id);
      const { data: attendees, error: attendeesError } = await db
        .from("event_attendees")
        .select("user_id,event_id")
        .in("event_id", eventIds);

      if (!attendeesError) {
        attendanceByUser = (attendees || []).reduce((counts, attendee) => {
          counts[attendee.user_id] = (counts[attendee.user_id] || 0) + 1;
          return counts;
        }, {});
      } else {
        console.warn("NIGHT RANK prijave:", attendeesError);
      }
    } else if (eventsError) {
      console.warn("NIGHT RANK okupljanja:", eventsError);
    }
  }

  const rankHost = document.createElement("div");
  rankHost.className = "card nr-rank-card";
  rankHost.id = "nrRankCard";

  const rankHeading = document.createElement("div");
  rankHeading.className = "nr-rank-heading";
  rankHeading.innerHTML = '<div><small>THE MOST ACTIVE RIDERS</small><b>NIGHT RIDERS <span>RANK</span></b></div><i>TOP 3</i>';
  rankHost.appendChild(rankHeading);

  if (!user) {
    const rankNote = document.createElement("p");
    rankNote.className = "muted small";
    rankNote.textContent = "Prijavi se da vidiš rang-listu najaktivnijih članova.";
    rankHost.appendChild(rankNote);
  } else {
    const ranked = [...visibleMembers].sort((a, b) =>
      (attendanceByUser[b.id] || 0) - (attendanceByUser[a.id] || 0)
    ).slice(0, 3);

    if (!ranked.some(member => (attendanceByUser[member.id] || 0) > 0)) {
      const rankNote = document.createElement("p");
      rankNote.className = "muted small";
      rankNote.textContent = "Rang-lista će se popuniti kada članovi počnu da dolaze na okupljanja.";
      rankHost.appendChild(rankNote);
    } else {
      const podium = document.createElement("div");
      podium.className = "nr-rank-list";
      ranked.forEach((member, index) => {
        const row = document.createElement("div");
        row.className = "nr-rank-row";

        const place = document.createElement("strong");
        place.className = "nr-rank-place";
        place.textContent = String(index + 1).padStart(2, "0");

        const name = document.createElement("span");
        name.className = "nr-rank-name";
        name.textContent = member.display_name || "Novi član";

        const city = document.createElement("small");
        city.textContent = member.city || "Srbija";

        const score = document.createElement("b");
        const visits = attendanceByUser[member.id] || 0;
        score.textContent = visits + (visits === 1 ? " MEET" : " MEET-OVA");

        const identity = document.createElement("div");
        identity.className = "nr-rank-identity";
        identity.append(name, city);
        row.append(place, identity, score);
        podium.appendChild(row);
      });
      rankHost.appendChild(podium);
    }
  }

  const memberCard = list.closest(".card");
  if (memberCard?.parentElement) {
    const oldRank = $("nrRankCard");
    if (oldRank) oldRank.remove();
    memberCard.parentElement.insertBefore(rankHost, memberCard);
  }

  if (!list.closest(".card")) return;
  $("nrMemberSearch")?.remove();
  $("nrMemberCount")?.remove();

  const search = document.createElement("input");
  search.id = "nrMemberSearch";
  search.className = "field";
  search.type = "search";
  search.maxLength = 100;
  search.placeholder = "Pretraži članove, grad ili automobil...";
  search.setAttribute("aria-label", "Pretraga članova, gradova i automobila");

  const sort = document.createElement("select");
  sort.id = "nrMemberSort";
  sort.className = "field";
  sort.setAttribute("aria-label", "Sortiraj članove");
  sort.innerHTML = '<option value="newest">NAJNOVIJI ČLANOVI</option><option value="name">IME A–Š</option><option value="active">NAJAKTIVNIJI</option>';

  const count = document.createElement("p");
  count.id = "nrMemberCount";
  count.className = "notice";
  count.style.margin = "8px 0 12px";
  count.setAttribute("aria-live", "polite");

  list.parentElement.insertBefore(search, list);
  list.parentElement.insertBefore(sort, list);
  list.parentElement.insertBefore(count, list);

  const renderMemberCards = query => {
    const normalized = query.trim().toLocaleLowerCase("sr");
    const filtered = visibleMembers.filter(member => {
      const car = carByUser[member.id];
      const searchable = [
        member.display_name, member.city, member.bio,
        car?.make_model, car?.year, car?.engine
      ].filter(Boolean).join(" ").toLocaleLowerCase("sr");
      return searchable.includes(normalized);
    });

    const ordered = [...filtered].sort((a, b) => {
      if (sort.value === "name") {
        return (a.display_name || "").localeCompare(b.display_name || "", "sr", { sensitivity: "base" });
      }
      if (sort.value === "active") {
        return (attendanceByUser[b.id] || 0) - (attendanceByUser[a.id] || 0)
          || new Date(b.created_at || 0) - new Date(a.created_at || 0);
      }
      return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    });

    list.replaceChildren();
    count.textContent = ordered.length + " / " + visibleMembers.length + " ČLANOVA PRIKAZANO";

    if (!ordered.length) {
      const empty = document.createElement("p");
      empty.className = "muted small";
      empty.textContent = "Nema članova koji odgovaraju pretrazi.";
      list.appendChild(empty);
      return;
    }

    ordered.forEach((member, index) => {
      const card = document.createElement("article");
      card.className = "member-item nr-member-card";
      card.id = "nr-member-" + member.id;

    const cover = document.createElement("div");
    cover.className = "nr-member-cover";
    cover.textContent = "NIGHT RIDERS • CREW";

    const info = document.createElement("div");
    info.className = "member-info nr-member-info";

    const avatar = document.createElement("div");
    avatar.className = "avatar nr-member-avatar";

    if (member.avatar_path) {
      const img = document.createElement("img");
      img.src = publicPhotoUrl(member.avatar_path);
      img.alt = "Fotografija člana";
      avatar.appendChild(img);
    } else {
      avatar.textContent = (member.display_name || "N").trim().charAt(0).toUpperCase();
    }

    const details = document.createElement("div");
    details.className = "nr-member-details";

    const name = document.createElement("b");
    name.textContent = member.display_name || "Novi član";

    const city = document.createElement("span");
    city.className = "notice";
    city.textContent = member.city || "Srbija";

    details.append(name, city);
    info.append(avatar, details);

    const body = document.createElement("div");
    body.className = "nr-member-body";

    const car = carByUser[member.id];
    const vehicle = document.createElement("div");
    vehicle.className = "nr-member-car";
    vehicle.textContent = car
      ? "🚘 " + [car.make_model, car.year, car.engine].filter(Boolean).join(" • ")
      : "🚘 Automobil nije dodat";

    body.appendChild(vehicle);

    if (member.bio) {
      const bio = document.createElement("p");
      bio.className = "nr-member-bio";
      bio.textContent = member.bio;
      body.appendChild(bio);
    }

    const rank = document.createElement("span");
    rank.className = "nr-member-number";
    rank.textContent = "ČLAN #" + String(index + 1).padStart(3, "0");

    cover.appendChild(rank);
      card.append(cover, info, body);
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.setAttribute("aria-label", "Otvori profil člana " + (member.display_name || "Novi član"));
      card.style.cursor = "pointer";
      card.addEventListener("click", () => openCrewProfile(
        member,
        carByUser[member.id],
        attendanceByUser[member.id] || 0
      ));
      card.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openCrewProfile(member, carByUser[member.id], attendanceByUser[member.id] || 0);
        }
      });
      list.appendChild(card);
    });
  };

  search.addEventListener("input", () => renderMemberCards(search.value));
  sort.addEventListener("change", () => renderMemberCards(search.value));
  renderMemberCards("");

  if (window.location.hash.startsWith("#nr-member-")) {
    const memberId = decodeURIComponent(window.location.hash.slice("#nr-member-".length));
    const member = visibleMembers.find(item => item.id === memberId);
    if (member) {
      window.setTimeout(() => {
        const card = document.getElementById("nr-member-" + memberId);
        card?.scrollIntoView({ behavior: "smooth", block: "center" });
        openCrewProfile(member, carByUser[member.id], attendanceByUser[member.id] || 0);
      }, 180);
    }
  }
}

/* NIGHT CHAT — NOVA VERZIJA */

function chatStyles() {
  if ($("nrChatStyles")) return;

  const style = document.createElement("style");
  style.id = "nrChatStyles";

  style.textContent = `
    #nrChatCard {
      overflow:hidden;
    }

    #nrChatMessages {
      height:360px;
      overflow-y:auto;
      background:#080a0e;
      border:1px solid #292d35;
      border-radius:12px;
      padding:12px;
      margin:12px 0;
      scroll-behavior:smooth;
    }

    .nr-chat-row {
      display:flex;
      align-items:flex-end;
      gap:8px;
      margin:12px 0;
      width:100%;
    }

    .nr-chat-row.mine {
      justify-content:flex-end;
    }

    .nr-chat-row.other {
      justify-content:flex-start;
    }

    .nr-chat-avatar {
      width:34px;
      height:34px;
      min-width:34px;
      border-radius:50%;
      overflow:hidden;
      background:#252932;
      border:1px solid #ef2638;
      display:flex;
      align-items:center;
      justify-content:center;
      color:white;
      font-weight:900;
      font-size:13px;
    }

    .nr-chat-avatar img {
      width:100%;
      height:100%;
      object-fit:cover;
    }

    .nr-chat-content {
      max-width:78%;
      min-width:0;
    }

    .nr-chat-name {
      font-size:11px;
      color:#ff6976;
      font-weight:800;
      margin:0 5px 4px;
    }

    .nr-chat-bubble {
      padding:10px 12px;
      border-radius:13px;
      background:#1b1e26;
      color:#f4f4f4;
      border:1px solid #343944;
      overflow-wrap:anywhere;
      white-space:pre-wrap;
      line-height:1.4;
    }

    .nr-chat-row.mine .nr-chat-bubble {
      background:#651c27;
      border-color:#a52b3a;
      border-bottom-right-radius:3px;
    }

    .nr-chat-row.other .nr-chat-bubble {
      border-bottom-left-radius:3px;
    }

    .nr-chat-time {
      display:block;
      color:#858b96;
      font-size:10px;
      margin:4px 5px 0;
    }

    .nr-chat-row.mine .nr-chat-time {
      text-align:right;
    }

    .nr-chat-input-row {
      display:flex;
      gap:8px;
      align-items:center;
    }

    #nrChatInput {
      flex:1;
      min-width:0;
    }

    #nrChatSend {
      flex-shrink:0;
    }

    #nrChatSend:disabled {
      opacity:.5;
      cursor:not-allowed;
    }

    @media(max-width:480px) {
      #nrChatMessages {
        height:320px;
        padding:8px;
      }

      .nr-chat-content {
        max-width:82%;
      }

      .nr-chat-avatar {
        width:30px;
        height:30px;
        min-width:30px;
      }

      .nr-chat-input-row {
        flex-direction:column;
      }

      #nrChatInput,
      #nrChatSend {
        width:100%;
        box-sizing:border-box;
      }
    }
  `;

  document.head.appendChild(style);
}

function createChatInterface() {
  const community = $("community");
  if (!community || $("nrChatCard")) return;

  chatStyles();

  const card = document.createElement("div");
  card.className = "card";
  card.id = "nrChatCard";

  const heading = document.createElement("h2");
  heading.textContent = "🌙 NIGHT CHAT";

  const description = document.createElement("p");
  description.className = "small";
  description.textContent =
    "Razgovaraj uživo sa članovima NIGHT RIDERS zajednice.";

  const messages = document.createElement("div");
  messages.id = "nrChatMessages";

  const inputRow = document.createElement("div");
  inputRow.className = "nr-chat-input-row";

  const input = document.createElement("input");
  input.id = "nrChatInput";
  input.className = "field";
  input.maxLength = 2000;
  input.placeholder = "Napiši poruku...";

  const send = document.createElement("button");
  send.id = "nrChatSend";
  send.textContent = "POŠALJI";

  const note = document.createElement("p");
  note.className = "notice";
  note.textContent =
    "Za slanje poruka moraš biti prijavljen. Ne šalji privatne podatke.";

  send.addEventListener("click", sendChatMessage);

  input.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      sendChatMessage();
    }
  });

  inputRow.append(input, send);
  card.append(heading, description, messages, inputRow, note);
  community.prepend(card);
}

function chatAvatar(profile) {
  const avatar = document.createElement("div");
  avatar.className = "nr-chat-avatar";

  if (profile?.avatar_path) {
    const img = document.createElement("img");
    img.src = publicPhotoUrl(profile.avatar_path);
    img.alt = "Avatar";
    avatar.appendChild(img);
  } else {
    const name = profile?.display_name || "N";
    avatar.textContent = name.trim().charAt(0).toUpperCase() || "N";
  }

  return avatar;
}

async function loadChatProfiles(messages) {
  const ids = [...new Set(
    messages.map(item => item.user_id).filter(Boolean)
  )];

  if (!ids.length) return;

  const missingIds = ids.filter(id => !chatProfiles[id]);

  if (!missingIds.length) return;

  const { data, error } = await db
    .from("profiles")
    .select("id,display_name,avatar_path")
    .in("id", missingIds);

  if (error) {
    console.error("NIGHT CHAT profili:", error);
    return;
  }

  (data || []).forEach(profile => {
    chatProfiles[profile.id] = profile;
  });
}function renderChatMessages() {
  const box = $("nrChatMessages");
  if (!box) return;

  box.replaceChildren();

  if (!user) {
    const note = document.createElement("p");
    note.className = "small";
    note.textContent = "Prijavi se da bi učestvovao u razgovoru.";
    box.appendChild(note);
    return;
  }

  if (!chatMessages.length) {
    const note = document.createElement("p");
    note.className = "small";
    note.textContent = "Još nema poruka. Započni razgovor!";
    box.appendChild(note);
    return;
  }

  chatMessages.forEach(item => {
    const isMine = item.user_id === user.id;
    const profile = chatProfiles[item.user_id] || {};

    const row = document.createElement("div");
    row.className = "nr-chat-row " + (isMine ? "mine" : "other");

    const avatar = chatAvatar(profile);

    const content = document.createElement("div");
    content.className = "nr-chat-content";

    const name = document.createElement("div");
    name.className = "nr-chat-name";
    name.textContent = isMine
      ? "TI"
      : (profile.display_name || item.display_name || "NIGHT RIDERS član");

    const bubble = document.createElement("div");
    bubble.className = "nr-chat-bubble";
    bubble.textContent = item.message || "";

    const time = document.createElement("small");
    time.className = "nr-chat-time";

    time.textContent = item.created_at
      ? new Date(item.created_at).toLocaleTimeString("sr-RS", {
          hour: "2-digit",
          minute: "2-digit"
        })
      : "Sada";

    content.append(name, bubble, time);

    if (isMine) {
      row.append(content, avatar);
    } else {
      row.append(avatar, content);
      const moderation = document.createElement("div");
      moderation.className = "nr-chat-moderation";
      const report = document.createElement("button");
      report.type = "button";
      report.textContent = "PRIJAVI";
      report.addEventListener("click", () => reportMemberContent(item.user_id, "chat_message", item.id));
      const block = document.createElement("button");
      block.type = "button";
      block.textContent = "BLOKIRAJ";
      block.addEventListener("click", () => blockMember(item.user_id));
      moderation.append(report, block);
      content.appendChild(moderation);
    }

    box.appendChild(row);
  });

  box.scrollTop = box.scrollHeight;
}

function stopChatRealtime() {
  if (chatChannel) {
    db.removeChannel(chatChannel);
    chatChannel = null;
  }
}

function startChatRealtime() {
  if (!user || chatChannel) return;

  chatChannel = db
    .channel("night-riders-chat")
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "chat_messages"
      },
      async payload => {
        const incoming = payload.new;

        if (!incoming?.id || blockedUserIds.has(incoming.user_id)) return;

        if (chatMessages.some(item => item.id === incoming.id)) {
          return;
        }

        await loadChatProfiles([incoming]);

        chatMessages.push(incoming);
        chatMessages = chatMessages.slice(-60);

        renderChatMessages();
      }
    )
    .subscribe(status => {
      if (status === "CHANNEL_ERROR") {
        console.error("NIGHT CHAT Realtime greška.");
      }

      if (status === "TIMED_OUT") {
        console.warn("NIGHT CHAT Realtime veza je istekla.");
      }
    });
}

async function loadChat() {
  createChatInterface();

  if (!user) {
    stopChatRealtime();
    chatMessages = [];
    chatProfiles = {};
    renderChatMessages();
    return;
  }

  const { data, error } = await db
    .from("chat_messages")
    .select("id,user_id,display_name,message,created_at")
    .order("created_at", { ascending: false })
    .limit(60);

  if (error) {
    message("Greška pri učitavanju četa: " + error.message);
    return;
  }

  await refreshBlockedUsers();
  chatMessages = (data || []).reverse().filter(item => !blockedUserIds.has(item.user_id));

  await loadChatProfiles(chatMessages);

  renderChatMessages();

  startChatRealtime();
}

async function sendChatMessage() {
  if (!user) {
    message("Prijavi se da bi slao poruke.");
    showTab("profile");
    return;
  }

  const input = $("nrChatInput");
  const button = $("nrChatSend");

  if (!input || !button) return;

  const text = input.value.trim();

  if (!text) return;

  if (text.length > 2000) {
    return message("Poruka može imati najviše 2000 karaktera.");
  }

  button.disabled = true;

  try {
    const { data: profile, error: profileError } = await db
      .from("profiles")
      .select("display_name,avatar_path")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) {
      message("Greška profila: " + profileError.message);
      return;
    }

    const { data, error } = await db
      .from("chat_messages")
      .insert({
        user_id: user.id,
        display_name: profile?.display_name || "Član NIGHT RIDERS",
        message: text
      })
      .select("id,user_id,display_name,message,created_at")
      .single();

    if (error) {
      message("Poruka nije poslata: " + error.message);
      return;
    }

    if (profile) {
      chatProfiles[user.id] = {
        ...chatProfiles[user.id],
        ...profile
      };
    }

    if (data && !chatMessages.some(item => item.id === data.id)) {
      chatMessages.push(data);
      chatMessages = chatMessages.slice(-60);
      renderChatMessages();
    }

    input.value = "";
    input.focus();

  } catch (error) {
    console.error("Slanje poruke:", error);
    message("Došlo je do greške prilikom slanja poruke.");
  } finally {
    button.disabled = false;
  }
}

/* OKUPLJANJA */

function resetMeetupForm() {
  editingEventId = null;

  if ($("eTitle")) $("eTitle").value = "";
  if ($("ePlace")) $("ePlace").value = "";
  if ($("eDate")) $("eDate").value = "";
  if ($("eDesc")) $("eDesc").value = "";

  const button = $("createEvent");
  if (button) button.textContent = "OBJAVI OKUPLJANJE";

  const cancel = $("cancelEventEdit");
  if (cancel) cancel.remove();
}

function addCancelEditButton() {
  if ($("cancelEventEdit")) return;

  const button = document.createElement("button");
  button.id = "cancelEventEdit";
  button.className = "secondary";
  button.textContent = "OTKAŽI IZMENU";
  button.addEventListener("click", resetMeetupForm);

  $("createEvent")?.insertAdjacentElement("afterend", button);
}

function formatDateForInput(value) {
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);

  return local.toISOString().slice(0, 16);
}

/* PRIJAVA I ODJAVA ZA OKUPLJANJE */

async function joinMeetup(eventId) {
  if (!user) {
    message("Prijavi se da bi se prijavio za okupljanje.");
    showTab("profile");
    return;
  }

  const { data: profile, error: profileError } = await db
    .from("profiles")
    .select("display_name")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    return message("Greška profila: " + profileError.message);
  }

  const displayName =
    profile?.display_name ||
    user.email?.split("@")[0] ||
    "NIGHT RIDERS član";

  const { error } = await db
    .from("event_attendees")
    .insert({
      event_id: eventId,
      user_id: user.id,
      display_name: displayName
    });

  if (error) {
    if (
      error.code === "23505" ||
      error.message?.toLowerCase().includes("duplicate")
    ) {
      return message("Već si prijavljen za ovo okupljanje.");
    }

    return message("Prijava nije uspela: " + error.message);
  }

  message("Uspešno si prijavljen za okupljanje!");
  await loadMeetups();
}

async function leaveMeetup(eventId) {
  if (!user) {
    message("Prvo se prijavi.");
    showTab("profile");
    return;
  }

  const { error } = await db
    .from("event_attendees")
    .delete()
    .eq("event_id", eventId)
    .eq("user_id", user.id);

  if (error) {
    return message("Otkazivanje dolaska nije uspelo: " + error.message);
  }

  message("Otkazao si dolazak na okupljanje.");
  await loadMeetups();
}

/* UČITAVANJE OKUPLJANJA I PRIJAVLJENIH ČLANOVA */


async function shareMeetup(event) {
  if (!event?.id) return;
  const url = new URL(window.location.href);
  url.hash = "nr-meetup-" + event.id;
  const details = [event.title || "NIGHT RIDERS okupljanje", event.city || "", event.starts_at ? new Date(event.starts_at).toLocaleString("sr-RS") : ""].filter(Boolean).join(" • ");
  const payload = { title: "NIGHT RIDERS — " + (event.title || "okupljanje"), text: details, url: url.toString() };
  if (navigator.share) {
    try { await navigator.share(payload); return; }
    catch (error) { if (error?.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(url.toString()); message("Link okupljanja je kopiran!"); }
  catch { window.prompt("Kopiraj link okupljanja:", url.toString()); }
}

async function loadMeetups() {
  const list = $("eventList");
  const home = $("homeEvents");

  if (!list || !home) return;

  const { data, error } = await db
    .from("events")
    .select("id,title,city,starts_at,description,organizer_name,organizer_id")
    .eq("status", "published")
    .order("starts_at", { ascending: true });

  if (error) {
    message("Greška pri učitavanju okupljanja: " + error.message);
    return;
  }

  await refreshBlockedUsers();
  const visibleEvents = (data || []).filter(event => !blockedUserIds.has(event.organizer_id));

  list.replaceChildren();
  home.replaceChildren();

  $("nrMeetupSearch")?.remove();
  const meetupSearch = document.createElement("input");
  meetupSearch.id = "nrMeetupSearch";
  meetupSearch.className = "field";
  meetupSearch.type = "search";
  meetupSearch.maxLength = 100;
  meetupSearch.placeholder = "Pretraži okupljanja po nazivu ili gradu...";
  meetupSearch.setAttribute("aria-label", "Pretraga okupljanja");
  const meetupFilter = document.createElement("select");
  meetupFilter.id = "nrMeetupFilter";
  meetupFilter.className = "field nr-meetup-filter";
  meetupFilter.setAttribute("aria-label", "Filtriraj okupljanja po datumu");
  meetupFilter.innerHTML = '<option value="all">SVA OKUPLJANJA</option><option value="upcoming">PREDSTOJEĆA</option><option value="past">ZAVRŠENA</option>';
  const meetupCount = document.createElement("p");
  meetupCount.id = "nrMeetupCount";
  meetupCount.className = "notice";
  meetupCount.style.margin = "8px 0 12px";
  list.parentElement.insertBefore(meetupSearch, list);
  list.parentElement.insertBefore(meetupFilter, list);
  list.parentElement.insertBefore(meetupCount, list);

  if ($("eventCount")) {
    $("eventCount").textContent = visibleEvents.length;
  }

  if (!visibleEvents.length) {
    list.textContent = "Još nema objavljenih okupljanja.";
    home.textContent = "Prvi organizuj okupljanje!";
    return;
  }

  /* Učitavanje prijavljenih članova za sva okupljanja */

  const eventIds = visibleEvents.map(event => event.id);
  let attendees = [];

  const { data: attendeeData, error: attendeeError } = await db
    .from("event_attendees")
    .select("id,event_id,user_id,display_name,created_at")
    .in("event_id", eventIds)
    .order("created_at", { ascending: true });

  if (attendeeError) {
    console.error("Greška prijavljenih članova:", attendeeError);
    message("Okupljanja su učitana, ali prijavljeni članovi nisu: " + attendeeError.message);
  } else {
    attendees = (attendeeData || []).filter(attendee => !blockedUserIds.has(attendee.user_id));
  }

  /* Grupisanje članova po okupljanju */

  const attendeesByEvent = {};

  attendees.forEach(attendee => {
    if (!attendeesByEvent[attendee.event_id]) {
      attendeesByEvent[attendee.event_id] = [];
    }

    attendeesByEvent[attendee.event_id].push(attendee);
  });

  visibleEvents.forEach(event => {
    const date = event.starts_at
      ? new Date(event.starts_at).toLocaleString("sr-RS")
      : "Datum nije određen";

    const eventAttendees = attendeesByEvent[event.id] || [];

    const myAttendance = user
      ? eventAttendees.some(attendee => attendee.user_id === user.id)
      : false;

    const card = document.createElement("div");
    card.className = "card";
    card.id = "nr-meetup-" + event.id;
    card.dataset.search = [
      event.title, event.city, event.description, event.organizer_name
    ].filter(Boolean).join(" ").toLocaleLowerCase("sr");
    card.dataset.eventTime = event.starts_at ? String(new Date(event.starts_at).getTime()) : "0";

    const title = document.createElement("b");
    title.textContent = event.title;

    const details = document.createElement("p");
    details.className = "small";
    details.textContent = `${event.city} • ${date}`;

    const description = document.createElement("p");
    description.className = "notice";
    description.textContent =
      `${event.description || ""}${event.organizer_name ? " • Organizator: " + event.organizer_name : ""}`;

    const attendeeCount = document.createElement("p");
    attendeeCount.className = "notice";
    attendeeCount.style.cssText =
      "color:#ff6976;font-weight:900;margin-top:12px;";

    attendeeCount.textContent =
      "👥 PRIJAVLJENIH ČLANOVA: " + eventAttendees.length;

    const attendeeNames = document.createElement("p");
    attendeeNames.className = "small";
    attendeeNames.style.cssText =
      "white-space:normal;overflow-wrap:anywhere;line-height:1.6;";

    if (eventAttendees.length) {
      const visibleNames = eventAttendees
        .slice(0, 8)
        .map(attendee => attendee.display_name || "NIGHT RIDERS član");

      let namesText = "Dolaze: " + visibleNames.join(", ");

      if (eventAttendees.length > 8) {
        namesText += " i još " + (eventAttendees.length - 8) + " članova";
      }

      attendeeNames.textContent = namesText;
    } else {
      attendeeNames.textContent = "Još se niko nije prijavio. Budi prvi!";
    }

    card.append(
      title,
      details,
      description,
      attendeeCount,
      attendeeNames
    );

    if (user && user.id !== event.organizer_id) {
      const moderation = document.createElement("div");
      moderation.className = "nr-chat-moderation";
      const report = document.createElement("button");
      report.type = "button";
      report.textContent = "PRIJAVI OKUPLJANJE";
      report.addEventListener("click", () =>
        reportMemberContent(event.organizer_id, "meetup", event.id)
      );
      const block = document.createElement("button");
      block.type = "button";
      block.textContent = "BLOKIRAJ ORGANIZATORA";
      block.addEventListener("click", () => blockMember(event.organizer_id));
      moderation.append(report, block);
      card.appendChild(moderation);
    }

    const attendanceButton = document.createElement("button");

    attendanceButton.style.cssText =
      "width:100%;margin-top:10px;font-weight:900;";

    if (myAttendance) {
      attendanceButton.textContent = "OTKAŽI DOLAZAK";
      attendanceButton.style.background = "#8d1724";

      attendanceButton.addEventListener("click", () => {
        leaveMeetup(event.id);
      });
    } else {
      attendanceButton.textContent = "🏁 DOLAZIM";

      attendanceButton.addEventListener("click", () => {
        joinMeetup(event.id);
      });
    }

    card.appendChild(attendanceButton);

    const shareEvent = document.createElement("button");
    shareEvent.type = "button";
    shareEvent.className = "nr-meetup-share secondary";
    shareEvent.textContent = "↗ PODELI OKUPLJANJE";
    shareEvent.addEventListener("click", () => shareMeetup(event));
    card.appendChild(shareEvent);

    if (user && event.organizer_id === user.id) {
      const actions = document.createElement("div");
      actions.className = "row";
      actions.style.marginTop = "10px";

      const edit = document.createElement("button");
      edit.className = "secondary";
      edit.textContent = "IZMENI";
      edit.addEventListener("click", () => editMeetup(event));

      const remove = document.createElement("button");
      remove.textContent = "OBRIŠI";
      remove.style.background = "#8d1724";
      remove.addEventListener("click", () => deleteMeetup(event));

      actions.append(edit, remove);
      card.appendChild(actions);
    }

    list.appendChild(card);

    const homeCard = document.createElement("div");
    homeCard.className = "card";

    const homeTitle = document.createElement("b");
    homeTitle.textContent = event.title;

    const homeDetails = document.createElement("p");
    homeDetails.className = "small";
    homeDetails.textContent = `${event.city} • ${date}`;

    const homeAttendees = document.createElement("p");
    homeAttendees.className = "notice";
    homeAttendees.textContent =
      "👥 Prijavljenih članova: " + eventAttendees.length;

    homeCard.append(
      homeTitle,
      homeDetails,
      homeAttendees
    );

    home.appendChild(homeCard);
  });

  const filterMeetups = () => {
    const query = meetupSearch.value.trim().toLocaleLowerCase("sr");
    let shown = 0;
    list.querySelectorAll(":scope > .card").forEach(card => {
      const matchesSearch = (card.dataset.search || "").includes(query);
      const eventTime = Number(card.dataset.eventTime || 0);
      const isUpcoming = eventTime >= Date.now();
      const filter = meetupFilter.value;
      const matchesDate = filter === "all" || (filter === "upcoming" && isUpcoming) || (filter === "past" && !isUpcoming);
      const match = matchesSearch && matchesDate;
      card.hidden = !match;
      if (match) shown++;
    });
    meetupCount.textContent = shown + " / " + visibleEvents.length + " OKUPLJANJA PRIKAZANO";
    if (visibleEvents.length && !shown) {
      if (!$("nrMeetupNoResults")) {
        const empty = document.createElement("p");
        empty.id = "nrMeetupNoResults";
        empty.className = "muted small";
        empty.textContent = "Nema okupljanja koja odgovaraju pretrazi.";
        list.appendChild(empty);
      }
    } else {
      $("nrMeetupNoResults")?.remove();
    }
  };
  meetupSearch.addEventListener("input", filterMeetups);
  meetupFilter.addEventListener("change", filterMeetups);
  filterMeetups();
  if (window.location.hash.startsWith("#nr-meetup-")) {
    const targetId = decodeURIComponent(window.location.hash.slice(1));
    const target = document.getElementById(targetId);
    if (target) setTimeout(() => target.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
  }
}

function editMeetup(event) {
  if (!user || event.organizer_id !== user.id) {
    return message("Možeš menjati samo svoja okupljanja.");
  }

  editingEventId = event.id;

  $("eTitle").value = event.title || "";
  $("ePlace").value = event.city || "";
  $("eDate").value = formatDateForInput(event.starts_at);
  $("eDesc").value = event.description || "";

  $("createEvent").textContent = "SAČUVAJ IZMENE";

  addCancelEditButton();

  showTab("events");

  $("eTitle").scrollIntoView({
    behavior: "smooth",
    block: "center"
  });

  message("Izmeni podatke i pritisni SAČUVAJ IZMENE.");
}

async function deleteMeetup(event) {
  if (!user || event.organizer_id !== user.id) {
    return message("Možeš obrisati samo svoja okupljanja.");
  }

  if (!confirm(`Da li sigurno želiš da obrišeš okupljanje "${event.title}"?`)) {
    return;
  }

  const { error } = await db
    .from("events")
    .delete()
    .eq("id", event.id)
    .eq("organizer_id", user.id);

  if (error) {
    return message("Brisanje nije uspelo: " + error.message);
  }

  if (editingEventId === event.id) resetMeetupForm();

  message("Okupljanje je obrisano.");
  await loadMeetups();
}

async function createMeetup() {
  if (!user) {
    message("Prijavi se da bi objavio okupljanje.");
    showTab("profile");
    return;
  }

  const title = $("eTitle").value.trim();
  const city = $("ePlace").value.trim();
  const date = $("eDate").value;
  const description = $("eDesc").value.trim();

  if (title.length < 2 || title.length > 90) {
    return message("Naziv mora imati od 2 do 90 karaktera.");
  }

  if (city.length < 2 || city.length > 120) {
    return message("Grad ili lokacija mora imati od 2 do 120 karaktera.");
  }

  if (!date || Number.isNaN(new Date(date).getTime())) {
    return message("Izaberi ispravan datum i vreme okupljanja.");
  }

  if (new Date(date).getTime() < Date.now()) {
    return message("Datum okupljanja ne može biti u prošlosti.");
  }

  const button = $("createEvent");
  if (!button) return;
  const originalText = editingEventId ? "SAČUVAJ IZMENE" : "OBJAVI OKUPLJANJE";
  button.disabled = true;
  button.textContent = "ČUVANJE...";

  try {
    let error = null;

    if (editingEventId) {
      const result = await db.from("events")
        .update({
          title,
          city,
          description,
          starts_at: new Date(date).toISOString()
        })
        .eq("id", editingEventId)
        .eq("organizer_id", user.id);

      error = result.error;
    } else {
      const { data: profile, error: profileError } = await db.from("profiles")
        .select("display_name")
        .eq("id", user.id)
        .maybeSingle();

      if (profileError) throw profileError;

      const result = await db.from("events").insert({
        organizer_id: user.id,
        organizer_name: profile?.display_name || "Član NIGHT RIDERS",
        title,
        city,
        description,
        starts_at: new Date(date).toISOString()
      });

      error = result.error;
    }

    if (error) throw error;

    const wasEditing = !!editingEventId;
    resetMeetupForm();
    message(wasEditing
      ? "Izmene okupljanja su sačuvane!"
      : "Okupljanje je objavljeno!");
    await loadMeetups();
  } catch (error) {
    console.error("Čuvanje okupljanja:", error);
    message("Okupljanje nije sačuvano. Proveri internet vezu i pokušaj ponovo.");
  } finally {
    button.disabled = false;
    if (!editingEventId) button.textContent = "OBJAVI OKUPLJANJE";
    else button.textContent = originalText;
  }
}

/* =====================================================
   NIGHT RIDERS — SISTEM OBAVEŠTENJA
   ===================================================== */

function notificationStyles() {
  if ($("nrNotificationStyles")) return;

  const style = document.createElement("style");
  style.id = "nrNotificationStyles";

  style.textContent = `
    #nrNotificationBell {
      position:fixed;
      top:14px;
      right:14px;
      z-index:99990;
      width:48px;
      height:48px;
      border-radius:50%;
      border:2px solid #ef2638;
      background:#101218;
      color:white;
      font-size:22px;
      cursor:pointer;
      box-shadow:0 3px 15px rgba(0,0,0,.55);
      display:flex;
      align-items:center;
      justify-content:center;
    }

    #nrNotificationBell:hover {
      background:#641b26;
    }

    #nrNotificationBadge {
      position:absolute;
      top:-5px;
      right:-5px;
      min-width:19px;
      height:19px;
      padding:0 4px;
      box-sizing:border-box;
      border-radius:20px;
      background:#ef2638;
      color:white;
      font-size:11px;
      font-weight:900;
      display:none;
      align-items:center;
      justify-content:center;
      border:2px solid #101218;
    }

    #nrNotificationPanel {
      position:fixed;
      top:70px;
      right:12px;
      z-index:99991;
      width:min(370px,calc(100vw - 24px));
      max-height:75vh;
      overflow:hidden;
      display:none;
      flex-direction:column;
      background:#111319;
      border:1px solid #ef2638;
      border-radius:13px;
      color:white;
      box-shadow:0 8px 30px rgba(0,0,0,.7);
    }

    #nrNotificationHeader {
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:8px;
      padding:13px;
      border-bottom:1px solid #353944;
      background:#191c23;
    }

    #nrNotificationHeader strong {
      font-size:15px;
      color:white;
    }

    #nrNotificationHeader button {
      padding:7px 9px;
      font-size:11px;
      border:0;
      border-radius:6px;
      background:#76202c;
      color:white;
      cursor:pointer;
    }

    #nrNotificationList {
      overflow-y:auto;
      padding:8px;
    }

    .nr-notification-item {
      display:block;
      width:100%;
      text-align:left;
      padding:12px;
      margin-bottom:7px;
      border:1px solid #343944;
      border-radius:9px;
      background:#1a1d25;
      color:white;
      cursor:pointer;
      box-sizing:border-box;
    }

    .nr-notification-item.unread {
      border-color:#ef2638;
      background:#2b171d;
    }

    .nr-notification-item:hover {
      background:#3a2028;
    }

    .nr-notification-title {
      display:block;
      font-weight:900;
      font-size:13px;
      margin-bottom:5px;
      color:#ff6976;
    }

    .nr-notification-body {
      display:block;
      font-size:12px;
      line-height:1.45;
      overflow-wrap:anywhere;
      color:#e1e1e1;
    }

    .nr-notification-date {
      display:block;
      margin-top:7px;
      font-size:10px;
      color:#9298a4;
    }

    .nr-notification-empty {
      padding:20px 10px;
      text-align:center;
      color:#9da3ae;
      font-size:13px;
    }

    @media(max-width:480px) {
      #nrNotificationBell {
        width:44px;
        height:44px;
        top:10px;
        right:10px;
      }

      #nrNotificationPanel {
        top:62px;
        right:8px;
        width:calc(100vw - 16px);
        max-height:70vh;
      }
    }
  `;

  document.head.appendChild(style);
}

function createNotificationInterface() {
  notificationStyles();

  if (!$("nrNotificationBell")) {
    const bell = document.createElement("button");
    bell.id = "nrNotificationBell";
    bell.type = "button";
    bell.title = "Obaveštenja";
    bell.setAttribute("aria-label", "Otvori obaveštenja");
    bell.textContent = "🔔";

    const badge = document.createElement("span");
    badge.id = "nrNotificationBadge";
    bell.appendChild(badge);

    bell.setAttribute("aria-controls", "nrNotificationPanel");
    bell.setAttribute("aria-expanded", "false");
    bell.addEventListener("click", () => {
      const opening = !notificationsPanelOpen;
      if (opening) notificationPreviousFocus = document.activeElement;
      notificationsPanelOpen = opening;
      renderNotifications();
      if (opening) $("nrNotificationClose")?.focus();
      else notificationPreviousFocus?.focus?.();
    });

    document.body.appendChild(bell);
  }

  if (!$("nrNotificationPanel")) {
    const panel = document.createElement("div");
    panel.id = "nrNotificationPanel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "NIGHT RIDERS obaveštenja");
    panel.setAttribute("aria-hidden", "true");

    const header = document.createElement("div");
    header.id = "nrNotificationHeader";

    const heading = document.createElement("strong");
    heading.textContent = "🔔 OBAVEŠTENJA";

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:6px;";

    const markAll = document.createElement("button");
    markAll.type = "button";
    markAll.textContent = "PROČITAJ SVE";
    markAll.addEventListener("click", markAllNotificationsRead);

    const close = document.createElement("button");
    close.type = "button";
    close.id = "nrNotificationClose";
    close.textContent = "✕";
    close.setAttribute("aria-label", "Zatvori obaveštenja");
    close.addEventListener("click", () => {
      notificationsPanelOpen = false;
      renderNotifications();
      notificationPreviousFocus?.focus?.();
    });

    actions.append(markAll, close);
    header.append(heading, actions);

    const filters = document.createElement("div");
    filters.id = "nrNotificationFilters";
    filters.style.cssText = "display:flex;gap:7px;padding:9px 12px;border-bottom:1px solid #292c35;";

    [["all","SVA"],["unread","NEPROČITANA"]].forEach(([value,label]) => {
      const filter = document.createElement("button");
      filter.type = "button";
      filter.dataset.filter = value;
      filter.textContent = label;
      filter.style.cssText = "width:auto;flex:1;margin:0;padding:8px 10px;border-radius:7px;font-size:10px;";
      filter.addEventListener("click", () => {
        notificationsFilter = value;
        renderNotifications();
      });
      filters.appendChild(filter);
    });

    const list = document.createElement("div");
    list.id = "nrNotificationList";

    panel.append(header, filters, list);
    document.body.appendChild(panel);
  }

  if (!notificationDismissBound) {
    document.addEventListener("pointerdown", event => {
      const panel = $("nrNotificationPanel");
      const bell = $("nrNotificationBell");
      if (notificationsPanelOpen && panel && !panel.contains(event.target) &&
          bell && !bell.contains(event.target)) {
        notificationsPanelOpen = false;
        renderNotifications();
        notificationPreviousFocus?.focus?.();
      }
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && notificationsPanelOpen) {
        notificationsPanelOpen = false;
        renderNotifications();
        notificationPreviousFocus?.focus?.();
      }
    });
    notificationDismissBound = true;
  }

  renderNotifications();
}

function notificationDate(value) {
  if (!value) return "";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "";

  return date.toLocaleString("sr-RS", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function notificationRelativeTime(value) {
  if (!value) return "";
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return notificationDate(value);
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes < 1) return "Upravo";
  if (minutes < 60) return "Pre " + minutes + " min";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return "Pre " + hours + " h";
  const days = Math.floor(hours / 24);
  if (days < 7) return "Pre " + days + " d";
  return notificationDate(value);
}

function renderNotifications() {
  const badge = $("nrNotificationBadge");
  const panel = $("nrNotificationPanel");
  const list = $("nrNotificationList");

  if (!badge || !panel || !list) return;

  const unreadCount = notifications.filter(item => !item.is_read).length;

  const navBadge = $("nrNavNotificationBadge");
  if (navBadge) {
    navBadge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
    navBadge.style.display = unreadCount ? "block" : "none";
    navBadge.title = unreadCount + " nepročitanih obaveštenja";
    navBadge.setAttribute("aria-label", unreadCount + " nepročitanih obaveštenja");
  }

  badge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
  badge.style.display = unreadCount ? "flex" : "none";

  const markAll = $("nrNotificationHeader")?.querySelector("button");
  if (markAll) markAll.disabled = unreadCount === 0;

  panel.style.display = notificationsPanelOpen ? "flex" : "none";
  panel.setAttribute("aria-hidden", String(!notificationsPanelOpen));
  $("nrNotificationBell")?.setAttribute("aria-expanded", String(notificationsPanelOpen));

  document.querySelectorAll("#nrNotificationFilters button").forEach(button => {
    const active = button.dataset.filter === notificationsFilter;
    button.style.background = active ? "#f0182d" : "#252832";
    button.style.color = "#fff";
    button.textContent = button.dataset.filter === "unread"
      ? "NEPROČITANA (" + unreadCount + ")"
      : "SVA (" + notifications.length + ")";
    button.setAttribute("aria-pressed", String(active));
  });

  list.replaceChildren();

  if (!user) {
    const empty = document.createElement("div");
    empty.className = "nr-notification-empty";
    empty.textContent = "Prijavi se da bi video svoja obaveštenja.";
    list.appendChild(empty);
    return;
  }

  if (!notifications.length) {
    const empty = document.createElement("div");
    empty.className = "nr-notification-empty";
    empty.textContent = "Trenutno nemaš obaveštenja.";
    list.appendChild(empty);
    return;
  }

  const visibleNotifications = notificationsFilter === "unread"
    ? notifications.filter(item => !item.is_read)
    : notifications;

  if (!visibleNotifications.length) {
    const empty = document.createElement("div");
    empty.className = "nr-notification-empty";
    empty.textContent = "Nema nepročitanih obaveštenja.";
    list.appendChild(empty);
    return;
  }

  visibleNotifications.forEach(item => {
    const button = document.createElement("button");
    button.type = "button";
    button.className =
      "nr-notification-item" + (!item.is_read ? " unread" : "");

    const title = document.createElement("span");
    title.className = "nr-notification-title";
    title.textContent =
      (!item.is_read ? "● " : "") + (item.title || "NIGHT RIDERS");

    const body = document.createElement("span");
    body.className = "nr-notification-body";
    body.textContent = item.body || "";

    const date = document.createElement("span");
    date.className = "nr-notification-date";
    date.textContent = notificationRelativeTime(item.created_at);
    date.title = notificationDate(item.created_at);

    button.append(title, body, date);

    button.addEventListener("click", () => openNotification(item));

    list.appendChild(button);
  });
}

async function loadNotifications() {
  if (!user) {
    notifications = [];
    renderNotifications();
    return;
  }

  const { data, error } = await db
    .from("notifications")
    .select("id,user_id,actor_id,type,title,body,reference_id,is_read,created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    console.error("Učitavanje obaveštenja:", error);
    message("Obaveštenja nisu učitana: " + error.message);
    return;
  }

  notifications = data || [];
  renderNotifications();
}

async function markNotificationRead(notificationId) {
  if (!user || !notificationId) return;

  const item = notifications.find(notification =>
    notification.id === notificationId
  );

  if (!item || item.is_read) return;

  const { error } = await db
    .from("notifications")
    .update({ is_read: true })
    .eq("id", notificationId)
    .eq("user_id", user.id);

  if (error) {
    console.error("Označavanje obaveštenja:", error);
    message("Obaveštenje nije označeno kao pročitano.");
    return;
  }

  item.is_read = true;
  renderNotifications();
}

async function markAllNotificationsRead() {
  if (!user) return;

  const unread = notifications.some(item => !item.is_read);

  if (!unread) {
    message("Nema nepročitanih obaveštenja.");
    return;
  }

  const { error } = await db
    .from("notifications")
    .update({ is_read: true })
    .eq("user_id", user.id)
    .eq("is_read", false);

  if (error) {
    message("Obaveštenja nisu označena: " + error.message);
    return;
  }

  notifications.forEach(item => {
    item.is_read = true;
  });

  renderNotifications();
  message("Sva obaveštenja su označena kao pročitana.");
}

async function openNotification(item) {
  if (!item) return;

  await markNotificationRead(item.id);

  notificationsPanelOpen = false;
  renderNotifications();

  const type = String(item.type || "").toLowerCase();

  if (type.startsWith("social_") || type.includes("social")) {
    showTab("community");
    if (item.reference_id) {
      window.setTimeout(() => {
        const post = document.getElementById("nr-social-post-" + item.reference_id);
        if (post) {
          post.scrollIntoView({ behavior: "smooth", block: "center" });
          post.classList.add("nr-social-notification-focus");
          window.setTimeout(() => post.classList.remove("nr-social-notification-focus"), 2200);
        }
      }, 450);
    }
    return;
  }

  if (
    type.includes("chat") ||
    type.includes("message")
  ) {
    showTab("community");
    return;
  }

  if (
    type.includes("meetup") ||
    type.includes("event") ||
    type.includes("attendance") ||
    type.includes("join")
  ) {
    showTab("events");
    return;
  }

  if (item.reference_id) {
    showTab("events");
  }
}

function startNotificationsRealtime() {
  if (!user || notificationsChannel) return;

  notificationsChannel = db
    .channel("night-riders-notifications-" + user.id)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "notifications",
        filter: "user_id=eq." + user.id
      },
      payload => {
        const incoming = payload.new;

        if (!incoming?.id) return;

        if (notifications.some(item => item.id === incoming.id)) {
          return;
        }

        notifications.unshift(incoming);
        notifications = notifications.slice(0, 100);

        renderNotifications();

        message("🔔 Imaš novo NIGHT RIDERS obaveštenje!");
      }
    )
    .subscribe(status => {
      if (status === "CHANNEL_ERROR") {
        console.error("Obaveštenja Realtime greška.");
      }

      if (status === "TIMED_OUT") {
        console.warn("Obaveštenja Realtime veza je istekla.");
      }
    });
}

function stopNotificationsRealtime() {
  if (notificationsChannel) {
    db.removeChannel(notificationsChannel);
    notificationsChannel = null;
  }
}


/* NIGHT DASHBOARD — pregled zajednice iz postojećih podataka */
async function loadHomeDashboard() {
  const root = $("nrHomeDashboard");
  if (!root) return;

  const values = {
    members: $("nrDashMembers"),
    cars: $("nrDashCars"),
    live: $("nrDashLive"),
    events: $("nrDashEvents")
  };
  Object.values(values).forEach(node => { if (node) node.textContent = "…"; });

  const now = new Date().toISOString();
  const [members, cars, live, eventCount, events] = await Promise.all([
    db.from("profiles").select("id", { count: "exact", head: true }),
    db.from("garage_cars").select("id", { count: "exact", head: true }),
    db.from("live_locations").select("user_id", { count: "exact", head: true }).gt("share_until", now),
    db.from("events").select("id", { count: "exact", head: true }).eq("status", "published").gte("starts_at", now),
    db.from("events").select("id,title,city,starts_at,organizer_name").eq("status", "published").gte("starts_at", now).order("starts_at", { ascending: true }).limit(3)
  ]);

  const counts = [
    [values.members, members],
    [values.cars, cars],
    [values.live, live],
    [values.events, eventCount]
  ];
  counts.forEach(([node, result]) => {
    if (node) node.textContent = result.error ? "—" : String(result.count ?? 0);
  });

  const spotlight = $("nrDashEventsList");
  if (!spotlight) return;
  spotlight.replaceChildren();

  if (events.error) {
    spotlight.textContent = "Pregled okupljanja trenutno nije dostupan.";
    return;
  }

  if (!events.data?.length) {
    spotlight.textContent = "Nema najavljenih okupljanja. Organizuj sledeći NIGHT MEET!";
    return;
  }

  events.data.forEach(event => {
    const item = document.createElement("div");
    item.className = "nr-dash-event";
    const details = document.createElement("div");
    const name = document.createElement("b");
    name.textContent = event.title || "NIGHT MEET";
    const meta = document.createElement("small");
    meta.textContent = [event.city, event.starts_at ? new Date(event.starts_at).toLocaleString("sr-RS") : ""].filter(Boolean).join(" • ");
    details.append(name, meta);
    const open = document.createElement("button");
    open.type = "button";
    open.className = "nr-dash-open";
    open.textContent = "OTVORI";
    open.addEventListener("click", () => showTab("events"));
    item.append(details, open);
    spotlight.appendChild(item);
  });
}

/* UČITAVANJE APLIKACIJE */

async function loadEverything() {
  updateAccount();
  await loadHomeDashboard();

  createNotificationInterface();

  if (user) {
    await loadNotifications();
    startNotificationsRealtime();
  } else {
    stopNotificationsRealtime();
    notifications = [];
    notificationsPanelOpen = false;
    renderNotifications();
  }

  await Promise.all([
    loadMeetups(),
    loadGarage(),
    loadMembers(),
    loadSocialFeed()
  ]);

  if (user) {
    await Promise.all([
      loadProfile(),
      loadCars()
    ]);
  }

  if ($("community")?.classList.contains("active")) {
    await loadChat();
  }

  if (map && user) {
    await loadLiveLocations();
  }
}

async function checkForUpdates() {
  const status = $("updateStatus");

  if (!("serviceWorker" in navigator)) {
    if (status) {
      status.textContent = "Ovaj pregledač ne podržava ažuriranje aplikacije.";
    }
    return;
  }

  if (status) status.textContent = "Proveravam novu verziju...";

  try {
    const registration =
      await navigator.serviceWorker.getRegistration("./");

    if (!registration) {
      if (status) {
        status.textContent = "Aplikacija još nije instalirala servisni radnik.";
      }
      return;
    }

    await registration.update();

    if (registration.waiting) {
      registration.waiting.postMessage("SKIP_WAITING");

      if (status) {
        status.textContent = "Nova verzija pronađena. Ažuriram...";
      }

      return;
    }

    if (status) {
      status.textContent =
        "Provera je završena. Ako postoji nova verzija, biće preuzeta.";
    }

  } catch (error) {
    if (status) {
      status.textContent = "Provera nije uspela: " + error.message;
    }
  }
}

function setupProfileProgress() {
  const card = $("profileCard");
  if (!card || $("nrProfileProgress")) return;
  const panel = document.createElement("div");
  panel.id = "nrProfileProgress";
  panel.className = "nr-profile-progress";
  panel.innerHTML = '<div class="nr-progress-head"><div><small>NIGHT RIDERS MEMBER</small><b>TVOJ PROFILNI STATUS</b></div><strong id="nrProfilePercent">0%</strong></div><div class="nr-progress-track"><span id="nrProfileBar"></span></div><p id="nrProfileHint">Dopuni profil i predstavi se ekipi.</p><div class="nr-progress-tags" id="nrProfileTags"></div>';
  const status = $("signedInAs");
  if (status?.parentNode) status.insertAdjacentElement("afterend", panel);
  else card.prepend(panel);
  ["pName", "pCity", "pBio", "carName", "carYear", "carEngine"].forEach(id => {
    $(id)?.addEventListener("input", renderProfileProgress);
  });
  renderProfileProgress();
}

function renderProfileProgress() {
  if (!$("nrProfileProgress")) return;
  const checks = [
    ["Ime / nadimak", !!$("pName")?.value.trim()],
    ["Grad", !!$("pCity")?.value.trim()],
    ["O meni", !!$("pBio")?.value.trim()],
    ["Automobil", !!$("carName")?.value.trim()],
    ["Godište", !!$("carYear")?.value],
    ["Motor", !!$("carEngine")?.value.trim()],
    ["Fotografija", !!$("profileAvatar")?.querySelector("img")]
  ];
  const done = checks.filter(item => item[1]).length;
  const percent = Math.round(done / checks.length * 100);
  $("nrProfilePercent").textContent = percent + "%";
  $("nrProfileBar").style.width = percent + "%";
  $("nrProfileHint").textContent = percent === 100
    ? "Profil je kompletan. Spreman si za NIGHT RIDERS ekipu."
    : "Još " + (checks.length - done) + " koraka do kompletnog profila.";
  const tags = $("nrProfileTags");
  tags.replaceChildren();
  checks.forEach(([label, complete]) => {
    const tag = document.createElement("span");
    tag.className = complete ? "is-complete" : "";
    tag.textContent = (complete ? "✓ " : "＋ ") + label;
    tags.appendChild(tag);
  });
}


/* NIGHT WORLD — community expansion modules */
const nrWorldModules = [
  {key:"clubs",title:"NIGHT CLUBS",table:"nr_clubs",fields:[["name","Naziv ekipe","text",60],["city","Grad","text",80],["category","Tip","select",0],["description","Opis","textarea",1000]],defaults:{category:"general"},columns:"id,owner_id,name,city,category,description,created_at"},
  {key:"builds",title:"NIGHT BUILD",table:"nr_builds",fields:[["title","Naziv projekta","text",80],["make_model","Automobil","text",100],["description","Opis projekta","textarea",1500]],columns:"id,user_id,title,make_model,description,created_at"},
  {key:"routes",title:"NIGHT ROUTES",table:"nr_routes",fields:[["title","Naziv rute","text",100],["city","Oblast / grad","text",80],["start_point","Početna tačka","text",120],["end_point","Krajnja tačka","text",120],["distance_km","Dužina u km","number",0],["description","Opis","textarea",1200]],columns:"id,user_id,title,city,start_point,end_point,distance_km,description,created_at"},
  {key:"help",title:"NIGHT HELP",table:"nr_help_requests",fields:[["title","Naslov zahteva","text",100],["city","Grad","text",80],["category","Vrsta pomoći","select",0],["details","Detalji","textarea",1500]],columns:"id,user_id,title,city,category,details,status,created_at"},
  {key:"market",title:"NIGHT MARKET",table:"nr_market_listings",fields:[["title","Naziv oglasa","text",100],["listing_type","Kategorija","select",0],["price","Cena (RSD)","number",0],["city","Grad","text",80],["description","Opis","textarea",1500],["contact","Kontakt (opciono)","text",120]],columns:"id,user_id,title,listing_type,price,city,description,contact,status,created_at"},
  {key:"stories",title:"NIGHT STORIES",table:"nr_stories",fields:[["body","Tvoja priča (do 300 karaktera)","textarea",300]],columns:"id,user_id,body,expires_at,created_at"}
];

function nrWorldStyles() {
  if ($("nrWorldStyles")) return;
  const style=document.createElement("style"); style.id="nrWorldStyles";
  style.textContent=`
    #nrWorldTabs{display:flex;gap:7px;overflow:auto;padding:5px 0 12px}
    #nrWorldTabs button{white-space:nowrap;min-width:max-content}
    #nrWorldTabs button.active{background:#b51f30;border-color:#ed3346;color:#fff}
    .nr-world-list{display:grid;gap:10px;margin-top:12px}
    .nr-world-item{background:#101218;border:1px solid #343943;border-radius:12px;padding:13px}
    .nr-world-item h3{font-size:15px;margin:0 0 6px;color:#fff}
    .nr-world-meta{font-size:12px;color:#ff7b86;margin-bottom:7px}
    .nr-world-item p{white-space:pre-wrap;overflow-wrap:anywhere}
    .nr-world-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:9px}
    .nr-world-form{display:grid;gap:9px}
    .nr-world-form label{font-size:12px;color:#bbb;display:grid;gap:5px}
    .nr-world-empty{padding:16px;border:1px dashed #444;border-radius:10px;color:#aaa;text-align:center}
  `;
  document.head.appendChild(style);
}

function createNightWorld() {
  const host=$("nrWorldContent"); if(!host || $("nrWorldTabs")) return;
  nrWorldStyles();
  const tabs=document.createElement("div"); tabs.id="nrWorldTabs";
  nrWorldModules.forEach((mod,i)=>{
    const b=document.createElement("button"); b.type="button"; b.className=i===0?"active":"secondary"; b.textContent=mod.title;
    b.addEventListener("click",()=>{tabs.querySelectorAll("button").forEach(x=>x.classList.toggle("active",x===b)); loadNightWorldModule(mod.key);});
    tabs.appendChild(b);
  });
  [["battle","NIGHT BATTLE"],["ranking","RANKING"],["achievements","ACHIEVEMENTS"]].forEach(([key,label])=>{
    const b=document.createElement("button");b.type="button";b.className="secondary";b.textContent=label;
    b.addEventListener("click",()=>{tabs.querySelectorAll("button").forEach(x=>x.classList.toggle("active",x===b));loadNightWorldSpecial(key);});
    tabs.appendChild(b);
  });
  host.parentElement.insertBefore(tabs,host);
  loadNightWorldModule("clubs");
}

async function loadNightWorldSpecial(key) {
  const host=$("nrWorldContent");if(!host)return;if(!user){host.textContent="Prijavi se da koristiš NIGHT WORLD module.";return;}
  host.replaceChildren();
  const card=document.createElement("div");card.className="card";
  const title=document.createElement("b");title.textContent=key==="battle"?"NIGHT BATTLE":key==="ranking"?"NIGHT RIDERS RANKING":"NIGHT ACHIEVEMENTS";card.appendChild(title);const refresh=document.createElement("button");refresh.type="button";refresh.className="secondary";refresh.textContent="↻ OSVEŽI";refresh.addEventListener("click",()=>{refresh.disabled=true;refresh.textContent="UČITAVAM...";loadNightWorldSpecial(key);});card.appendChild(refresh);host.appendChild(card);
  const list=document.createElement("div");list.className="nr-world-list";card.appendChild(list);
  if(key==="battle"){
    const form=document.createElement("form");form.className="nr-world-form";
    const makeField=(label,type,placeholder)=>{const w=document.createElement("label");w.textContent=label;const el=document.createElement("input");el.type=type;el.placeholder=placeholder||"";el.className="field";w.appendChild(el);form.appendChild(w);return el;};
    const name=makeField("Naziv prijave","text","Npr. E46 Night Edition");name.maxLength=80;name.required=true;
    const car=makeField("Automobil","text","Marka i model");car.maxLength=100;
    const desc=makeField("Opis","text","Ukratko predstavi svoj automobil");desc.maxLength=800;
    const photo=makeField("Fotografija (JPG, PNG ili WEBP)","file","");photo.accept="image/jpeg,image/png,image/webp";photo.required=true;
    const preview=document.createElement("img");preview.alt="Pregled fotografije";preview.style.cssText="display:none;width:100%;max-height:220px;object-fit:cover;border-radius:10px";
    photo.addEventListener("change",()=>{const f=photo.files?.[0];if(!f){preview.style.display="none";return;}if(!["image/jpeg","image/png","image/webp"].includes(f.type)||f.size>8*1024*1024){photo.value="";preview.style.display="none";return message("Izaberi JPG, PNG ili WEBP fotografiju do 8 MB.");}preview.src=URL.createObjectURL(f);preview.style.display="block";});
    const submit=document.createElement("button");submit.type="submit";submit.textContent="PRIJAVI AUTOMOBIL";form.append(preview,submit);card.appendChild(form);
    form.addEventListener("submit",async e=>{e.preventDefault();const f=photo.files?.[0];if(!f)return message("Dodaj fotografiju.");submit.disabled=true;submit.textContent="ŠALJEM...";
      const path=user.id+"/battle/"+Date.now()+"-"+f.name.replace(/[^a-zA-Z0-9._-]/g,"_");
      const up=await db.storage.from("member-media").upload(path,f,{upsert:false,contentType:f.type});
      if(up.error){submit.disabled=false;submit.textContent="PRIJAVI AUTOMOBIL";return message("Fotografija nije poslata: "+up.error.message);}
      const result=await db.from("nr_battle_entries").insert({user_id:user.id,title:name.value.trim(),make_model:car.value.trim(),description:desc.value.trim(),image_path:path});
      if(result.error){await db.storage.from("member-media").remove([path]);message("Prijava nije sačuvana: "+result.error.message);}
      else{message("Tvoj automobil je prijavljen u NIGHT BATTLE!");loadNightWorldSpecial("battle");}
      submit.disabled=false;submit.textContent="PRIJAVI AUTOMOBIL";
    });
    const {data,error}=await db.from("nr_battle_entries").select("id,user_id,title,make_model,description,image_path,status,created_at").eq("status","open").order("created_at",{ascending:false}).limit(60);
    if(error){list.textContent="Ne mogu da učitam prijave: "+error.message;return;}
    if(!data?.length){list.textContent="Još nema prijava. Budi prvi!";return;}
    const ids=[...new Set(data.map(x=>x.user_id))];const p=await db.from("profiles").select("id,display_name").in("id",ids);const names=Object.fromEntries((p.data||[]).map(x=>[x.id,x.display_name||"NIGHT RIDER"]));
    const voteRows=await db.from("nr_battle_votes").select("entry_id,user_id").in("entry_id",data.map(x=>x.id));
    const voteCounts={},votedByMe=new Set();
    (voteRows.data||[]).forEach(v=>{voteCounts[v.entry_id]=(voteCounts[v.entry_id]||0)+1;if(v.user_id===user.id)votedByMe.add(v.entry_id);});
    for(const entry of data){const item=document.createElement("article");item.className="nr-world-item";const h=document.createElement("h3");h.textContent=entry.title;const meta=document.createElement("div");meta.className="nr-world-meta";meta.textContent=(entry.make_model||"Automobil")+" • "+(names[entry.user_id]||"Član");const img=document.createElement("img");img.src=publicPhotoUrl(entry.image_path);img.alt="Automobil prijavljen u NIGHT BATTLE";img.loading="lazy";img.style.cssText="width:100%;max-height:260px;object-fit:cover;border-radius:9px";item.append(h,meta,img);if(entry.description){const d=document.createElement("p");d.textContent=entry.description;item.appendChild(d);}
      const vote=document.createElement("button");vote.type="button";vote.className="secondary";vote.textContent="⚡ GLASAJ • "+(voteCounts[entry.id]||0);vote.disabled=entry.user_id===user.id||votedByMe.has(entry.id);vote.addEventListener("click",async()=>{vote.disabled=true;const r=await db.from("nr_battle_votes").insert({entry_id:entry.id,user_id:user.id});if(r.error){vote.disabled=false;return message(r.error.message);}message("Glas je zabeležen!");loadNightWorldSpecial("battle");});item.appendChild(vote);
      if(entry.user_id===user.id){const del=document.createElement("button");del.type="button";del.className="secondary";del.textContent="OBRIŠI PRIJAVU";del.addEventListener("click",async()=>{if(!confirm("Obrisati prijavu?"))return;const r=await db.from("nr_battle_entries").delete().eq("id",entry.id).eq("user_id",user.id);if(r.error)return message(r.error.message);await db.storage.from("member-media").remove([entry.image_path]);loadNightWorldSpecial("battle");});item.appendChild(del);}list.appendChild(item);
    }
    return;
  }
  if(key==="achievements"){
    const [all,earned]=await Promise.all([db.from("nr_achievements").select("id,title,description,icon").order("title"),db.from("nr_user_achievements").select("achievement_id,awarded_at").eq("user_id",user.id)]);
    if(all.error||earned.error){list.textContent="Dostignuća trenutno nisu dostupna.";return;}
    const mine=new Set((earned.data||[]).map(x=>x.achievement_id));
    (all.data||[]).forEach(a=>{const item=document.createElement("article");item.className="nr-world-item";const h=document.createElement("h3");h.textContent=(mine.has(a.id)?"🏅 ":"🔒 ")+(a.icon||"🏁")+" "+a.title;const d=document.createElement("p");d.textContent=a.description;const status=document.createElement("small");status.className="nr-world-meta";status.textContent=mine.has(a.id)?"OTKLJUČANO":"JOŠ NIJE OTKLJUČANO";item.append(h,d,status);list.appendChild(item);});
    if(!all.data?.length)list.textContent="Dostignuća će uskoro biti dostupna.";return;
  }
  const [profiles,posts,builds,routes,clubs,attendance,help,market,battles]=await Promise.all([
    db.from("profiles").select("id,display_name,city,avatar_path").limit(200),
    db.from("social_posts").select("user_id").limit(1000),
    db.from("nr_builds").select("user_id").limit(1000),
    db.from("nr_routes").select("user_id").limit(1000),
    db.from("nr_clubs").select("owner_id").limit(1000),
    db.from("event_attendees").select("user_id").limit(3000),
    db.from("nr_help_requests").select("user_id").eq("status","resolved").limit(1000),
    db.from("nr_market_listings").select("user_id").limit(1000),
    db.from("nr_battle_entries").select("user_id").limit(1000)
  ]);
  if(profiles.error){list.textContent="Rang lista nije dostupna: "+profiles.error.message;return;}
  const score={};const bump=(rows,field,points)=>{(rows||[]).forEach(x=>{score[x[field]]=(score[x[field]]||0)+points;});};
  bump(posts.data,"user_id",1);bump(builds.data,"user_id",3);bump(routes.data,"user_id",2);bump(clubs.data,"owner_id",2);bump(attendance.data,"user_id",5);bump(help.data,"user_id",2);bump(market.data,"user_id",1);bump(battles.data,"user_id",4);
  const formula=document.createElement("small");formula.className="nr-world-meta";formula.textContent="BODOVANJE: okupljanje +5 • NIGHT BUILD +3 • BATTLE +4 • pomoć +2 • ruta +2 • objava/oglas +1";card.appendChild(formula);
  const sorted=(profiles.data||[]).map(p=>({...p,points:score[p.id]||0})).sort((a,b)=>b.points-a.points||String(a.display_name).localeCompare(String(b.display_name),"sr")).slice(0,50);
  sorted.forEach((p,i)=>{const item=document.createElement("article");item.className="nr-world-item";const h=document.createElement("h3");h.textContent=(i===0?"🥇":i===1?"🥈":i===2?"🥉":"#"+(i+1))+" "+(p.display_name||"NIGHT RIDER");const m=document.createElement("div");m.className="nr-world-meta";m.textContent=(p.city||"Srbija")+" • "+p.points+" POENA";item.append(h,m);list.appendChild(item);});
  if(!sorted.length)list.textContent="Rang lista će se popuniti kada članovi počnu da doprinose zajednici.";
}

function nrWorldField(field) {
  const [key,label,type,max]=field;
  const wrap=document.createElement("label"); wrap.textContent=label;
  let input;
  if(type==="textarea"){input=document.createElement("textarea");input.rows=3;}
  else if(type==="select"){
    input=document.createElement("select");
    const opts= key==="category" ? [["general","Opšta ekipa"],["brand","Marka"],["model","Model"],["city","Grad"],["tuning","Tuning"]] :
      key==="listing_type" ? [["car","Automobil"],["part","Auto-delovi"],["wheels","Felne"],["tyres","Gume"],["accessory","Oprema"],["service","Usluge"]] :
      [["breakdown","Kvar / pomoć na putu"],["mechanic","Mehaničar"],["parts","Delovi"],["advice","Savet"],["other","Ostalo"]];
    opts.forEach(([v,t])=>{const o=document.createElement("option");o.value=v;o.textContent=t;input.appendChild(o);});
  } else {input=document.createElement("input");input.type=type; if(type==="number"){input.min="0";input.step="0.1";}}
  input.name=key; if(max) input.maxLength=max; input.className="field";
  if((key==="name"||key==="title"||key==="body"||key==="start_point"||key==="end_point"||key==="category"||key==="listing_type") && key!=="body" ? true : false) input.required=true;
  if(key==="distance_km"||key==="price"){input.min="0";input.max=key==="distance_km"?"10000":"100000000";}
  if(type==="text"||type==="textarea") input.autocomplete="off";
  wrap.appendChild(input); return wrap;
}

async function loadNightWorldModule(key) {
  const host=$("nrWorldContent"); if(!host) return;
  const mod=nrWorldModules.find(x=>x.key===key); if(!mod) return;
  host.replaceChildren();
  if(!user){host.textContent="Prijavi se da koristiš NIGHT WORLD module.";return;}
  const formCard=document.createElement("div");formCard.className="card";
  const heading=document.createElement("b");heading.textContent=mod.title+" • DODAJ NOVO";formCard.appendChild(heading);
  const form=document.createElement("form");form.className="nr-world-form";
  mod.fields.forEach(field=>form.appendChild(nrWorldField(field)));
  let storyPhoto=null;
  if(key==="stories"){
    const photoWrap=document.createElement("label");photoWrap.textContent="Fotografija (opciono)";
    storyPhoto=document.createElement("input");storyPhoto.type="file";storyPhoto.accept="image/jpeg,image/png,image/webp,image/gif";storyPhoto.className="field";
    const preview=document.createElement("img");preview.alt="Pregled NIGHT STORY fotografije";preview.style.cssText="display:none;width:100%;max-height:220px;object-fit:cover;border-radius:10px";
    storyPhoto.addEventListener("change",()=>{const file=storyPhoto.files?.[0];if(!file){preview.style.display="none";return;}if(!["image/jpeg","image/png","image/webp","image/gif"].includes(file.type)||file.size>5*1024*1024){storyPhoto.value="";preview.style.display="none";return message("Izaberi JPG, PNG, WEBP ili GIF do 5 MB.");}preview.src=URL.createObjectURL(file);preview.style.display="block";});
    photoWrap.append(storyPhoto,preview);form.appendChild(photoWrap);
  }
  const submit=document.createElement("button");submit.type="submit";submit.textContent=key==="stories"?"OBJAVI STORY":"OBJAVI";
  form.appendChild(submit);formCard.appendChild(form);host.appendChild(formCard);
  const listCard=document.createElement("div");listCard.className="card";
  const listTitle=document.createElement("b");listTitle.textContent="NAJNOVIJE • "+mod.title;listCard.appendChild(listTitle);
  const refreshWorld=document.createElement("button");refreshWorld.type="button";refreshWorld.className="secondary";refreshWorld.textContent="↻ OSVEŽI OBJAVE";refreshWorld.setAttribute("aria-label","Osveži "+mod.title);refreshWorld.addEventListener("click",()=>{refreshWorld.disabled=true;refreshWorld.textContent="UČITAVAM...";loadNightWorldModule(key);});listCard.appendChild(refreshWorld);
  const worldSearch=document.createElement("input");worldSearch.type="search";worldSearch.className="field";worldSearch.placeholder="Pretraži "+mod.title.toLowerCase()+"...";worldSearch.setAttribute("aria-label","Pretraži "+mod.title);
  const worldCount=document.createElement("small");worldCount.className="nr-world-meta";worldCount.setAttribute("aria-live","polite");
  const list=document.createElement("div");list.className="nr-world-list";listCard.append(worldSearch,worldCount,list);host.appendChild(listCard);
  const filterWorldItems=()=>{const term=worldSearch.value.trim().toLocaleLowerCase("sr");let shown=0;list.querySelectorAll(":scope > .nr-world-item").forEach(item=>{const match=!term||(item.dataset.search||"").includes(term);item.hidden=!match;if(match)shown++;});worldCount.textContent=term?shown+" / "+list.querySelectorAll(":scope > .nr-world-item").length+" REZULTATA":shown+" OBJAVA";};
  worldSearch.addEventListener("input",filterWorldItems);
  form.addEventListener("submit",async event=>{
    event.preventDefault(); if(!user)return;
    if(!form.reportValidity()) return;
    const payload={};
    mod.fields.forEach(([field])=>{const el=form.elements.namedItem(field);const value=String(el?.value||"").trim();if(value)payload[field]=field==="price"||field==="distance_km"?Number(value):value;});
    if(key==="stories" && payload.body && payload.body.length>300) return message("Story može imati najviše 300 karaktera.");
    if((key==="market"||key==="routes") && Object.values(payload).some(v=>typeof v==="number"&&!Number.isFinite(v))) return message("Proveri unete brojčane vrednosti.");
    if(key==="stories") payload.expires_at=new Date(Date.now()+24*60*60*1000).toISOString();
    if(key==="clubs") payload.owner_id=user.id;
    else payload.user_id=user.id;
    if(key==="routes" && (!payload.start_point||!payload.end_point)) return message("Unesi početnu i krajnju tačku rute.");
    if(key==="market" && !payload.listing_type) return message("Izaberi kategoriju oglasa.");
    if(key==="stories" && !payload.body && !storyPhoto?.files?.[0]) return message("Dodaj tekst ili fotografiju u story.");
    submit.disabled=true;submit.textContent="OBJAVLJUJEM...";
    let uploadedStoryPath=null;
    const storyFile=storyPhoto?.files?.[0];
    if(key==="stories" && storyFile){
      uploadedStoryPath=user.id+"/stories/"+Date.now()+"-"+storyFile.name.replace(/[^a-zA-Z0-9._-]/g,"_");
      const upload=await db.storage.from("member-media").upload(uploadedStoryPath,storyFile,{upsert:false,contentType:storyFile.type});
      if(upload.error){submit.disabled=false;submit.textContent="OBJAVI STORY";return message("Fotografija nije poslata: "+upload.error.message);}
      payload.image_path=uploadedStoryPath;
    }
    const {error}=await db.from(mod.table).insert(payload);
    submit.disabled=false;submit.textContent=key==="stories"?"OBJAVI STORY":"OBJAVI";
    if(error){if(uploadedStoryPath)await db.storage.from("member-media").remove([uploadedStoryPath]);console.error("NIGHT WORLD:",error);return message("Objava nije uspela: "+error.message);}
    form.reset();message("Uspešno objavljeno!");loadNightWorldModule(key);
  });
  const query= key==="clubs" ? db.from(mod.table).select(mod.columns).order("created_at",{ascending:false}).limit(60) :
    key==="stories" ? db.from(mod.table).select("id,user_id,body,image_path,expires_at,created_at").gt("expires_at",new Date().toISOString()).order("created_at",{ascending:false}).limit(60) :
    db.from(mod.table).select(mod.columns).order("created_at",{ascending:false}).limit(60);
  const {data,error}=await query;
  if(error){list.textContent="Ne mogu da učitam sadržaj: "+error.message;return;}
  if(!data?.length){const empty=document.createElement("div");empty.className="nr-world-empty";empty.textContent="Još nema objava. Budi prvi!";list.appendChild(empty);return;}
  const ids=[...new Set(data.map(x=>x.user_id||x.owner_id).filter(Boolean))];
  let profiles=[];
  if(ids.length){const result=await db.from("profiles").select("id,display_name,city").in("id",ids);profiles=result.data||[];}
  const names=Object.fromEntries(profiles.map(p=>[p.id,p.display_name||"NIGHT RIDER"]));
  let buildUpdatesById={};
  if(key==="builds"){
    const updates=await db.from("nr_build_updates").select("id,build_id,user_id,title,details,cost,created_at").in("build_id",data.map(x=>x.id)).order("created_at",{ascending:false});
    if(!updates.error)(updates.data||[]).forEach(update=>{(buildUpdatesById[update.build_id] ||= []).push(update);});
  }
  let clubCounts={};
  const myClubIds=new Set();
  if(key==="clubs" && data.length){
    const memberships=await db.from("nr_club_members").select("club_id,user_id").in("club_id",data.map(x=>x.id));
    if(!memberships.error)(memberships.data||[]).forEach(member=>{
      clubCounts[member.club_id]=(clubCounts[member.club_id]||0)+1;
      if(member.user_id===user.id)myClubIds.add(member.club_id);
    });
  }
  for(const item of data){
    const card=document.createElement("article");card.className="nr-world-item";
    const title=document.createElement("h3");title.textContent=item.title||item.name||"NIGHT RIDERS STORY";
    const ownerId=item.user_id||item.owner_id;
    const meta=document.createElement("div");meta.className="nr-world-meta";meta.textContent=(names[ownerId]||"Član NIGHT RIDERS")+(item.city?" • "+item.city:"")+(item.created_at?" • "+new Date(item.created_at).toLocaleDateString("sr-RS"):"");
    card.append(title,meta);
    const detail=document.createElement("p");detail.className="small";
    detail.textContent=item.description||item.details||item.body||[item.make_model,item.start_point&&("START: "+item.start_point),item.end_point&&("CILJ: "+item.end_point),item.distance_km&&item.distance_km+" km"].filter(Boolean).join(" • ")||"";
    if(detail.textContent)card.appendChild(detail);
    if(key==="stories" && item.image_path){const storyImg=document.createElement("img");storyImg.src=publicPhotoUrl(item.image_path);storyImg.alt="NIGHT RIDERS story fotografija";storyImg.loading="lazy";storyImg.style.cssText="width:100%;max-height:300px;object-fit:cover;border-radius:10px;margin-top:8px";card.appendChild(storyImg);}
    if(key==="builds"){
      const updatesBox=document.createElement("div");updatesBox.className="nr-world-updates";
      const updatesHeading=document.createElement("small");updatesHeading.className="nr-world-meta";updatesHeading.textContent="TOK PROJEKTA • "+(buildUpdatesById[item.id]||[]).length+" IZMENA";updatesBox.appendChild(updatesHeading);
      (buildUpdatesById[item.id]||[]).forEach(update=>{const row=document.createElement("p");row.className="small";row.textContent="🔧 "+update.title+(update.details?" — "+update.details:"")+(update.cost!=null?" • "+new Intl.NumberFormat("sr-RS").format(update.cost)+" RSD":"");updatesBox.appendChild(row);});
      card.appendChild(updatesBox);
    }
    if(item.price!=null){const price=document.createElement("b");price.textContent=new Intl.NumberFormat("sr-RS").format(item.price)+" RSD";card.appendChild(price);}
    if(key==="market" && item.contact){const contact=document.createElement("div");contact.className="nr-world-meta";contact.textContent="KONTAKT: "+item.contact;card.appendChild(contact);}
    if(item.status){const status=document.createElement("small");status.className="nr-world-meta";status.textContent="STATUS: "+item.status.toUpperCase();card.appendChild(status);}
    const actions=document.createElement("div");actions.className="nr-world-actions";
    if(key==="builds" && ownerId===user.id){
      const updateButton=document.createElement("button");updateButton.type="button";updateButton.className="secondary";updateButton.textContent="＋ DODAJ IZMENE";
      updateButton.addEventListener("click",async()=>{const updateTitle=prompt("Naziv faze ili izmene (npr. Novi izduv):");if(!updateTitle?.trim())return;const details=prompt("Opis izmene (opciono):")||"";const costRaw=prompt("Trošak u RSD (opciono):");const cost=costRaw?.trim()?Number(costRaw):null;if(costRaw?.trim()&&(!Number.isFinite(cost)||cost<0))return message("Unesi ispravan iznos.");const result=await db.from("nr_build_updates").insert({build_id:item.id,user_id:user.id,title:updateTitle.trim(),details:details.trim(),cost});if(result.error)return message("Izmena nije sačuvana: "+result.error.message);message("Faza projekta je dodata.");loadNightWorldModule("builds");});
      actions.appendChild(updateButton);
    }
    if(key==="clubs"){
      const count=document.createElement("small");count.className="nr-world-meta";
      const join=document.createElement("button");join.type="button";join.className="secondary";
      const renderClubMembership=()=>{const joined=myClubIds.has(item.id);join.textContent=joined?"NAPUSTI EKIPU":"PRIDRUŽI SE";join.setAttribute("aria-label",joined?"Napusti ekipu "+(item.name||item.title||""):"Pridruži se ekipi "+(item.name||item.title||""));count.textContent=(clubCounts[item.id]||0)+" ČLANOVA";};
      join.addEventListener("click",async()=>{
        join.disabled=true;
        if(myClubIds.has(item.id)){
          if(!confirm("Da li želiš da napustiš ovu ekipu?")){join.disabled=false;return;}
          const {error}=await db.from("nr_club_members").delete().eq("club_id",item.id).eq("user_id",user.id);
          if(error){join.disabled=false;return message("Napuštanje ekipe nije uspelo: "+error.message);}
          myClubIds.delete(item.id);clubCounts[item.id]=Math.max(0,(clubCounts[item.id]||0)-1);message("Napustio si ekipu.");
        }else{
          const {error}=await db.from("nr_club_members").insert({club_id:item.id,user_id:user.id});
          if(error){join.disabled=false;if(error.code==="23505")return message("Već si član ove ekipe.");return message("Pridruživanje nije uspelo: "+error.message);}
          myClubIds.add(item.id);clubCounts[item.id]=(clubCounts[item.id]||0)+1;message("Pridružio si se ekipi!");
        }
        renderClubMembership();join.disabled=false;
      });
      renderClubMembership();actions.append(count,join);
    }
    if(key==="help" && item.status==="open"){
      const resolve=document.createElement("button");resolve.type="button";resolve.className="secondary";resolve.textContent=ownerId===user.id?"OZNAČI REŠENO":"";
      if(ownerId===user.id){resolve.addEventListener("click",async()=>{const {error}=await db.from(mod.table).update({status:"resolved"}).eq("id",item.id).eq("user_id",user.id);if(error)return message(error.message);loadNightWorldModule(key);});actions.appendChild(resolve);}
    }
    if(key==="market" && item.status==="active" && ownerId===user.id){
      const sold=document.createElement("button");sold.type="button";sold.className="secondary";sold.textContent="OZNAČI KAO PRODATO";
      sold.addEventListener("click",async()=>{if(!confirm("Označiti oglas kao prodat?"))return;const {error}=await db.from(mod.table).update({status:"sold"}).eq("id",item.id).eq("user_id",user.id);if(error)return message(error.message);message("Oglas je označen kao prodat.");loadNightWorldModule(key);});actions.appendChild(sold);
    }
    if(ownerId===user.id){
      const del=document.createElement("button");del.type="button";del.className="secondary";del.textContent="OBRIŠI";
      del.addEventListener("click",async()=>{if(!confirm("Obrisati ovu objavu?"))return;const ownerField=key==="clubs"?"owner_id":"user_id";const {error}=await db.from(mod.table).delete().eq("id",item.id).eq(ownerField,user.id);if(error)return message("Brisanje nije uspelo: "+error.message);if(key==="stories"&&item.image_path)await db.storage.from("member-media").remove([item.image_path]);loadNightWorldModule(key);});
      actions.appendChild(del);
    }
    if(actions.childElementCount)card.appendChild(actions);
    card.dataset.search=[title.textContent,meta.textContent,detail.textContent,item.make_model||"",item.start_point||"",item.end_point||"",item.contact||"",item.city||"",item.category||"",item.listing_type||"",item.status||"",item.price!=null?String(item.price):"",item.distance_km!=null?String(item.distance_km):""].join(" ").toLocaleLowerCase("sr");
    list.appendChild(card);
  }
  filterWorldItems();
}

function setupConnectionStatus() {
  const main = document.querySelector("main");
  if (!main || $("nrConnectionStatus")) return;
  const status = document.createElement("div");
  status.id = "nrConnectionStatus";
  status.className = "nr-connection-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const render = () => {
    const online = navigator.onLine;
    status.textContent = online
      ? "● POVEZAN SI NA MREŽU"
      : "● NEMA INTERNETA — prikazani su samo ranije učitani podaci";
    status.classList.toggle("is-offline", !online);
    status.classList.toggle("is-online", online);
  };
  main.prepend(status);
  render();
  window.addEventListener("online", render);
  window.addEventListener("offline", render);
}

function connectApp() {
  document.querySelectorAll("nav button").forEach(button => {
    button.addEventListener("click", () => showTab(button.dataset.tab));
  });

  $("signUp")?.addEventListener("click", register);
  $("signIn")?.addEventListener("click", login);
  $("signOut")?.addEventListener("click", logout);
  $("deleteAccount")?.addEventListener("click", deleteMyAccount);
  $("saveProfile")?.addEventListener("click", saveProfile);
  $("saveCar")?.addEventListener("click", saveCar);
  $("createEvent")?.addEventListener("click", createMeetup);
  $("liveOn")?.addEventListener("click", startLive);
  $("liveOff")?.addEventListener("click", stopLive);
  $("addGarageCar")?.addEventListener("click", addGarageCar);
  $("uploadProfilePhoto")?.addEventListener("click", uploadProfilePhoto);
  $("updateBtn")?.addEventListener("click", checkForUpdates);
  $("nrRefreshInbox")?.addEventListener("click", loadPrivateInbox);
  $("nrMapLocate")?.addEventListener("click", centerMapOnMe);
}

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  installPrompt = event;
  $("installBtn")?.classList.remove("hidden");
});

document.addEventListener("DOMContentLoaded", async () => {
  if (!window.NR_CONFIG?.SUPABASE_URL ||
      !window.NR_CONFIG?.SUPABASE_ANON_KEY ||
      !window.supabase?.createClient) {
    message("Nedostaje Supabase konfiguracija.");
    return;
  }

  setupConnectionStatus();
  setupPageAnnouncements();
  setupProfileProgress();
  setupGaragePhotoPreview();
  initializeMap();
  createChatInterface();
  createSocialInterface();
  createNotificationInterface();
  connectApp();

  $("installBtn")?.addEventListener("click", async () => {
    if (!installPrompt) {
      message("U meniju pregledača izaberi Dodaj na početni ekran.");
      return;
    }

    installPrompt.prompt();
    await installPrompt.userChoice;

    installPrompt = null;
    $("installBtn")?.classList.add("hidden");
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(error => {
      console.error("Service worker:", error);
    });
  }

  const { data, error } = await db.auth.getSession();

  if (error) {
    message("Greška prijave: " + error.message);
    return;
  }

  user = data.session?.user || null;

  updateAccount();
  await loadEverything();

  const sharedLink = window.location.hash;
  if (sharedLink.startsWith("#nr-car-")) showTab("garage");
  else if (sharedLink.startsWith("#nr-member-") || sharedLink.startsWith("#nr-social-post-")) showTab("community");
  else if (sharedLink.startsWith("#nr-meetup-")) showTab("events");

  db.auth.onAuthStateChange((_event, session) => {
    user = session?.user || null;

    if (!user) {
      stopLiveWatcher();
      stopChatRealtime();
      stopNotificationsRealtime();

      chatMessages = [];
      chatProfiles = {};
      notifications = [];
      notificationsPanelOpen = false;
      clearAccountPrivateUI();

      resetMeetupForm();
      renderNotifications();
    }

    updateAccount();

    setTimeout(loadEverything, 0);
  });

  mapRefreshTimer = setInterval(() => {
    if (user && map) loadLiveLocations();
  }, 30000);
});
