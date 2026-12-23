
const supabaseClient = window.supabase.createClient(
  window.NR_CONFIG.SUPABASE_URL,
  window.NR_CONFIG.SUPABASE_ANON_KEY
);

let currentUser = null;
let currentProfile = null;

const $ = (id) => document.getElementById(id);

function showMessage(message) {
  const el = $("message");
  if (el) el.textContent = message;
}

async function loadUser() {
  const { data, error } = await supabaseClient.auth.getUser();

  if (error) {
    showMessage(error.message);
    return;
  }

  currentUser = data.user;

  if (currentUser) {
    await loadProfile();
    await loadCars();
    await loadMeetups();
    await loadLiveLocations();
  }

  updateAuthView();
}

function updateAuthView() {
  const login = $("login-section");
  const app = $("app-section");

  if (login) login.hidden = !!currentUser;
  if (app) app.hidden = !currentUser;

  const userInfo = $("user-info");
  if (userInfo) {
    userInfo.textContent = currentUser
      ? currentUser.email
      : "Niste prijavljeni";
  }
}

async function register(email, password, username) {
  const { data, error } = await supabaseClient.auth.signUp({
    email,
    password,
    options: {
      data: {
        username,
        display_name: username
      }
    }
  });

  if (error) {
    showMessage(error.message);
    return;
  }

  showMessage(
    "Registracija je uspešna. Ako je potvrda emaila uključena, proveri email."
  );

  currentUser = data.user;
  updateAuthView();
}

async function login(email, password) {
  const { data, error } =
    await supabaseClient.auth.signInWithPassword({
      email,
      password
    });

  if (error) {
    showMessage(error.message);
    return;
  }

  currentUser = data.user;
  await loadUser();
  showMessage("Uspešno ste prijavljeni.");
}

async function logout() {
  const { error } = await supabaseClient.auth.signOut();

  if (error) {
    showMessage(error.message);
    return;
  }

  currentUser = null;
  currentProfile = null;
  updateAuthView();
  showMessage("Odjavljeni ste.");
}

async function loadProfile() {
  if (!currentUser) return;

  const { data, error } = await supabaseClient
    .from("profiles")
    .select("*")
    .eq("id", currentUser.id)
    .maybeSingle();

  if (error) {
    showMessage(error.message);
    return;
  }

  currentProfile = data;

  if ($("profile-name")) {
    $("profile-name").value = data?.display_name || "";
  }

  if ($("profile-city")) {
    $("profile-city").value = data?.city || "";
  }

  if ($("profile-bio")) {
    $("profile-bio").value = data?.bio || "";
  }
}

async function saveProfile() {
  if (!currentUser) return;

  const profile = {
    id: currentUser.id,
    display_name: $("profile-name")?.value || "",
    city: $("profile-city")?.value || "",
    bio: $("profile-bio")?.value || ""
  };

  const { error } = await supabaseClient
    .from("profiles")
    .upsert(profile, { onConflict: "id" });

  if (error) {
    showMessage(error.message);
    return;
  }

  showMessage("Profil je sačuvan.");
  await loadProfile();
}

async function loadCars() {
  if (!currentUser) return;

  const { data, error } = await supabaseClient
    .from("cars")
    .select("*")
    .eq("user_id", currentUser.id)
    .order("created_at", { ascending: false });

  if (error) {
    showMessage(error.message);
    return;
  }

  const list = $("cars-list");
  if (!list) return;

  list.innerHTML = "";

  (data || []).forEach((car) => {
    const item = document.createElement("div");
    item.textContent =
      `${car.make || ""} ${car.model || ""} ${car.year || ""} — ${car.description || ""}`;
    list.appendChild(item);
  });
}

async function addCar() {
  if (!currentUser) return;

  const car = {
    user_id: currentUser.id,
    make: $("car-make")?.value || "",
    model: $("car-model")?.value || "",
    year: Number($("car-year")?.value) || null,
    description: $("car-description")?.value || ""
  };

  if (!car.make || !car.model) {
    showMessage("Unesi marku i model automobila.");
    return;
  }

  const { error } = await supabaseClient
    .from("cars")
    .insert(car);

  if (error) {
    showMessage(error.message);
    return;
  }

  showMessage("Automobil je dodat.");
  await loadCars();
}

async function loadMeetups() {
  const { data, error } = await supabaseClient
    .from("meetups")
    .select("id,title,city,address,starts_at,description,latitude,longitude,created_by")
    .order("starts_at", { ascending: true });

  if (error) {
    showMessage(error.message);
    return;
  }

  const list = $("meetups-list");
  if (!list) return;

  list.innerHTML = "";

  (data || []).forEach((meetup) => {
    const item = document.createElement("div");
    const date = meetup.starts_at
      ? new Date(meetup.starts_at).toLocaleString("sr-RS")
      : "";

    const title = document.createElement("h3");
    title.textContent = meetup.title || "Okupljanje";

    const details = document.createElement("p");
    details.textContent =
      `${meetup.city || ""} ${date} ${meetup.description || ""}`;

    item.append(title, details);
    list.appendChild(item);
  });
}

async function addMeetup() {
  if (!currentUser) {
    showMessage("Prijavi se da bi objavio okupljanje.");
    return;
  }

  const meetup = {
    created_by: currentUser.id,
    title: $("meetup-title")?.value || "",
    city: $("meetup-city")?.value || "",
    description: $("meetup-description")?.value || "",
    starts_at: $("meetup-date")?.value || null
  };

  if (!meetup.title || !meetup.city) {
    showMessage("Unesi naziv okupljanja i grad.");
    return;
  }

  const { error } = await supabaseClient
    .from("meetups")
    .insert(meetup);

  if (error) {
    showMessage(error.message);
    return;
  }

  showMessage("Okupljanje je objavljeno.");
  await loadMeetups();
}

async function loadLiveLocations() {
  if (!currentUser) return;

  const { data, error } = await supabaseClient
    .from("live_locations")
    .select("user_id,latitude,longitude,share_until,updated_at")
    .gt("share_until", new Date().toISOString());

  if (error) {
    showMessage(error.message);
    return;
  }

  const list = $("live-list");
  if (!list) return;

  list.innerHTML = "";

  (data || []).forEach((location) => {
    const item = document.createElement("p");
    item.textContent =
      `Član: ${location.user_id} — LIVE lokacija aktivna`;
    list.appendChild(item);
  });
}

async function startLive() {
  if (!currentUser) {
    showMessage("Prvo se prijavi.");
    return;
  }

  if (!navigator.geolocation) {
    showMessage("Telefon ne podržava GPS lokaciju.");
    return;
  }

  navigator.geolocation.getCurrentPosition(async (position) => {
    const latitude = Number(position.coords.latitude.toFixed(3));
    const longitude = Number(position.coords.longitude.toFixed(3));

    const shareUntil = new Date(
      Date.now() + 60 * 60 * 1000
    ).toISOString();

    const { error } = await supabaseClient
      .from("live_locations")
      .upsert({
        user_id: currentUser.id,
        latitude,
        longitude,
        share_until: shareUntil,
        updated_at: new Date().toISOString()
      }, { onConflict: "user_id" });

    if (error) {
      showMessage(error.message);
      return;
    }

    showMessage("LIVE lokacija je uključena na 60 minuta.");
    await loadLiveLocations();
  }, () => {
    showMessage("Dozvoli pristup lokaciji na telefonu.");
  }, {
    enableHighAccuracy: false,
    timeout: 10000
  });
}

async function stopLive() {
  if (!currentUser) return;

  const { error } = await supabaseClient
    .from("live_locations")
    .delete()
    .eq("user_id", currentUser.id);

  if (error) {
    showMessage(error.message);
    return;
  }

  showMessage("LIVE lokacija je isključena.");
  await loadLiveLocations();
}

function connectButtons() {
  $("register-button")?.addEventListener("click", () => {
    register(
      $("register-email")?.value,
      $("register-password")?.value,
      $("register-username")?.value
    );
  });

  $("login-button")?.addEventListener("click", () => {
    login(
      $("login-email")?.value,
      $("login-password")?.value
    );
  });

  $("logout-button")?.addEventListener("click", logout);
  $("save-profile-button")?.addEventListener("click", saveProfile);
  $("add-car-button")?.addEventListener("click", addCar);
  $("add-meetup-button")?.addEventListener("click", addMeetup);
  $("live-start-button")?.addEventListener("click", startLive);
  $("live-stop-button")?.addEventListener("click", stopLive);
}

document.addEventListener("DOMContentLoaded", async () => {
  if (!window.NR_CONFIG?.SUPABASE_URL ||
      !window.NR_CONFIG?.SUPABASE_ANON_KEY ||
      !window.supabase?.createClient) {
    showMessage("Nedostaje Supabase konfiguracija.");
    return;
  }

  connectButtons();

  supabaseClient.auth.onAuthStateChange((_event, session) => {
    currentUser = session?.user || null;
    updateAuthView();
  });

  await loadUser();
});
