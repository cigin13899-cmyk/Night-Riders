
const db = window.supabase.createClient(
  window.NR_CONFIG.SUPABASE_URL,
  window.NR_CONFIG.SUPABASE_ANON_KEY
);

let user = null;
let map = null;
let markers = [];
let installPrompt = null;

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
  document.querySelectorAll(".view").forEach(view =>
    view.classList.toggle("active", view.id === tab)
  );
  document.querySelectorAll("nav button").forEach(button =>
    button.classList.toggle("active", button.dataset.tab === tab)
  );

  if (tab === "home" && map) {
    setTimeout(() => map.invalidateSize(), 150);
  }

  if (tab === "garage") loadGarage();
  if (tab === "community") loadMembers();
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

async function register() {
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;

  if (!email || password.length < 8) {
    message("Unesi ispravan email i lozinku od najmanje 8 karaktera.");
    return;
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
  const { error } = await db.auth.signOut();
  if (error) return message(error.message);

  user = null;
  updateAccount();

  $("liveStatus").textContent = "LIVE je isključen.";
  $("pName").value = "";
  $("pCity").value = "";
  $("pBio").value = "";

  message("Uspešno si se odjavio.");
  showTab("home");
  await loadEverything();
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
      const { data: image } = db.storage
        .from("member-media")
        .getPublicUrl(data.avatar_path);

      const img = document.createElement("img");
      img.src = image.publicUrl;
      img.alt = "Fotografija profila";
      avatar.appendChild(img);
    } else {
      avatar.textContent = "◉";
    }
  }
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

  if (!file.type.startsWith("image/")) {
    return message("Izaberi ispravnu fotografiju.");
  }

  if (file.size > 5 * 1024 * 1024) {
    return message("Fotografija mora biti manja od 5 MB.");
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
    .select("make_model,year,engine")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) return message(error.message);

  $("carName").value = data?.make_model || "";
  $("carYear").value = data?.year || "";
  $("carEngine").value = data?.engine || "";
}

async function saveCar() {
  if (!user) return message("Prvo se prijavi.");

  const name = $("carName").value.trim();
  const year = Number($("carYear").value) || null;
  const engine = $("carEngine").value.trim();

  if (!name) return message("Unesi marku i model automobila.");

  const { error } = await db.from("cars").upsert({
    user_id: user.id,
    make_model: name,
    year,
    engine
  }, { onConflict: "user_id" });

  if (error) return message(error.message);

  message("Automobil na profilu je sačuvan!");
}

function initializeMap() {
  if (!window.L || map) return;

  map = L.map("map").setView([44.0, 20.9], 7);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap"
  }).addTo(map);
}

function clearMarkers() {
  if (!map) return;
  markers.forEach(marker => map.removeLayer(marker));
  markers = [];
}

function addMarker(lat, lon, title) {
  if (!map || lat == null || lon == null) return;

  const marker = L.marker([lat, lon])
    .addTo(map)
    .bindPopup(title);

  markers.push(marker);
}

async function loadMeetups() {
  const { data, error } = await db
    .from("events")
    .select("id,title,city,starts_at,description,organizer_name")
    .eq("status", "published")
    .order("starts_at", { ascending: true });

  if (error) {
    message("Greška pri učitavanju okupljanja: " + error.message);
    return;
  }

  const list = $("eventList");
  const home = $("homeEvents");

  list.replaceChildren();
  home.replaceChildren();

  $("eventCount").textContent = data.length;

  if (!data.length) {
    list.textContent = "Još nema objavljenih okupljanja.";
    home.textContent = "Prvi organizuj okupljanje!";
    return;
  }

  data.forEach(event => {
    const date = event.starts_at
      ? new Date(event.starts_at).toLocaleString("sr-RS")
      : "Datum nije određen";

    const card = document.createElement("div");
    card.className = "card meet";

    const content = document.createElement("div");
    const title = document.createElement("b");
    const details = document.createElement("p");
    const description = document.createElement("p");

    title.textContent = event.title;
    details.className = "small";
    details.textContent = `${event.city} • ${date}`;
    description.className = "notice";
    description.textContent =
      `${event.description || ""} ${event.organizer_name ? " • Organizator: " + event.organizer_name : ""}`;

    content.append(title, details, description);
    card.appendChild(content);
    list.appendChild(card);

    const homeCard = document.createElement("div");
    homeCard.className = "card";
    homeCard.textContent = `${event.title} — ${event.city} — ${date}`;
    home.appendChild(homeCard);
  });

  if (user) await loadLiveLocations();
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

  if (!title || !city || !date) {
    return message("Popuni naziv, lokaciju i datum okupljanja.");
  }

  const { data: profile } = await db.from("profiles")
    .select("display_name")
    .eq("id", user.id)
    .maybeSingle();

  const { error } = await db.from("events").insert({
    organizer_id: user.id,
    organizer_name: profile?.display_name || "Član NIGHT RIDERS",
    title,
    city,
    description,
    starts_at: new Date(date).toISOString()
  });

  if (error) return message(error.message);

  $("eTitle").value = "";
  $("ePlace").value = "";
  $("eDate").value = "";
  $("eDesc").value = "";

  message("Okupljanje je objavljeno!");
  await loadMeetups();
}

async function loadLiveLocations() {
  if (!user || !map) return;

  const { data, error } = await db
    .from("live_locations")
    .select("user_id,lat_approx,lon_approx,expires_at")
    .gt("expires_at", new Date().toISOString());

  if (error) return;

  clearMarkers();

  data.forEach(location => {
    if (location.user_id !== user.id) {
      addMarker(
        location.lat_approx,
        location.lon_approx,
        "LIVE član NIGHT RIDERS"
      );
    }
  });
}

async function startLive() {
  if (!user) {
    message("Prvo se prijavi.");
    showTab("profile");
    return;
  }

  if (!navigator.geolocation) {
    return message("GPS lokacija nije dostupna.");
  }

  navigator.geolocation.getCurrentPosition(async position => {
    const latitude = Number(position.coords.latitude.toFixed(2));
    const longitude = Number(position.coords.longitude.toFixed(2));

    const expiresAt = new Date(
      Date.now() + 5 * 60 * 1000
    ).toISOString();

    const { error } = await db.from("live_locations").upsert({
      user_id: user.id,
      lat_approx: latitude,
      lon_approx: longitude,
      expires_at: expiresAt,
      updated_at: new Date().toISOString()
    }, { onConflict: "user_id" });

    if (error) {
      message(error.message);
      return;
    }

    $("liveStatus").textContent =
      "LIVE je uključen. Približna lokacija se deli najviše 5 minuta.";

    message("LIVE lokacija je uključena!");
    await loadLiveLocations();
  }, () => {
    message("Dozvoli pristup lokaciji u podešavanjima telefona.");
  }, {
    enableHighAccuracy: false,
    timeout: 15000
  });
}

async function stopLive() {
  if (!user) return message("Prvo se prijavi.");

  const { error } = await db.from("live_locations")
    .delete()
    .eq("user_id", user.id);

  if (error) return message(error.message);

  $("liveStatus").textContent = "LIVE je isključen.";
  message("LIVE lokacija je obrisana!");
  await loadLiveLocations();
}

function publicPhotoUrl(path) {
  if (!path) return "";

  return db.storage
    .from("member-media")
    .getPublicUrl(path).data.publicUrl;
}

async function loadGarage() {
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

  if (!cars?.length) {
    list.textContent = "Još nema automobila u Garaži. Budi prvi!";
    return;
  }

  const userIds = [...new Set(cars.map(car => car.user_id))];

  const { data: profiles } = await db
    .from("profiles")
    .select("id,display_name,city")
    .in("id", userIds);

  const names = Object.fromEntries(
    (profiles || []).map(profile => [
      profile.id,
      profile.display_name
    ])
  );

  for (const car of cars) {
    const { data: photos } = await db
      .from("garage_photos")
      .select("storage_path")
      .eq("car_id", car.id)
      .order("created_at", { ascending: true });

    const card = document.createElement("div");
    card.className = "garage-item";

    const photo = document.createElement("div");
    photo.className = "garage-photo";

    if (photos?.length) {
      const img = document.createElement("img");
      img.src = publicPhotoUrl(photos[0].storage_path);
      img.alt = car.make_model;
      photo.appendChild(img);
    } else {
      photo.textContent = "🚘";
    }

    const info = document.createElement("div");
    info.className = "garage-info";

    const name = document.createElement("b");
    name.textContent = car.make_model;

    const details = document.createElement("p");
    details.className = "small";
    details.textContent =
      `${car.year || ""} ${car.engine || ""}`.trim();

    const owner = document.createElement("p");
    owner.className = "notice";
    owner.textContent = "Član: " + (names[car.user_id] || "NIGHT RIDERS");

    info.append(name, details, owner);

    if (photos?.length > 1) {
      const extra = document.createElement("p");
      extra.className = "notice";
      extra.textContent = `+ još ${photos.length - 1} fotografija`;
      info.appendChild(extra);
    }

    card.append(photo, info);
    list.appendChild(card);
  }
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
    !file.type.startsWith("image/") ||
    file.size > 5 * 1024 * 1024
  )) {
    return message("Svaka fotografija mora biti slika manja od 5 MB.");
  }

  const { data: car, error } = await db
    .from("garage_cars")
    .insert({
      user_id: user.id,
      make_model: makeModel,
      year,
      engine,
      description
    })
    .select()
    .single();

  if (error) return message(error.message);

  for (const file of files) {
    const path = `${user.id}/${car.id}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;

    const { error: uploadError } = await db.storage
      .from("member-media")
      .upload(path, file);

    if (uploadError) {
      message("Automobil je dodat, ali fotografija nije poslata: " + uploadError.message);
      continue;
    }

    const { error: photoError } = await db
      .from("garage_photos")
      .insert({
        car_id: car.id,
        user_id: user.id,
        storage_path: path
      });

    if (photoError) message(photoError.message);
  }

  $("garageMakeModel").value = "";
  $("garageYear").value = "";
  $("garageEngine").value = "";
  $("garageDescription").value = "";
  $("garagePhotos").value = "";

  message("Automobil je dodat u NIGHT GARAGE!");
  await loadGarage();
}

async function loadMembers() {
  const list = $("memberList");
  if (!list) return;

  list.replaceChildren();

  const { data, error } = await db
    .from("profiles")
    .select("id,display_name,city,avatar_path")
    .order("created_at", { ascending: false });

  if (error) {
    list.textContent = "Greška pri učitavanju članova.";
    return;
  }

  if (!data?.length) {
    list.textContent = "Još nema članova.";
    return;
  }

  data.forEach(member => {
    const card = document.createElement("div");
    card.className = "member-item";

    const info = document.createElement("div");
    info.className = "member-info";

    const avatar = document.createElement("div");
    avatar.className = "avatar";

    if (member.avatar_path) {
      const img = document.createElement("img");
      img.src = publicPhotoUrl(member.avatar_path);
      img.alt = "Fotografija člana";
      avatar.appendChild(img);
    } else {
      avatar.textContent = "◉";
    }

    const details = document.createElement("div");
    const name = document.createElement("b");
    const city = document.createElement("span");

    name.textContent = member.display_name || "Novi član";
    city.className = "notice";
    city.textContent = member.city || "Srbija";

    details.append(name, city);
    info.append(avatar, details);
    card.appendChild(info);
    list.appendChild(card);
  });
}

async function loadEverything() {
  updateAccount();

  await Promise.all([
    loadMeetups(),
    loadGarage(),
    loadMembers()
  ]);

  if (user) {
    await Promise.all([
      loadProfile(),
      loadCars()
    ]);
  }
}

async function checkForUpdates() {
  const status = $("updateStatus");

  if (!("serviceWorker" in navigator)) {
    status.textContent = "Ovaj pregledač ne podržava ažuriranje aplikacije.";
    return;
  }

  status.textContent = "Proveravam novu verziju...";

  try {
    const registration =
      await navigator.serviceWorker.getRegistration("./");

    if (!registration) {
      status.textContent = "Aplikacija još nije instalirala servisni radnik.";
      return;
    }

    let reloading = false;

    const reloadOnControllerChange = () => {
      if (reloading) return;
      reloading = true;
      status.textContent = "Aplikacija se ažurira...";
      window.location.reload();
    };

    navigator.serviceWorker.addEventListener(
      "controllerchange",
      reloadOnControllerChange,
      { once: true }
    );

    await registration.update();

    if (registration.waiting) {
      registration.waiting.postMessage("SKIP_WAITING");
      status.textContent = "Nova verzija pronađena. Ažuriram...";
      return;
    }

    if (registration.installing) {
      status.textContent = "Nova verzija se preuzima...";
      registration.installing.addEventListener("statechange", event => {
        if (event.target.state === "activated") {
          status.textContent = "Aplikacija je ažurirana. Osvežavam...";
          reloadOnControllerChange();
        }
      });
      return;
    }

    status.textContent = "Aplikacija je ažurirana. Koristiš najnoviju proverenu verziju.";
    navigator.serviceWorker.removeEventListener(
      "controllerchange",
      reloadOnControllerChange
    );
  } catch (error) {
    status.textContent = "Provera nije uspela: " + error.message;
  }
}

function connectApp() {
  document.querySelectorAll("nav button").forEach(button => {
    button.addEventListener("click", () => showTab(button.dataset.tab));
  });

  $("signUp").addEventListener("click", register);
  $("signIn").addEventListener("click", login);
  $("signOut").addEventListener("click", logout);
  $("saveProfile").addEventListener("click", saveProfile);
  $("saveCar").addEventListener("click", saveCar);
  $("createEvent").addEventListener("click", createMeetup);
  $("liveOn").addEventListener("click", startLive);
  $("liveOff").addEventListener("click", stopLive);
  $("addGarageCar").addEventListener("click", addGarageCar);
  $("uploadProfilePhoto").addEventListener("click", uploadProfilePhoto);
  $("updateBtn").addEventListener("click", checkForUpdates);

  $("installBtn").addEventListener("click", async () => {
    if (!installPrompt) {
      message("Ako se dugme ne pojavi, koristi meni pregledača i izaberi Dodaj na početni ekran.");
      return;
    }

    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    $("installBtn").classList.add("hidden");
  });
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

  initializeMap();
  connectApp();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(error => {
      console.error("Service worker:", error);
    });
  }

  const { data } = await db.auth.getSession();
  user = data.session?.user || null;

  updateAccount();
  await loadEverything();

  db.auth.onAuthStateChange((_event, session) => {
    user = session?.user || null;
    updateAccount();
    setTimeout(loadEverything, 0);
  });
});
