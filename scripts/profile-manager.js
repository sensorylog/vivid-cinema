import { auth } from "./firebase.js";
import { getCloudflareApiUrl } from "./cloudflare-api.js";
import { MAX_PROFILES, PROFILE_AVATARS, normalizeProfile } from "./profile-schema.js";

async function profileRequest(path, method = "GET", payload = null) {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) throw new Error("Sign in with your Vivid account to manage profiles.");

  const controller = new AbortController();
  let timeoutId;
  const timeoutError = new Error("Vivid's profile service took too long to respond. Check your connection and retry.");
  const timeout = new Promise((_, reject) => {
    timeoutId = window.setTimeout(() => {
      controller.abort();
      reject(timeoutError);
    }, 15_000);
  });

  const request = (async () => {
    // Start the deadline before requesting the ID token. Firebase token refresh
    // can stall independently of fetch and was leaving Who's Watching spinning.
    const token = await user.getIdToken();
    const response = await fetch(getCloudflareApiUrl(path), {
      method,
      headers: {
        Authorization: "Bearer " + token,
        ...(payload ? { "Content-Type": "application/json" } : {})
      },
      body: payload ? JSON.stringify(payload) : undefined,
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal
    });
    let result = {};
    try { result = await response.json(); } catch {}
    if (!response.ok || result.ok === false) {
      const fallbackMessage = response.ok
        ? "Vivid couldn't update profiles right now."
        : "Vivid's profile service returned HTTP " + response.status + ". Retry, and share this code with support if it continues.";
      const error = new Error(result.message || fallbackMessage);
      error.code = result.code || ("profile-http-" + response.status);
      error.status = response.status;
      console.error("Vivid profile request failed:", {
        path,
        status: response.status,
        code: error.code,
        message: error.message
      });
      throw error;
    }
    return result;
  })();

  try {
    return await Promise.race([request, timeout]);
  } catch (error) {
    if (error === timeoutError || error?.name === "AbortError") throw timeoutError;
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function fetchProfiles() {
  const result = await profileRequest("/api/profiles?includeAvatars=1");
  return {
    profiles: Array.isArray(result.profiles)
      ? result.profiles.map(profile => ({ ...normalizeProfile(profile.id, profile), hasPin: profile.hasPin === true }))
      : [],
    migrationComplete: result.migrationComplete === true
  };
}

export async function requestProfilePin(action, profileId, details = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in to manage profile security.");

  const controller = new AbortController();
  let timeoutId;
  const timeoutError = new Error("Vivid profile security took too long to respond. Check your connection and retry.");
  const timeout = new Promise((_, reject) => {
    timeoutId = window.setTimeout(() => {
      controller.abort();
      reject(timeoutError);
    }, 15_000);
  });
  const request = (async () => {
    const token = await user.getIdToken();
    const response = await fetch(getCloudflareApiUrl("/api/profile-pin"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ action, profileId, ...details }),
      cache: "no-store",
      signal: controller.signal
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ok !== true) {
      const error = new Error(result.message || "Profile security is temporarily unavailable.");
      error.code = result.code || "profile-security-unavailable";
      error.retryAfterMs = Number(result.retryAfterMs || 0);
      throw error;
    }
    return result;
  })();

  try {
    return await Promise.race([request, timeout]);
  } catch (error) {
    if (error === timeoutError || error?.name === "AbortError") throw timeoutError;
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

const PROFILE_PIN_ITERATIONS = 600000;
const PROFILE_PIN_BYTES = 32;
const PROFILE_PIN_SALT_BYTES = 16;

function encodePinBytes(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
}

async function deriveProfilePinHash(pin, salt, iterations = PROFILE_PIN_ITERATIONS) {
  if (typeof pin !== "string" || !/^\d{4}$/.test(pin)) throw new Error("Enter a four-digit profile PIN.");
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2",
    salt,
    iterations,
    hash: "SHA-256"
  }, material, PROFILE_PIN_BYTES * 8);
  return encodePinBytes(new Uint8Array(bits));
}

async function profilePinChallenge(profileId) {
  return requestProfilePin("challenge", profileId);
}

export const selectProfile = profileId => requestProfilePin("select", profileId);

export async function verifyProfilePin(profileId, pin) {
  const challenge = await profilePinChallenge(profileId);
  const pinHash = await deriveProfilePinHash(pin, decodePinSalt(challenge.pinSalt), Number(challenge.iterations));
  return requestProfilePin("verify", profileId, { pinHash });
}

function decodePinSalt(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (bytes.length !== PROFILE_PIN_SALT_BYTES) throw new Error("Profile PIN security data is invalid. Please retry.");
  return bytes;
}

export async function setProfilePin(profileId, pin, currentPin = "", openSession = false) {
  const salt = crypto.getRandomValues(new Uint8Array(PROFILE_PIN_SALT_BYTES));
  const pinSalt = encodePinBytes(salt);
  const pinHash = await deriveProfilePinHash(pin, salt);
  let currentPinHash;
  if (currentPin) {
    const challenge = await profilePinChallenge(profileId);
    currentPinHash = await deriveProfilePinHash(currentPin, decodePinSalt(challenge.pinSalt), Number(challenge.iterations));
  }
  return requestProfilePin("set", profileId, {
    pinSalt, pinHash, iterations: PROFILE_PIN_ITERATIONS, currentPinHash, openSession
  });
}

export async function removeProfilePin(profileId, currentPin = "") {
  let currentPinHash;
  if (currentPin) {
    const challenge = await profilePinChallenge(profileId);
    currentPinHash = await deriveProfilePinHash(currentPin, decodePinSalt(challenge.pinSalt), Number(challenge.iterations));
  }
  return requestProfilePin("remove", profileId, { currentPinHash });
}

export const resetProfilePin = profileId => requestProfilePin("reset", profileId);

export async function createProfile(details) {
  const result = await profileRequest("/api/profiles", "POST", details);
  return normalizeProfile(result.profile.id, result.profile);
}

export async function updateProfile(profileId, details) {
  const result = await profileRequest("/api/profiles/update", "PATCH", { profileId, ...details });
  return normalizeProfile(result.profile.id, result.profile);
}

export async function deleteProfile(profileId) {
  return profileRequest("/api/profiles/delete", "DELETE", { profileId });
}

export async function compressProfileImage(file) {
  if (!(file instanceof Blob) || !["image/jpeg", "image/png", "image/webp", "image/avif"].includes(String(file.type || "").toLowerCase())) {
    throw new Error("Choose a JPEG, PNG, WebP or AVIF image.");
  }
  if (file.size > 12 * 1024 * 1024) throw new Error("Choose an image smaller than 12 MB.");
  const image = await createImageBitmap(file);
  try {
    if (!image.width || !image.height || image.width * image.height > 40000000) {
      throw new Error("Choose a photo with dimensions under 40 megapixels.");
    }
    const scale = Math.min(1, 512 / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("This browser cannot prepare the profile photo.");
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.82));
    if (!blob || blob.type !== "image/webp") throw new Error("This browser cannot create a WebP profile photo.");
    if (blob.size > 130 * 1024) throw new Error("That image is still too large. Choose a smaller photo.");
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("The selected photo could not be read."));
      reader.readAsDataURL(blob);
    });
    return data;
  } finally {
    image.close?.();
  }
}

export { MAX_PROFILES, PROFILE_AVATARS };
