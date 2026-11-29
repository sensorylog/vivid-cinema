import { auth } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import { fetchProfiles, updateProfile } from "./profile-manager.js";
import { KIDS_AGE_BANDS } from "./profile-schema.js";

const $ = id => document.getElementById(id);
const profileSelect = $("parent-child-profile");
const form = $("parent-controls-form");
const status = $("parent-controls-status");
const saveButton = $("parent-controls-save");
const emptyState = $("parent-controls-empty");
let kidsProfiles = [];
let selectedProfile = null;
let initialSnapshot = "";

function setStatus(message, state = "info") {
  status.textContent = message;
  status.dataset.state = state;
}
function selectedGenres() {
  return [...$("parent-blocked-genres").selectedOptions].map(option => Number(option.value));
}
function readForm() {
  return {
    kidsAgeBand: $("parent-age-band").value,
    movieRatingLimit: $("parent-movie-rating").value,
    tvRatingLimit: $("parent-tv-rating").value,
    kidsSearchEnabled: $("parent-search-enabled").checked,
    kidsAutoplayEnabled: $("parent-autoplay-enabled").checked,
    blockedGenreIds: selectedGenres(),
    blockedTitles: $("parent-blocked-titles").value.split(",").map(value => value.trim().toLowerCase()).filter(Boolean)
  };
}
function snapshot() {
  initialSnapshot = JSON.stringify(readForm());
  refreshSaveState();
}
function refreshSaveState() {
  saveButton.disabled = !selectedProfile || JSON.stringify(readForm()) === initialSnapshot;
}
function applyAgePreset() {
  const preset = KIDS_AGE_BANDS[$("parent-age-band").value] || KIDS_AGE_BANDS.older;
  $("parent-movie-rating").value = preset.movieRatingLimit;
  $("parent-tv-rating").value = preset.tvRatingLimit;
  $("parent-search-enabled").checked = preset.searchEnabled;
  refreshSaveState();
}
function renderProfile(profile) {
  selectedProfile = profile;
  if (!profile) {
    form.hidden = true;
    emptyState.hidden = kidsProfiles.length > 0;
    $("parent-profile-meta").textContent = kidsProfiles.length ? "Choose a Kids profile to manage its restrictions." : "No child profiles are attached to this household.";
    return;
  }
  emptyState.hidden = true;
  form.hidden = false;
  $("parent-age-band").value = profile.kidsAgeBand || "older";
  $("parent-movie-rating").value = profile.movieRatingLimit || "PG";
  $("parent-tv-rating").value = profile.tvRatingLimit || "TV-PG";
  $("parent-search-enabled").checked = profile.kidsSearchEnabled === true;
  $("parent-autoplay-enabled").checked = profile.kidsAutoplayEnabled === true;
  const blocked = new Set((profile.blockedGenreIds || []).map(Number));
  [...$("parent-blocked-genres").options].forEach(option => { option.selected = blocked.has(Number(option.value)); });
  $("parent-blocked-titles").value = (profile.blockedTitles || []).join(", ");
  $("parent-profile-meta").textContent = profile.name + " · " + (KIDS_AGE_BANDS[profile.kidsAgeBand]?.label || "Kids profile") + " · Unrated titles blocked";
  snapshot();
}
function renderOptions() {
  profileSelect.replaceChildren();
  kidsProfiles.forEach(profile => {
    const option = document.createElement("option");
    option.value = profile.id;
    option.textContent = profile.name;
    profileSelect.append(option);
  });
  profileSelect.disabled = kidsProfiles.length === 0;
  if (!kidsProfiles.length) {
    renderProfile(null);
    return;
  }
  const requested = kidsProfiles.find(profile => profile.id === profileSelect.value) || kidsProfiles[0];
  profileSelect.value = requested.id;
  renderProfile(requested);
}
async function loadHousehold() {
  const user = auth.currentUser;
  if (!user) return;
  const token = await user.getIdTokenResult();
  if (token.claims.profileId !== "owner" || token.claims.isKids === true) {
    window.location.replace("profiles.html");
    return;
  }
  const result = await fetchProfiles();
  kidsProfiles = result.profiles.filter(profile => profile.isKids);
  renderOptions();
  setStatus(kidsProfiles.length ? "Choose a profile and save the limits you want." : "Your household is ready for its first Kids profile.");
}
async function start() {
  if (typeof auth.authStateReady === "function") await auth.authStateReady();
  onAuthStateChanged(auth, async user => {
    if (!user || user.isAnonymous) {
      window.location.replace("login.html?returnTo=parent-controls.html");
      return;
    }
    try { await loadHousehold(); }
    catch (error) {
      console.error("Parent Control Centre could not load:", error);
      setStatus(error.message || "Could not load household controls. Retry in a moment.", "error");
    }
  });
}
profileSelect.addEventListener("change", () => renderProfile(kidsProfiles.find(profile => profile.id === profileSelect.value) || null));
$("parent-age-band").addEventListener("change", applyAgePreset);
form.addEventListener("input", refreshSaveState);
form.addEventListener("change", refreshSaveState);
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!selectedProfile || saveButton.disabled) return;
  saveButton.disabled = true;
  saveButton.textContent = "Saving…";
  setStatus("Saving restrictions to your household…");
  try {
    const values = readForm();
    if (values.blockedTitles.length > 100 || values.blockedTitles.some(value => !/^(movie|tv):[1-9][0-9]{0,11}$/.test(value))) {
      throw new Error("Blocked titles must use movie:ID or tv:ID, with no more than 100 titles.");
    }
    values.blockedTitles = [...new Set(values.blockedTitles)];
    const updated = await updateProfile(selectedProfile.id, {
      isKids: true,
      ...values,
      allowUnrated: false
    });
    selectedProfile = { ...selectedProfile, ...updated };
    kidsProfiles = kidsProfiles.map(profile => profile.id === updated.id ? selectedProfile : profile);
    renderProfile(selectedProfile);
    setStatus("Parental controls saved for " + selectedProfile.name + ".", "success");
  } catch (error) {
    console.error("Parent Control Centre save failed:", error);
    setStatus(error.message || "Could not save these controls. Please retry.", "error");
  } finally {
    saveButton.textContent = "Save parental controls";
    refreshSaveState();
  }
});
void start();
