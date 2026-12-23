
const db = window.supabase.createClient(
  window.NR_CONFIG.SUPABASE_URL,
  window.NR_CONFIG.SUPABASE_ANON_KEY
);

let user = null;
let map = null;
let markers = [];
let installPrompt = null;
let liveWatcher = null;
let liveRefreshTimer = null;
let mapRefreshTimer = null;
let lastKnownPosition = null;
let lastPublishedAt = 0;
let chatChannel = null;
let chatMessages = [];
let editingEventId = null;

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
    loadLiveLocations();
  }

  if (tab === "garage") loadGarage();

  if (tab === "community") {
    loadMembers();
    loadChat();
  }

  if (tab === "events") loadMeetups();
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
  stopLiveWatcher();

  if (user) {
    await db.from("live_locations")
      .delete()
      .eq("user_id", user.id);
  }

  await db.auth.signOut();

  user = null;
  chatMessages = [];
  updateAccount();

  if ($("liveStatus")) {
    $("liveStatus").textContent = "LIVE je isključen.";
  }

  if ($("pName")) $("pName").value = "";
  if ($("pCity")) $("pCity").value = "";
  if ($("pBio")) $("pBio").value = "";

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
      const img = document.createElement("img");
      img.src = publicPhotoUrl(data.avatar_path);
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

  if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) {
    return message("Izaberi sliku manju od 5 MB.");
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
  await loadLiveLocations();
}

/* MAPA I LIVE VOZAČI */

function initializeMap() {
  if (!window.L || map || !$("map")) return;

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

  const latitude = Number(position.coords.latitude.toFixed(6));
  const longitude = Number(position.coords.longitude.toFixed(6));
  const expiresAt = new Date(now + 5 * 60 * 1000).toISOString();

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
      "LIVE je uključen. Precizna GPS lokacija se osvežava." +
      (Number.isFinite(position.coords.accuracy)
        ? " Tačnost GPS-a: oko " + Math.round(position.coords.accuracy) + " m."
        : "");
  }

  if (map) {
    map.setView([latitude, longitude], 16);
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

  if ($("liveStatus")) {
    $("liveStatus").textContent = "Tražim tvoju lokaciju...";
  }

  liveWatcher = navigator.geolocation.watchPosition(
    async position => {
      lastKnownPosition = position;
      await publishLivePosition(position);
    },
    error => {
      let text = "Nije moguće očitati lokaciju.";

      if (error.code === 1) {
        text = "Dozvoli pristup lokaciji u podešavanjima telefona.";
      } else if (error.code === 2) {
        text = "Lokacija nije dostupna. Proveri GPS.";
      } else if (error.code === 3) {
        text = "GPS nije odgovorio. Pokušaj ponovo.";
      }

      if ($("liveStatus")) $("liveStatus").textContent = text;
      message(text);
    },
    {
      enableHighAccuracy: true,
      maximumAge: 0,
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

/* GARAŽA */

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
    owner.textContent =
      "Član: " + (names[car.user_id] || "NIGHT RIDERS");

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
      message("Automobil je dodat, ali fotografija nije poslata.");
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

/* ČLANOVI */

async function loadMembers() {
  const list = $("memberList");
  if (!list) return;

  list.replaceChildren();

  const { data, error } = await db
    .from("profiles")
    .select("id,display_name,city,avatar_path")
    .order("created_at", { ascending: false });

  if (error) {
    list.textContent = "Greška pri učitavanju članova: " + error.message;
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

/* NIGHT CHAT */

function createChatInterface() {
  const community = $("community");
  if (!community || $("nrChatCard")) return;

  const card = document.createElement("div");
  card.className = "card";
  card.id = "nrChatCard";

  const heading = document.createElement("h2");
  heading.textContent = "NIGHT CHAT";

  const description = document.createElement("p");
  description.className = "small";
  description.textContent =
    "Razgovaraj sa članovima NIGHT RIDERS zajednice.";

  const messages = document.createElement("div");
  messages.id = "nrChatMessages";
  messages.style.cssText =
    "height:280px;overflow-y:auto;background:#090a0d;border:1px solid #292d35;border-radius:10px;padding:10px;margin:12px 0;";

  const input = document.createElement("input");
  input.id = "nrChatInput";
  input.className = "field";
  input.maxLength = 2000;
  input.placeholder = "Napiši poruku...";

  const send = document.createElement("button");
  send.id = "nrChatSend";
  send.textContent = "POŠALJI PORUKU";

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

  card.append(heading, description, messages, input, send, note);
  community.prepend(card);
}

function renderChatMessages() {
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
    const row = document.createElement("div");
    row.style.cssText =
      "padding:8px 5px;border-bottom:1px solid #242831;";

    const name = document.createElement("b");
    name.textContent =
      item.user_id === user.id
        ? "Ti"
        : (item.display_name || "Član NIGHT RIDERS");

    name.style.color = "#ff5362";

    const time = document.createElement("small");
    time.style.cssText = "color:#858b96;margin-left:8px;";
    time.textContent = new Date(item.created_at)
      .toLocaleTimeString("sr-RS", {
        hour: "2-digit",
        minute: "2-digit"
      });

    const text = document.createElement("div");
    text.style.cssText =
      "white-space:pre-wrap;overflow-wrap:anywhere;margin-top:4px;";
    text.textContent = item.message;

    row.append(name, time, text);
    box.appendChild(row);
  });

  box.scrollTop = box.scrollHeight;
}

async function loadChat() {
  createChatInterface();

  if (!user) {
    chatMessages = [];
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

  chatMessages = (data || []).reverse();
  renderChatMessages();

  if (!chatChannel) {
    chatChannel = db
      .channel("night-riders-chat")
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "chat_messages"
        },
        payload => {
          const incoming = payload.new;

          if (!chatMessages.some(item => item.id === incoming.id)) {
            chatMessages.push(incoming);
            chatMessages = chatMessages.slice(-60);
            renderChatMessages();
          }
        }
      )
      .subscribe();
  }
}

async function sendChatMessage() {
  if (!user) {
    message("Prijavi se da bi slao poruke.");
    showTab("profile");
    return;
  }

  const input = $("nrChatInput");
  const text = input?.value.trim();

  if (!text) return;

  const button = $("nrChatSend");
  button.disabled = true;

  const { data: profile } = await db
    .from("profiles")
    .select("display_name")
    .eq("id", user.id)
    .maybeSingle();

  const { error } = await db.from("chat_messages").insert({
    user_id: user.id,
    display_name: profile?.display_name || "Član NIGHT RIDERS",
    message: text
  });

  button.disabled = false;

  if (error) return message("Poruka nije poslata: " + error.message);

  input.value = "";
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

  list.replaceChildren();
  home.replaceChildren();

  if ($("eventCount")) {
    $("eventCount").textContent = (data || []).length;
  }

  if (!data?.length) {
    list.textContent = "Još nema objavljenih okupljanja.";
    home.textContent = "Prvi organizuj okupljanje!";
    return;
  }

  data.forEach(event => {
    const date = event.starts_at
      ? new Date(event.starts_at).toLocaleString("sr-RS")
      : "Datum nije određen";

    const card = document.createElement("div");
    card.className = "card";

    const title = document.createElement("b");
    title.textContent = event.title;

    const details = document.createElement("p");
    details.className = "small";
    details.textContent = `${event.city} • ${date}`;

    const description = document.createElement("p");
    description.className = "notice";
    description.textContent =
      `${event.description || ""}${event.organizer_name ? " • Organizator: " + event.organizer_name : ""}`;

    card.append(title, details, description);

    if (user && event.organizer_id === user.id) {
      const actions = document.createElement("div");
      actions.className = "row";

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

    homeCard.append(homeTitle, homeDetails);
    home.appendChild(homeCard);
  });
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
  $("eTitle").scrollIntoView({ behavior: "smooth", block: "center" });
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
  button.disabled = true;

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
    const { data: profile } = await db.from("profiles")
      .select("display_name")
      .eq("id", user.id)
      .maybeSingle();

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

  button.disabled = false;

  if (error) {
    return message("Greška okupljanja: " + error.message);
  }

  const wasEditing = !!editingEventId;
  resetMeetupForm();

  message(wasEditing
    ? "Izmene okupljanja su sačuvane!"
    : "Okupljanje je objavljeno!");

  await loadMeetups();
}

/* UČITAVANJE APLIKACIJE */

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

  if ($("community")?.classList.contains("active")) {
    await loadChat();
  }

  if (map && user) await loadLiveLocations();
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
      if (status) status.textContent = "Nova verzija pronađena. Ažuriram...";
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

function connectApp() {
  document.querySelectorAll("nav button").forEach(button => {
    button.addEventListener("click", () => showTab(button.dataset.tab));
  });

  $("signUp")?.addEventListener("click", register);
  $("signIn")?.addEventListener("click", login);
  $("signOut")?.addEventListener("click", logout);
  $("saveProfile")?.addEventListener("click", saveProfile);
  $("saveCar")?.addEventListener("click", saveCar);
  $("createEvent")?.addEventListener("click", createMeetup);
  $("liveOn")?.addEventListener("click", startLive);
  $("liveOff")?.addEventListener("click", stopLive);
  $("addGarageCar")?.addEventListener("click", addGarageCar);
  $("uploadProfilePhoto")?.addEventListener("click", uploadProfilePhoto);
  $("updateBtn")?.addEventListener("click", checkForUpdates);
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
  createChatInterface();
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

  db.auth.onAuthStateChange((_event, session) => {
    user = session?.user || null;

    if (!user) {
      stopLiveWatcher();
      chatMessages = [];
      resetMeetupForm();
    }

    updateAccount();
    setTimeout(loadEverything, 0);
  });

  mapRefreshTimer = setInterval(() => {
    if (user && map) loadLiveLocations();
  }, 30000);
});
