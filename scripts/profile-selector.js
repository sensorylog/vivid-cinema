import { auth } from "./firebase.js";
import { onAuthStateChanged, signOut, signInWithCustomToken } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import { clearActiveProfileId, ensureOwnerProfile, initializeProfileFoundation, getActiveProfileId, setActiveProfileId, validateProfileSession, withProfileTimeout, OWNER_PROFILE_ID } from "./profiles.js";
import { normalizeAvatarUrl } from "./profile-schema.js";

// Temporary product switch: Kids Mode remains implemented, but is not offered in Vivid.
const KIDS_MODE_ENABLED = false;
import { fetchProfiles, createProfile, updateProfile, deleteProfile, compressProfileImage, selectProfile, verifyProfilePin, setProfilePin, removeProfilePin, resetProfilePin, PROFILE_AVATARS, MAX_PROFILES } from "./profile-manager.js";

const $ = id => document.getElementById(id);
// Open Peeps by Pablo Stanley, public-domain CC0 artwork (commercial use permitted).
// Original Vivid character portraits. Each identity has its own silhouette, palette and signature detail.
const AVATAR_DESIGNS = Object.freeze({
  aurora: { bg:"#142c49", glow:"#78c9ef", skin:"#dca783", hair:"#24202a", coat:"#344d70", style:"swept", detail:"glasses", expression:"thoughtful" },
  ember: { bg:"#48251f", glow:"#f18a4d", skin:"#8d523d", hair:"#17151a", coat:"#b85d39", style:"curls", detail:"earring", expression:"bold" },
  nebula: { bg:"#26324e", glow:"#8f9be9", skin:"#edc6a7", hair:"#201b25", coat:"#526d8c", style:"long", detail:"scarf", expression:"soft" },
  eclipse: { bg:"#242a34", glow:"#c4a66b", skin:"#b97951", hair:"#17191d", coat:"#414a57", style:"crop", detail:"none", expression:"focused" },
  nova: { bg:"#493126", glow:"#e7a35e", skin:"#f0c4a0", hair:"#a75d36", coat:"#9a6338", style:"spikes", detail:"freckles", expression:"curious" },
  prism: { bg:"#30213f", glow:"#c18ae4", skin:"#74452f", hair:"#17151d", coat:"#68517f", style:"braids", detail:"earring", expression:"joyful" },
  orbit: { bg:"#18374a", glow:"#59b5d4", skin:"#c58b63", hair:"#24202a", coat:"#315d82", style:"windswept", detail:"none", expression:"adventurous" },
  titan: { bg:"#1c382e", glow:"#77b69a", skin:"#75432f", hair:"#171619", coat:"#355b4b", style:"shaved", detail:"beard", expression:"steady" },
  ripple: { bg:"#27413e", glow:"#8ccfc0", skin:"#d6a47d", hair:"#713c32", coat:"#4c7a72", style:"bob", detail:"none", expression:"gentle" },
  halo: { bg:"#4b3027", glow:"#f4bd68", skin:"#a86647", hair:"#7c4328", coat:"#b56c4e", style:"halo", detail:"none", expression:"radiant" },
  flux: { bg:"#24364a", glow:"#75c7d6", skin:"#e9c1a0", hair:"#294f65", coat:"#3c6575", style:"quiff", detail:"glasses", expression:"inventive" },
  onyx: { bg:"#252b32", glow:"#9da8b2", skin:"#563629", hair:"#17191c", coat:"#3e454c", style:"fade", detail:"none", expression:"composed" },
  solstice: { bg:"#49351f", glow:"#e9b76e", skin:"#b97952", hair:"#2b1c18", coat:"#8b633d", style:"shoulder-curls", detail:"scarf", expression:"story" },
  comet: { bg:"#48252a", glow:"#e77d79", skin:"#efc5a3", hair:"#17171c", coat:"#91434b", style:"swept-back", detail:"none", expression:"determined" },
  vortex: { bg:"#38283e", glow:"#ba8abf", skin:"#c58e68", hair:"#1d1a22", coat:"#68496f", style:"asymmetric", detail:"earring", expression:"maverick" },
  lumen: { bg:"#252c4b", glow:"#9ba9e8", skin:"#80503c", hair:"#c0b5a3", coat:"#4d5b87", style:"locs", detail:"glasses-beard", expression:"wise" }
});
const HAIR_SHAPES = Object.freeze({
  swept:"M72 119C61 76 87 42 129 43C166 43 192 67 184 111C168 95 151 82 127 83C103 83 88 99 72 119Z",
  curls:"M72 116C61 92 69 57 91 49C94 29 118 28 128 43C145 23 168 40 165 51C190 58 195 91 181 119L165 103L91 105Z",
  long:"M70 111C64 62 92 36 130 39C172 39 192 71 184 119L180 197L159 177L164 99C143 83 108 83 88 103L94 194L74 207Z",
  crop:"M77 104C75 66 95 47 130 47C163 47 181 67 179 104C154 88 105 89 77 104Z",
  spikes:"M75 108L65 76L91 88L88 54L113 78L128 43L141 78L168 55L164 89L190 76L179 115Z",
  braids:"M72 109C66 65 91 39 130 40C170 39 191 69 183 111L174 191L160 181L165 99C146 80 107 80 88 100L94 181L80 193Z",
  windswept:"M69 112C53 82 76 49 111 47C143 30 181 50 187 82C171 75 156 72 140 79C116 89 96 91 69 112Z",
  shaved:"M79 104C80 77 97 62 128 62C157 62 176 77 178 104C150 91 106 91 79 104Z",
  bob:"M69 116C61 68 89 40 129 42C171 42 194 73 185 122L177 175L160 165L166 104C143 83 106 83 87 105L94 166L77 178Z",
  halo:"M70 112C61 64 90 37 130 39C172 39 193 70 185 115C174 92 162 81 145 77C128 95 99 94 70 112Z",
  quiff:"M77 108C70 79 83 57 107 54C112 31 148 31 153 52C178 54 188 76 178 108C150 91 111 92 77 108Z",
  fade:"M79 103C82 76 99 65 130 65C158 65 175 78 178 103C150 92 105 92 79 103Z",
  "shoulder-curls":"M70 112C60 65 91 36 130 40C171 40 194 71 185 119L178 190L160 178L166 102C146 84 108 84 88 103L94 181L76 193Z",
  "swept-back":"M69 110C54 72 87 39 131 42C166 42 190 62 187 94C163 79 143 74 119 82C98 89 82 101 69 110Z",
  asymmetric:"M72 112C57 77 83 42 126 42C164 40 191 67 184 107C161 92 146 90 130 97C110 105 93 107 72 112Z",
  locs:"M73 113C64 75 88 42 128 42C169 42 190 70 183 113L176 190L163 181L169 99C151 80 105 80 87 101L94 183L79 192Z"
});
function avatarImageUrl(avatar) {
  const design = AVATAR_DESIGNS[avatar?.id] || AVATAR_DESIGNS.aurora;
  const hair = HAIR_SHAPES[design.style] || HAIR_SHAPES.swept;
  const eyes = design.expression === "soft" ? "M104 127q7 6 14 0M140 127q7 6 14 0" : "M103 126h13M140 126h13";
  const mouth = ["joyful","radiant","gentle","story"].includes(design.expression) ? "M112 158q16 15 32 0" : ["focused","composed","determined","steady"].includes(design.expression) ? "M116 159h24" : "M114 157q14 8 28 0";
  const freckles = design.detail === "freckles" ? '<g fill="#9a6047"><circle cx="94" cy="145" r="2"/><circle cx="101" cy="149" r="1.7"/><circle cx="162" cy="145" r="2"/><circle cx="155" cy="149" r="1.7"/></g>' : "";
  const beard = ["beard","glasses-beard"].includes(design.detail) ? '<path d="M91 151Q94 185 128 190Q162 185 165 151Q154 169 128 169Q102 169 91 151Z" fill="'+design.hair+'"/>' : "";
  const glasses = ["glasses","glasses-beard"].includes(design.detail) ? '<g fill="none" stroke="#222b39" stroke-width="4"><circle cx="108" cy="128" r="15"/><circle cx="148" cy="128" r="15"/><path d="M123 128h10M93 124l-8-3M163 124l8-3"/></g>' : "";
  const accessory = design.detail === "scarf" ? '<path d="M96 190L128 211L159 190L173 256H82Z" fill="#d6b06b"/>' : design.detail === "earring" ? '<circle cx="177" cy="157" r="5" fill="#e8c77f"/>' : "";
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="'+design.bg+'"/><stop offset="1" stop-color="#090d17"/></linearGradient><radialGradient id="glow"><stop stop-color="'+design.glow+'" stop-opacity=".6"/><stop offset="1" stop-color="'+design.glow+'" stop-opacity="0"/></radialGradient><linearGradient id="skin" x2=".8" y2="1"><stop stop-color="'+design.skin+'"/><stop offset="1" stop-color="#49302b"/></linearGradient><linearGradient id="coat" x2="1" y2="1"><stop stop-color="'+design.coat+'"/><stop offset="1" stop-color="#101522"/></linearGradient></defs><rect width="256" height="256" rx="28" fill="url(#bg)"/><circle cx="128" cy="104" r="112" fill="url(#glow)"/><circle cx="128" cy="108" r="88" fill="none" stroke="#fff" stroke-opacity=".13"/><path d="M30 256Q39 190 91 181L128 174L165 181Q217 190 226 256Z" fill="url(#coat)"/><path d="M108 166H148V197L128 216L108 197Z" fill="url(#skin)"/><path d="'+hair+'" fill="'+design.hair+'"/><ellipse cx="128" cy="119" rx="49" ry="62" fill="url(#skin)"/><path d="M80 112Q67 101 73 132Q77 146 88 145M176 112Q189 101 183 132Q179 146 168 145" fill="'+design.skin+'"/><path d="M95 111q12-8 23-1M139 110q12-7 23 1" stroke="'+design.hair+'" stroke-width="4" stroke-linecap="round" fill="none"/><path d="'+eyes+'" stroke="#24212a" stroke-width="4" stroke-linecap="round" fill="none"/><path d="M128 132l-7 17q7 5 14 0" fill="none" stroke="#9a6655" stroke-width="3" stroke-linecap="round"/><path d="'+mouth+'" stroke="#713e3d" stroke-width="4" stroke-linecap="round" fill="none"/>'+freckles+beard+glasses+accessory+'<path d="M78 111Q78 75 105 63" stroke="#fff" stroke-opacity=".18" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M0 242H256" stroke="#fff" stroke-opacity=".14"/><text x="128" y="235" text-anchor="middle" fill="#fff" fill-opacity=".7" font-family="Arial,sans-serif" font-size="9" font-weight="700" letter-spacing="2">'+String(avatar?.label || "VIVID").replace(/[<>&"]/g,"").toUpperCase()+'</text></svg>';
  return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg);
}
const grid = $("profile-grid");
const status = $("profile-status");
const dialog = $("profile-editor");
const form = $("profile-form");
const nameInput = $("profile-name");
const gallery = $("avatar-gallery");
const editorStatus = $("editor-status");
const saveButton = $("profile-save");
const deleteButton = $("profile-delete");
const photoInput = $("profile-photo");
const photoPreview = $("profile-photo-preview");
let user = null;
let profiles = [];
let editingId = null;
let profileActivityBound = false;
let profileActivityProfileId = "";
let profileActivityPingAt = 0;
let selectedAvatar = "aurora";
let selectedAvatarData = "";
let selectedAvatarUrl = "";
let selectedAvatarSource = "collection";
let manageMode = false;
let saving = false;
let pendingProfile = null;
let switchingProfile = false;
let pinSaving = false;
let profileMigrationState = "ready";
let profileMigrationPromise = null;


const destination = () => {
  let stored = "";
  try {
    stored = sessionStorage.getItem("vivid:profile-return-to:v1") || "";
    sessionStorage.removeItem("vivid:profile-return-to:v1");
  } catch {}
  const raw = stored || new URLSearchParams(location.search).get("returnTo") || "home.html";
  try {
    const url = new URL(raw, location.origin);
    if (url.origin !== location.origin || !url.pathname.endsWith(".html") ||
      ["/profiles.html","/auth.html","/login.html","/account.html"].includes(url.pathname)) return "home.html";
    return url.pathname.replace(/^\//,"") + url.search + url.hash;
  } catch { return "home.html"; }
};
function say(message, error = false) {
  status.textContent = message;
  status.dataset.state = error ? "error" : "info";
}
function avatarNode(profile, large = false) {
  const avatarIndex = Math.max(0, PROFILE_AVATARS.findIndex(avatar => avatar.id === profile.avatarId));
  const avatarIdentity = PROFILE_AVATARS[avatarIndex];
  const wrapper = document.createElement("span");
  wrapper.dataset.avatarId = avatarIdentity?.id || "aurora";
  wrapper.title = avatarIdentity ? avatarIdentity.label + " — " + avatarIdentity.personality : "Vivid character";
  wrapper.className = "profile-avatar";
  wrapper.style.setProperty("--avatar-x", ((avatarIndex % 4) * 100 / 3) + "%");
  wrapper.style.setProperty("--avatar-y", (Math.floor(avatarIndex / 4) * 100 / 3) + "%");
  const image = document.createElement("img");
  image.src = profile.avatarData || profile.avatarUrl || avatarImageUrl(avatarIdentity || PROFILE_AVATARS[0]);
  image.alt = "";
  image.loading = "lazy";
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  image.addEventListener("error", () => {
    image.remove();
    wrapper.classList.add("profile-avatar-fallback");
    wrapper.textContent = (avatarIdentity?.label || "V").slice(0, 1);
    wrapper.setAttribute("aria-hidden", "true");
  }, { once:true });
  wrapper.append(image);
  return wrapper;
}
function renderProfiles() {
  grid.replaceChildren();
  grid.classList.toggle("is-managing", manageMode);
  // Existing Kids profiles stay stored and protected server-side, but are hidden while the feature is paused.
  const visibleProfiles = profiles.filter(profile => KIDS_MODE_ENABLED || !profile.isKids);
  for (const profile of visibleProfiles) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "profile-card";
    const avatarIdentity = PROFILE_AVATARS.find(item => item.id === profile.avatarId) || PROFILE_AVATARS[0];
    card.setAttribute("aria-label", (manageMode ? "Edit " : "Choose ") + profile.name + ". " + avatarIdentity.label + ". " + avatarIdentity.personality);
    const avatar = avatarNode(profile);
    if (manageMode) {
      const edit = document.createElement("span");
      edit.className = "profile-card-edit";
      edit.innerHTML = '<i class="bi bi-pencil" aria-hidden="true"></i>';
      avatar.append(edit);
    }
    const name = document.createElement("span");
    name.className = "profile-card-name";
    name.textContent = profile.name;
    if (profile.hasPin) {
      const lock = document.createElement("span");
      lock.className = "profile-card-lock";
      lock.innerHTML = '<i class="bi bi-lock-fill" aria-hidden="true"></i>';
      avatar.append(lock);
    }
    const meta = document.createElement("span");
    meta.className = "profile-card-meta";
    meta.textContent = profile.isOwner ? "Account owner" : profile.isKids ? "Kids · " + ({ little: "0–5", younger: "6–8", older: "9–12", teens: "13–17" }[profile.kidsAgeBand] || "9–12") : profile.hasPin ? "PIN protected" : "Vivid profile";
    const personality = document.createElement("span");
    personality.className = "profile-card-personality";
    personality.textContent = avatarIdentity.label + " · " + avatarIdentity.personality;
    card.append(avatar,name,meta,personality);
    card.addEventListener("click", () => manageMode ? openEditor(profile) : chooseProfile(profile));
    grid.append(card);
  }
  if (profiles.length < MAX_PROFILES && window.vividKidsMode !== true) {
    const add = document.createElement("button");
    add.type = "button";
    add.className = "profile-card profile-add";
    add.setAttribute("aria-label","Add profile");
    const avatar = document.createElement("span");
    avatar.className = "profile-avatar";
    const icon = document.createElement("i");
    icon.className = "bi bi-plus-lg";
    avatar.append(icon);
    const label = document.createElement("span");
    label.className = "profile-card-name";
    label.textContent = "Add profile";
    const meta = document.createElement("span");
    meta.className = "profile-card-meta";
    meta.textContent = "Create a new space";
    add.append(avatar,label,meta);
    add.addEventListener("click", () => openEditor());
    grid.append(add);
  }
  $("profile-count").textContent = visibleProfiles.length + " of " + MAX_PROFILES + " profiles";
}
function selectCollectionAvatar(avatarId, restoreFocus = false) {
  selectedAvatar = avatarId;
  selectedAvatarData = "";
  selectedAvatarUrl = "";
  selectedAvatarSource = "collection";
  photoPreview.hidden = true;
  renderGallery();
  if (restoreFocus) gallery.querySelector('[data-avatar-id="' + avatarId + '"]')?.focus();
}
function renderAvatarPreview() {
  const avatar = PROFILE_AVATARS.find(item => item.id === selectedAvatar) || PROFILE_AVATARS[0];
  const art = $("profile-avatar-preview-art");
  art.replaceChildren();
  art.className = "profile-avatar-preview-art";
  const image = document.createElement("img");
  image.src = selectedAvatarData || selectedAvatarUrl || avatarImageUrl(avatar);
  image.alt = "";
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  art.append(image);
  $("profile-avatar-preview-name").textContent = nameInput.value.trim() || "Your profile";
  $("profile-avatar-preview-personality").textContent = avatar.label + " · " + avatar.personality;
}

nameInput.addEventListener("input", renderAvatarPreview);

function renderGallery() {
  gallery.replaceChildren();
  const selectedIndex = PROFILE_AVATARS.findIndex(avatar =>
    selectedAvatarSource === "collection" && selectedAvatar === avatar.id
  );
  const tabStopIndex = selectedIndex >= 0 ? selectedIndex : 0;
  PROFILE_AVATARS.forEach((avatar, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "avatar-choice";
    button.dataset.avatarId = avatar.id;
    button.tabIndex = index === tabStopIndex ? 0 : -1;
    button.style.setProperty("--avatar-x", ((index % 4) * 100 / 3) + "%");
    button.style.setProperty("--avatar-y", (Math.floor(index / 4) * 100 / 3) + "%");
    button.setAttribute("role","radio");
    button.setAttribute("aria-checked",String(selectedAvatarSource === "collection" && selectedAvatar === avatar.id));
    button.setAttribute("aria-label", avatar.label + ". " + avatar.personality);
    const image = document.createElement("img");
    image.src = avatarImageUrl(avatar);
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => {
      image.remove();
      button.classList.add("avatar-choice-fallback");
      button.textContent = avatar.label.slice(0, 1);
    }, { once:true });
    button.append(image);
    const identity = document.createElement("span");
    identity.className = "avatar-choice-identity";
    const name = document.createElement("strong");
    name.textContent = avatar.label;
    const personality = document.createElement("small");
    personality.textContent = avatar.personality;
    identity.append(name, personality);
    button.append(identity);
    button.addEventListener("click",() => selectCollectionAvatar(avatar.id, true));
    button.addEventListener("keydown", event => {
      let nextIndex = index;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIndex = (index + 1) % PROFILE_AVATARS.length;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") nextIndex = (index - 1 + PROFILE_AVATARS.length) % PROFILE_AVATARS.length;
      else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = PROFILE_AVATARS.length - 1;
      else return;
      event.preventDefault();
      selectCollectionAvatar(PROFILE_AVATARS[nextIndex].id, true);
    });
    gallery.append(button);
  });
  renderAvatarPreview();
}
function openEditor(profile = null) {
  if (window.vividKidsMode === true || (!KIDS_MODE_ENABLED && profile?.isKids)) return;
  editingId = profile?.id || null;
  selectedAvatar = profile?.avatarId || "aurora";
  selectedAvatarData = profile?.avatarData || "";
  selectedAvatarUrl = profile?.avatarUrl || "";
  selectedAvatarSource = profile?.avatarSource || (selectedAvatarData ? "upload" : selectedAvatarUrl ? "google" : "collection");
  nameInput.value = profile?.name || "";
  $("profile-is-kids").checked = profile?.isKids === true;
  $("profile-kids-age-band").value = profile?.kidsAgeBand || "older";
  $("profile-kids-search").checked = profile?.kidsSearchEnabled ?? ($("profile-kids-age-band").value !== "little");
  $("profile-movie-rating").value = profile?.movieRatingLimit || (profile?.isKids ? "PG" : "NC-17");
  $("profile-tv-rating").value = profile?.tvRatingLimit || (profile?.isKids ? "TV-PG" : "TV-MA");
  const blockedGenres = new Set((profile?.blockedGenreIds || (profile?.isKids ? [27,53,80,10752] : [])).map(String));
  [...$("profile-blocked-genres").options].forEach(option => option.selected = blockedGenres.has(option.value));
  $("profile-blocked-titles").value = (profile?.blockedTitles || []).join(", ");
  $("profile-kids-settings").hidden = !$("profile-is-kids").checked;
  editorStatus.textContent = "";
  deleteButton.hidden = !profile || profile.isOwner;
  $("profile-pin-status").textContent = profile?.hasPin ? "PIN enabled" : "No profile PIN";
  $("profile-pin-manage").textContent = profile?.hasPin ? "Change PIN" : "Set PIN";
  $("profile-pin-manage").hidden = !profile;
  photoInput.value = "";
  photoPreview.hidden = !selectedAvatarData;
  if (selectedAvatarData || (selectedAvatarSource === "google" && selectedAvatarUrl)) {
    photoPreview.replaceChildren();
    const img = document.createElement("img"); img.src = selectedAvatarData || selectedAvatarUrl; img.alt = "";
    const label = document.createElement("span"); label.textContent = selectedAvatarData ? "Custom photo selected" : "Google photo selected";
    photoPreview.append(img,label);
    photoPreview.hidden = false;
  }
  const googlePhoto = normalizeAvatarUrl(user?.photoURL || user?.providerData?.find(item => item.providerId === "google.com")?.photoURL || "");
  $("profile-use-google").hidden = !googlePhoto;
  $("editor-title").textContent = profile ? "Edit profile" : "Create a profile";
  saveButton.textContent = profile ? "Save changes" : "Create profile";
  renderGallery();
  dialog.showModal();
  nameInput.focus();
}
async function signInWithVerifiedProfileSession(customToken, expectedProfileId, expectedAccountId) {
  if (typeof customToken !== "string" || !customToken) {
    throw new Error("The profile could not be securely selected. Please try again.");
  }
  const credential = await signInWithCustomToken(auth, customToken);
  const selectedUser = credential.user;
  if (!selectedUser?.uid || selectedUser.uid !== expectedAccountId) {
    throw new Error("The selected profile belongs to a different account. Please sign in again.");
  }
  // The custom token already contains the server-issued profile claims.
  // Forcing a refresh here discards custom-token-only claims before navigation.
  const tokenResult = await withProfileTimeout(
    selectedUser.getIdTokenResult(),
    8_000,
    "Vivid could not verify the selected profile. Please retry."
  );
  if (tokenResult.claims.profileId !== expectedProfileId ||
      typeof tokenResult.claims.profileSessionId !== "string" ||
      !tokenResult.claims.profileSessionId) {
    throw new Error("The secure profile session was not confirmed. Your profile was not opened; please try again.");
  }
  return selectedUser;
}

async function finishProfileOpen(profile, customToken) {
  const accountId = user.uid;
  switchingProfile = true;
  try {
    const selectedUser = await signInWithVerifiedProfileSession(customToken, profile.id, accountId);
    user = selectedUser;
    // Persist only after Firebase confirms the server-issued profile claim.
    setActiveProfileId(accountId, profile.id);
    const selectedClaims = await selectedUser.getIdTokenResult();
    const sessionId = String(selectedClaims.claims.profileSessionId || "");
    if (!sessionId) throw new Error("Vivid could not save the selected profile session. Please choose again.");
    sessionStorage.setItem("vivid:profile-session:v1:" + accountId, JSON.stringify({
      profileId: profile.id,
      sessionId
    }));
  } finally {
    switchingProfile = false;
  }
  try { sessionStorage.removeItem("vivid:profile-gate-redirected:v1:" + accountId); } catch {}
  location.replace(destination());
}
function startProfileMigration() {
  if (profileMigrationState === "pending" && profileMigrationPromise) return profileMigrationPromise;
  const migrationUser = user;
  profileMigrationState = "pending";
  profileMigrationPromise = (async () => {
    const migrationSession = await selectProfile(OWNER_PROFILE_ID);
    switchingProfile = true;
    try {
      user = await signInWithVerifiedProfileSession(migrationSession.customToken, OWNER_PROFILE_ID, migrationUser.uid);
    } finally {
      switchingProfile = false;
    }
    await initializeProfileFoundation(user);
  })().then(async () => {
    if (user?.uid !== migrationUser?.uid) return;
    const latest = await fetchProfiles();
    if (!latest.migrationComplete) throw new Error("Your profile library setup has not been confirmed yet. Please retry.");
    profiles = latest.profiles;
    renderProfiles();
    profileMigrationState = "ready";
    profileMigrationPromise = null;
    say("Choose a profile to continue.");
  }).catch(error => {
    profileMigrationState = "failed";
    profileMigrationPromise = null;
    say("Your profiles are loaded, but library setup needs another try. Tap a profile to retry. " + (error.message || ""), true);
    throw error;
  });
  profileMigrationPromise.catch(() => {});
  return profileMigrationPromise;
}
async function ensureProfileMigration() {
  if (profileMigrationState === "ready") return;
  if (profileMigrationState === "pending" && profileMigrationPromise) {
    try { await profileMigrationPromise; } catch {}
  }
  if (profileMigrationState === "failed") {
    say("Retrying your secure library setup…");
    await startProfileMigration();
  }
}
async function chooseProfile(profile) {
  // Profile access must not depend on the legacy library migration. That migration
  // is recoverable and can be retried independently; blocking selection here
  // strands users on the household screen when App Check or Firestore is slow.
  if (profile.hasPin) {
    pendingProfile = profile;
    $("profile-pin-input").value = "";
    $("profile-pin-status-message").textContent = "";
    $("profile-pin-description").textContent = "Enter the four-digit PIN to open " + profile.name + ".";
    $("profile-pin-dialog").showModal();
    $("profile-pin-input").focus();
    return;
  }
  try {
    say("Securing " + profile.name + "…");
    const result = await selectProfile(profile.id);
    await finishProfileOpen(profile, result.customToken);
  } catch (error) { say(error.message || "Could not open this profile.",true); }
}
async function refreshProfiles() {
  // The authenticated Cloudflare API can list existing profiles without
  // starting a browser App Check challenge. Do that first so a stalled
  // third-party verification script cannot hide the household UI.
  let result = await fetchProfiles();
  if (!result.profiles.some(profile => profile.isOwner)) {
    await ensureOwnerProfile(user);
    result = await fetchProfiles();
  }
  profiles = result.profiles;
  if (!profiles.length) throw new Error("No profiles are available for this Vivid account.");
  renderProfiles();
  if (result.migrationComplete) {
    profileMigrationState = "ready";
    profileMigrationPromise = null;
  } else {
    // Do not switch Firebase identity to the Main Profile in the background:
    // doing so races a user's tap on another profile. Legacy migration is
    // deferred until it can run without interrupting profile selection.
    profileMigrationState = "deferred";
    profileMigrationPromise = null;
  }
  say("Choose a profile to continue.");
}
$("profile-signout").addEventListener("click",async() => {
  const button = $("profile-signout");
  button.disabled = true;
  try { sessionStorage.removeItem("vivid:profile-return-to:v1"); sessionStorage.removeItem("vivid:profile-session:v1:" + user?.uid); await signOut(auth); location.replace("login.html"); }
  catch(error) { button.disabled = false; say(error.message || "Could not sign out. Please try again.",true); }
});
$("manage-toggle").addEventListener("click",() => {
  if (window.vividKidsMode === true) return;
  manageMode = !manageMode;
  $("manage-toggle").textContent = manageMode ? "Done" : "Manage profiles";
  $("profile-heading").textContent = manageMode ? "Manage profiles" : "Who's watching?";
  $("profile-subheading").textContent = manageMode ? "Edit names and avatars, or remove a profile." : "Choose your space. Your cinema journey stays yours.";
  renderProfiles();
});
$("profile-use-google").addEventListener("click",() => {
  const photo = normalizeAvatarUrl(user?.photoURL || user?.providerData?.find(item => item.providerId === "google.com")?.photoURL || "");
  if (!photo) return;
  selectedAvatarData = "";
  selectedAvatarUrl = photo;
  selectedAvatarSource = "google";
  photoPreview.replaceChildren();
  const img = document.createElement("img"); img.src = photo; img.alt = "";
  const label = document.createElement("span"); label.textContent = "Google account photo selected";
  photoPreview.append(img,label);
  photoPreview.hidden = false;
  renderGallery();
});

const pinDialog = $("profile-pin-dialog");
const pinForm = $("profile-pin-form");
const pinSettingsDialog = $("profile-pin-settings");
const pinSettingsForm = $("profile-pin-settings-form");

function bindProfileActivity(profile) {
  if (!user?.uid || !profile?.hasPin || (profileActivityBound && profileActivityProfileId === profile.id)) return;
  profileActivityBound = true;
  profileActivityProfileId = profile.id;
  profileActivityPingAt = Date.now();
  const ping = async () => {
    if (document.visibilityState === "hidden" || pinDialog.open) return;
    const now = Date.now();
    if (now - profileActivityPingAt < 5 * 60 * 1000) return;
    profileActivityPingAt = now;
    try {
      if (!await validateProfileSession(user, profile.id)) {
        profileActivityBound = false;
        chooseProfile(profile);
      }
    } catch (error) {
      console.warn("Could not refresh the profile unlock:", error);
    }
  };
  const handler = () => { void ping(); };
  ["pointerdown", "keydown", "touchstart", "scroll"].forEach(eventName => {
    document.addEventListener(eventName, handler, { passive: true });
  });
  document.addEventListener("timeupdate", handler, true);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") handler();
  });
}
pinDialog.addEventListener("close", () => {
  $("profile-pin-input").value = "";
  $("profile-pin-status-message").textContent = "";
  pendingProfile = null;
});
pinSettingsDialog.addEventListener("close", () => {
  $("profile-current-pin").value = "";
  $("profile-new-pin").value = "";
  $("profile-confirm-pin").value = "";
});
pinForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (pinSaving || !pendingProfile) return;
  const pin = $("profile-pin-input").value.trim();
  if (!/^\d{4}$/.test(pin)) {
    $("profile-pin-status-message").textContent = "Enter all four digits.";
    $("profile-pin-input").focus();
    return;
  }
  pinSaving = true;
  $("profile-pin-unlock").disabled = true;
  $("profile-pin-status-message").textContent = "Verifying PIN…";
  try {
    const result = await verifyProfilePin(pendingProfile.id, pin);
    const profile = pendingProfile;
    pinDialog.close();
    $("profile-pin-input").value = "";
    await finishProfileOpen(profile, result.customToken);
  } catch (error) {
    const wait = error.retryAfterMs > 0 ? " Try again in " + Math.ceil(error.retryAfterMs / 60000) + " minute(s)." : "";
    $("profile-pin-status-message").textContent = (error.message || "Could not verify this PIN.") + wait;
    $("profile-pin-input").value = "";
    $("profile-pin-input").focus();
  } finally {
    pinSaving = false;
    $("profile-pin-unlock").disabled = false;
  }
});
function closePinDialog() {
  pinDialog.close();
  pendingProfile = null;
  $("profile-pin-input").value = "";
  $("profile-pin-status-message").textContent = "";
}
$("profile-pin-close").addEventListener("click", closePinDialog);
$("profile-pin-cancel").addEventListener("click", closePinDialog);
$("profile-pin-forgot").addEventListener("click", async () => {
  if (!pendingProfile) return;
  try {
    sessionStorage.setItem("vivid:profile-pin-reset:v1", pendingProfile.id);
    sessionStorage.removeItem("vivid:profile-return-to:v1");
    await signOut(auth);
    location.replace("login.html");
  } catch (error) {
    $("profile-pin-status-message").textContent = error.message || "Could not start PIN recovery.";
  }
});
$("profile-pin-manage").addEventListener("click", () => {
  const profile = profiles.find(item => item.id === editingId);
  if (!profile) return;
  $("profile-pin-settings-title").textContent = profile.hasPin ? "Change profile PIN" : "Set a profile PIN";
  $("profile-current-pin-row").hidden = !profile.hasPin;
  $("profile-pin-remove").hidden = !profile.hasPin;
  $("profile-current-pin").value = "";
  $("profile-new-pin").value = "";
  $("profile-confirm-pin").value = "";
  $("profile-pin-settings-status").textContent = "";
  pinSettingsDialog.showModal();
  $("profile-new-pin").focus();
});
pinSettingsForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (pinSaving || !editingId) return;
  const profile = profiles.find(item => item.id === editingId);
  const pin = $("profile-new-pin").value.trim();
  const confirm = $("profile-confirm-pin").value.trim();
  const currentPin = $("profile-current-pin").value.trim();
  if (!/^\d{4}$/.test(pin) || pin !== confirm) {
    $("profile-pin-settings-status").textContent = pin !== confirm ? "The PIN entries do not match." : "Enter a four-digit PIN.";
    return;
  }
  if (profile?.hasPin && !/^\d{4}$/.test(currentPin)) {
    $("profile-pin-settings-status").textContent = "Enter the current four-digit PIN first.";
    return;
  }
  pinSaving = true;
  $("profile-pin-settings-save").disabled = true;
  $("profile-pin-settings-status").textContent = "Saving profile security…";
  try {
    const openSession = getActiveProfileId(user.uid) === editingId;
    const result = await setProfilePin(editingId, pin, currentPin, openSession);
    if (result.customToken) {
      switchingProfile = true;
      try {
        user = (await signInWithCustomToken(auth, result.customToken)).user;
        const claims = await user.getIdTokenResult();
        if (claims.claims.profileId === editingId && claims.claims.profileSessionId) {
          sessionStorage.setItem("vivid:profile-session:v1:" + user.uid, JSON.stringify({
            profileId: editingId,
            sessionId: claims.claims.profileSessionId
          }));
        }
      } finally { switchingProfile = false; }
    }
    await refreshProfiles();
    const updated = profiles.find(item => item.id === editingId);
    $("profile-pin-status").textContent = updated?.hasPin ? "PIN enabled" : "No profile PIN";
    $("profile-pin-manage").textContent = updated?.hasPin ? "Change PIN" : "Set PIN";
    pinSettingsDialog.close();
    $("profile-current-pin").value = "";
    $("profile-new-pin").value = "";
    $("profile-confirm-pin").value = "";
    $("profile-pin-settings-status").textContent = "";
  } catch (error) {
    $("profile-pin-settings-status").textContent = error.message || "Could not save this PIN.";
  } finally {
    pinSaving = false;
    $("profile-pin-settings-save").disabled = false;
  }
});
$("profile-pin-remove").addEventListener("click", async () => {
  if (pinSaving || !editingId) return;
  const currentPin = $("profile-current-pin").value.trim();
  if (!/^\d{4}$/.test(currentPin)) {
    $("profile-pin-settings-status").textContent = "Enter the current four-digit PIN to remove it.";
    return;
  }
  pinSaving = true;
  $("profile-pin-remove").disabled = true;
  $("profile-pin-settings-status").textContent = "Removing profile PIN…";
  try {
    await removeProfilePin(editingId, currentPin);
    await refreshProfiles();
    $("profile-pin-status").textContent = "No profile PIN";
    $("profile-pin-manage").textContent = "Set PIN";
    pinSettingsDialog.close();
    $("profile-current-pin").value = "";
    $("profile-new-pin").value = "";
    $("profile-confirm-pin").value = "";
  } catch (error) {
    $("profile-pin-settings-status").textContent = error.message || "Could not remove this PIN.";
  } finally {
    pinSaving = false;
    $("profile-pin-remove").disabled = false;
  }
});
function closePinSettingsDialog() {
  pinSettingsDialog.close();
  $("profile-current-pin").value = "";
  $("profile-new-pin").value = "";
  $("profile-confirm-pin").value = "";
  $("profile-pin-settings-status").textContent = "";
}
$("profile-pin-settings-close").addEventListener("click", closePinSettingsDialog);
$("profile-pin-settings-cancel").addEventListener("click", closePinSettingsDialog);
$("editor-close").addEventListener("click",() => dialog.close());
$("profile-cancel").addEventListener("click",() => dialog.close());
dialog.addEventListener("click",event => { if(event.target === dialog) dialog.close(); });
photoInput.addEventListener("change",async() => {
  const file = photoInput.files?.[0];
  if (!file) return;
  try {
    selectedAvatarData = await compressProfileImage(file);
    selectedAvatarUrl = "";
    selectedAvatarSource = "upload";
    photoPreview.replaceChildren();
    const img = document.createElement("img"); img.src = selectedAvatarData; img.alt = "";
    const label = document.createElement("span"); label.textContent = "Custom photo ready";
    photoPreview.append(img,label);
    photoPreview.hidden = false;
    renderAvatarPreview();
    editorStatus.textContent = "";
  } catch(error) { editorStatus.textContent = error.message; photoInput.value = ""; }
});
form.addEventListener("submit",async event => {
  event.preventDefault();
  if (saving) return;
  const name = nameInput.value.trim();
  if (!name || name.length > 48) { editorStatus.textContent = "Enter a profile name between 1 and 48 characters."; nameInput.focus(); return; }
  saving = true; saveButton.disabled = true; editorStatus.textContent = "Saving profile…";
  try {
    const isKids = KIDS_MODE_ENABLED && $("profile-is-kids").checked;
    if (isKids && !profiles.find(item => item.isOwner)?.hasPin) throw new Error("Set a PIN on the Main Profile before enabling Kids Mode.");
    const blockedTitles = $("profile-blocked-titles").value.split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
    if (blockedTitles.some(value => !/^(movie|tv):[1-9][0-9]{0,11}$/.test(value))) throw new Error("Use movie:ID or tv:ID for blocked titles.");
    const payload = { name, avatarId: selectedAvatar, avatarData: selectedAvatarData, avatarUrl: selectedAvatarUrl, avatarSource: selectedAvatarSource };
    const editingProfile = profiles.find(item => item.id === editingId);
    if (isKids || editingProfile?.isKids) Object.assign(payload, {
      isKids,
      kidsAgeBand: $("profile-kids-age-band").value,
      kidsSearchEnabled: $("profile-kids-search").checked,
      movieRatingLimit: $("profile-movie-rating").value,
      tvRatingLimit: $("profile-tv-rating").value,
      blockedGenreIds: [...$("profile-blocked-genres").selectedOptions].map(option => Number(option.value)),
      blockedTitles
    });
    if (editingId) await updateProfile(editingId,payload);
    else await createProfile(payload);
    await refreshProfiles();
    dialog.close();
  } catch(error) { editorStatus.textContent = error.message || "Could not save this profile."; }
  finally { saving = false; saveButton.disabled = false; }
});
deleteButton.addEventListener("click",async() => {
  if (!editingId || saving) return;
  const profile = profiles.find(item => item.id === editingId);
  if (!profile || profile.isOwner) return;
  if (!window.confirm("Delete " + profile.name + "? Its profile library and history will also be permanently deleted.")) return;
  saving = true; deleteButton.disabled = true; editorStatus.textContent = "Deleting profile…";
  try {
    await deleteProfile(editingId);
    if (getActiveProfileId(user.uid) === editingId) clearActiveProfileId(user.uid);
    await refreshProfiles();
    dialog.close();
  } catch(error) { editorStatus.textContent = error.message || "Could not delete this profile."; }
  finally { saving = false; deleteButton.disabled = false; }
});
function applyKidsAgeBandPreset() {
  const preset = {
    little: { movie: "G", tv: "TV-Y", search: false },
    younger: { movie: "PG", tv: "TV-Y7", search: true },
    older: { movie: "PG", tv: "TV-PG", search: true },
    teens: { movie: "PG-13", tv: "TV-14", search: true }
  }[$("profile-kids-age-band").value] || { movie: "PG", tv: "TV-PG", search: true };
  $("profile-movie-rating").value = preset.movie;
  $("profile-tv-rating").value = preset.tv;
  $("profile-kids-search").checked = preset.search;
}
$("profile-kids-age-band").addEventListener("change", applyKidsAgeBandPreset);
$("profile-is-kids").addEventListener("change", () => {
  const enabled = $("profile-is-kids").checked;
  $("profile-kids-settings").hidden = !enabled;
  if (enabled) {
    applyKidsAgeBandPreset();
    if (!$("profile-blocked-genres").selectedOptions.length) {
      [...$("profile-blocked-genres").options].forEach(option => option.selected = ["27","53","80","10752"].includes(option.value));
    }
  }
});
function showProfileLoadError(error) {
  grid.replaceChildren();
  const panel = document.createElement("div");
  panel.className = "profile-load-error";
  const message = document.createElement("p");
  message.textContent = error?.message || "Vivid couldn't load your profiles. Check your connection and try again.";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "profile-load-retry";
  retry.textContent = "Try again";
  retry.addEventListener("click", async () => {
    retry.disabled = true;
    retry.textContent = "Retrying…";
    try {
      await refreshProfiles();
    } catch (retryError) {
      showProfileLoadError(retryError);
    }
  });
  panel.append(message, retry);
  grid.append(panel);
  say("Your profiles couldn't be loaded. You can retry without signing out.", true);
}

$("manage-toggle").disabled = true;
// Firebase can still be restoring persisted browser auth when the profile page
// first executes (notably after an OAuth redirect in Safari). Never interpret
// that unresolved state as a signed-out user: doing so sends the viewer back to
// login, which then sends them straight back here and creates a redirect loop.
async function startProfileAuthObserver() {
  try {
    if (typeof auth.authStateReady === "function") {
      await withProfileTimeout(
        auth.authStateReady(),
        10_000,
        "Your Vivid sign-in is still being restored. Please retry profile loading."
      );
    }
  } catch (error) {
    console.error("Vivid profile auth restoration did not finish:", error);
    showProfileLoadError(error);
    return;
  }

  onAuthStateChanged(auth, async currentUser => {
    if (!currentUser || currentUser.isAnonymous) {
      location.replace("login.html?returnTo=" + encodeURIComponent("profiles.html" + location.search));
      return;
    }
    if (user?.uid === currentUser.uid && profiles.length) { user = currentUser; return; }
    user = currentUser;
    if (switchingProfile) return;
    $("manage-toggle").disabled = false;
    try {
      let resetProfileId = "";
      try {
        resetProfileId = sessionStorage.getItem("vivid:profile-pin-reset:v1") || "";
        sessionStorage.removeItem("vivid:profile-pin-reset:v1");
      } catch {}
      if (resetProfileId) {
        await resetProfilePin(resetProfileId);
        say("The profile PIN was reset. You can choose the profile and set a new PIN.");
      }
      await refreshProfiles();
      const tokenResult = await withProfileTimeout(
        user.getIdTokenResult(),
        8_000,
        "Your Vivid sign-in is taking too long to verify. Check your connection and retry."
      );
      const active = profiles.find(item => item.id === String(tokenResult.claims.profileId || ""));
      window.vividKidsMode = tokenResult.claims.isKids === true || active?.isKids === true;
      if (window.vividKidsMode) {
        document.documentElement.dataset.vividKids = "true";
        document.body.dataset.vividKids = "true";
        $("manage-toggle").hidden = true;
        $("profile-signout").hidden = true;
        $("profile-heading").textContent = "A parent is needed";
        $("profile-subheading").textContent = "Ask a parent to enter the Main Profile PIN to switch profiles.";
        renderProfiles();
      }
      if (active?.hasPin) {
        if (!await validateProfileSession(user, active.id)) {
          await chooseProfile(active);
          return;
        }
        bindProfileActivity(active);
      }
      if (tokenResult.claims.isKids === true || active?.isKids) {
        const owner = profiles.find(item => item.isOwner);
        if (!owner?.hasPin) {
          say("Kids Mode exit is locked. Sign out, sign back in as the account owner, then open the Main Profile and set its PIN.", true);
          return;
        }
        say("Parent verification is required to leave Kids Mode.");
        await chooseProfile(owner);
      }
    } catch(error) {
      console.error("Vivid profile selector initialization failed:", error);
      showProfileLoadError(error);
    }
  });
}

void startProfileAuthObserver();