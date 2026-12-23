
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
  document.querySelectorAll(".view").forEach(view => {
    view.classList.toggle("active", view.id === tab);
  });

  document.querySelectorAll("nav button").forEach(button => {
    button.classList.toggle("active", button.dataset.tab === tab);
  });

  if (tab === "home" && map) {
    setTimeout(() => map.invalidateSize(), 150);
  }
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

  if (error) {
    message(error.message);
    return;
  }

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

  if (error) {
    message(error.message);
    return;
  }

  user = data.user;
  await loadEverything();
  message("Uspešno si prijavljen!");
}

async function logout() {
  const { error } = await db.auth.signOut();

  if (error) {
    message(error.message);
    return;
  }

  user = null;
  updateAccount();
  $("liveStatus").textContent = "LIVE je isključen.";
  message("Uspešno si se odjavio.");
  showTab("home");
  await loadMeetups();
}

async function loadProfile() {
  if (!user) return;

  const { data, error } = await db
    .from("profiles")
    .select("display_name,city,bio")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    message(error.message);
    return;
  }

  $("pName").value = data?.display_name || "";
  $("pCity").value = data?.city || "";
  $("pBio").value = data?.bio || "";
}

async function saveProfile() {
  if (!user) return;

  const { error } = await db.from("profiles").upsert({
    id: user.id,
    display_name: $("pName").value.trim(),
    city: $("pCity").value.trim(),
    bio: $("pBio").value.trim()
  }, { onConflict: "id" });

  if (error) {
    message(error.message);
    return;
  }

  message("Profil je sačuvan!");
}

async function loadCars() {
  if (!user) return;

  const { data, error } = await db
    .from("cars")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (error) {
    message(error.message);
    return;
  }

  if (data?.length) {
    const car = data[0];
    $("carName").value =
      [car.make, car.model].filter(Boolean).join(" ");
    $("carYear").value = car.year || "";
    $("carEngine").value = car.description || "";
  }
}

async function saveCar() {
  if (!user) {
    message("Prvo se prijavi.");
    return;
  }

  const name = $("carName").value.trim();
  const year = Number($("carYear").value) || null;
  const engine = $("carEngine").value.trim();

  if (!name) {
    message("Unesi marku i model automobila.");
    return;
  }

  const parts = name.split(/\s+/);
  const make = parts.shift();
  const model = parts.join(" ") || make;

  const { error } = await db.from("cars").insert({
    user_id: user.id,
    make,
    model,
    year,
    description: engine
  });

  if (error) {
    message(error.message);
    return;
  }

  message("Automobil je sačuvan!");
  await loadCars();
}

function initializeMap() {
  if (!window.L || map) return;

  map = L.map("map").setView([44.0, 20.9], 7);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap"
  }).addTo(map);
}

function clearMarkers() {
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
    .from("meetups")
    .select("id,title,city,address,starts_at,description,latitude,longitude")
    .order("starts_at", { ascending: true });

  if (error) {
    message(error.message);
    return;
  }

  const list = $("eventList");
  const home = $("homeEvents");

  list.innerHTML = "";
  home.innerHTML = "";

  $("eventCount").textContent = data.length;

  if (map) clearMarkers();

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

    title.textContent = event.title || "Okupljanje";
    details.className = "small";
    details.textContent = `${event.city || ""} • ${date}`;
    description.className = "notice";
    description.textContent = event.description || "";

    content.append(title, details, description);
    card.appendChild(content);
    list.appendChild(card);

    const homeCard = document.createElement("div");
    homeCard.className = "card";
    homeCard.textContent =
      `${event.title} — ${event.city || ""} — ${date}`;
    home.appendChild(homeCard);

    if (map && event.latitude && event.longitude) {
      addMarker(event.latitude, event.longitude, event.title);
    }
  });

  if (map && user) await loadLiveLocations();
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
    message("Popuni naziv, lokaciju i datum okupljanja.");
    return;
  }

  const { error } = await db.from("meetups").insert({
    created_by: user.id,
    title,
    city,
    description,
    starts_at: new Date(date).toISOString()
  });

  if (error) {
    message(error.message);
    return;
  }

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
    .select("user_id,latitude,longitude,share_until")
    .gt("share_until", new Date().toISOString());

  if (error) {
    message(error.message);
    return;
  }

  data.forEach(location => {
    if (location.user_id !== user.id) {
      addMarker(
        location.latitude,
        location.longitude,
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
    message("GPS lokacija nije dostupna.");
    return;
  }

  navigator.geolocation.getCurrentPosition(async position => {
    const latitude = Number(position.coords.latitude.toFixed(3));
    const longitude = Number(position.coords.longitude.toFixed(3));

    const shareUntil = new Date(
      Date.now() + 60 * 60 * 1000
    ).toISOString();

    const { error } = await db.from("live_locations").upsert({
      user_id: user.id,
      latitude,
      longitude,
      share_until: shareUntil,
      updated_at: new Date().toISOString()
    }, { onConflict: "user_id" });

    if (error) {
      message(error.message);
      return;
    }

    $("liveStatus").textContent =
      "LIVE je uključen. Lokacija se deli najviše 60 minuta.";

    message("LIVE lokacija je uključena!");
    await loadMeetups();
  }, () => {
    message("Dozvoli pristup lokaciji u podešavanjima telefona.");
  }, {
    enableHighAccuracy: false,
    timeout: 15000
  });
}

async function stopLive() {
  if (!user) {
    message("Prvo se prijavi.");
    return;
  }

  const { error } = await db
    .from("live_locations")
    .delete()
    .eq("user_id", user.id);

  if (error) {
    message(error.message);
    return;
  }

  $("liveStatus").textContent = "LIVE je isključen.";
  message("LIVE lokacija je obrisana.");
  await loadMeetups();
}

async function loadEverything() {
  updateAccount();

  if (!user) return;

  await loadProfile();
  await loadCars();
  await loadMeetups();
}

function connectApp() {
  document.querySelectorAll("nav button").forEach(button => {
    button.addEventListener("click", () => {
      showTab(button.dataset.tab);
    });
  });

  $("signUp").addEventListener("click", register);
  $("signIn").addEventListener("click", login);
  $("signOut").addEventListener("click", logout);
  $("saveProfile").addEventListener("click", saveProfile);
  $("saveCar").addEventListener("click", saveCar);
  $("createEvent").addEventListener("click", createMeetup);
  $("liveOn").addEventListener("click", startLive);
  $("liveOff").addEventListener("click", stopLive);

  $("installBtn").addEventListener("click", async () => {
    if (!installPrompt) return;

    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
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

  const { data } = await db.auth.getSession();
  user = data.session?.user || null;

  await loadEverything();
  updateAccount();

  db.auth.onAuthStateChange((_event, session) => {
    user = session?.user || null;
    updateAccount();

    if (user) {
      setTimeout(loadEverything, 0);
    }
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
});
