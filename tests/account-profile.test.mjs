import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const script = readFileSync(new URL("../scripts/account.js", import.meta.url), "utf8");
const page = readFileSync(new URL("../account.html", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles/vivid-account.css", import.meta.url), "utf8");

test("profile avatar safely uses provider photo URLs with an initials fallback", () => {
  assert.match(script, /user\.photoURL\s*\|\|\s*user\.providerData/);
  assert.match(script, /url\.protocol\s*===\s*"https:"/);
  assert.match(script, /avatarEl\.textContent\s*=.*toUpperCase\(\)/);
  assert.match(script, /image\.alt\s*=\s*""/);
});

test("profile form tracks unsaved edits and supports discarding them", () => {
  assert.match(script, /function valuesChanged\(\)/);
  assert.match(script, /function cancelEdits\(\)/);
  assert.match(page, /id="cancel-btn"/);
  assert.match(script, /control\?\.addEventListener\("input", refreshSaveState\)/);
});

test("local preference reads and writes are resilient to unavailable browser storage", () => {
  assert.match(script, /function loadLocalPreferences\(\)[\s\S]*?const read = \(key\) => \{\s*try\s*\{ return localStorage\.getItem/);
  assert.match(script, /function saveLocalPreferences\(preferences\)[\s\S]*?try \{ localStorage\.setItem/);
});

test("account sync does not claim cloud sync succeeded until manual sync resolves", () => {
  assert.match(script, /Library on this device/);
  assert.match(script, /const library = await syncLibraryForUser\(user\)/);
  assert.match(script, /Synced just now/);
});

test("Google-only accounts are not offered a misleading email password reset", () => {
  assert.match(script, /some\(\(item\) => item\.providerId === "password"\)/);
  assert.match(script, /Managed by Google/);
});

test("profile controls retain visible keyboard focus and reduced-motion support", () => {
  assert.match(styles, /:focus-visible/);
  assert.match(styles, /prefers-reduced-motion:reduce/);
  assert.match(page, /aria-live="polite"/);
});

test("cloud library sync reads profile-scoped authoritative server data", () => {
  const library = readFileSync(new URL("../scripts/library.js", import.meta.url), "utf8");
  assert.ok(library.includes('getDocsFromServer(firestoreCollection(db,"users",uid,"profiles",profileId,collection))'));
  assert.ok(library.includes('getDocsFromServer(firestoreCollection(db,"users",uid,"profiles",profileId,"libraryTombstones"))'));
});

test("library sync propagates Firestore failures so the account UI cannot report false success", () => {
  const library = readFileSync(new URL("../scripts/library.js", import.meta.url), "utf8");
  const syncBody = library.slice(
    library.indexOf("async function performLibrarySyncForUser"),
    library.indexOf("export async function syncLocalItem")
  );
  assert.doesNotMatch(syncBody, /catch\s*\([^)]*\)\s*\{[\s\S]*?return local;/);
  assert.match(syncBody, /await Promise\.all\(\[/);
  assert.match(syncBody, /Do not replace local data until all required cloud operations have been[\s\S]*?acknowledged/);
});

test("library sync reconciles profile-scoped deletions and avoids rewriting unchanged items", () => {
  const library = readFileSync(new URL("../scripts/library.js", import.meta.url), "utf8");
  assert.ok(library.includes('deleteDoc(doc(db,"users",user.uid,"profiles",profileId,tombstone.collection,contentId))'));
  assert.match(library, /if\(!remote \|\| Number\(item\.updatedAt\|\|0\)>Number\(remote\.updatedAt\|\|0\)\)/);
  assert.match(library, /await mapLimit\(writes,8/);
});

test("library mutations retry through one deduplicated sync path and preserve per-account local snapshots", () => {
  const library = readFileSync(new URL("../scripts/library.js", import.meta.url), "utf8");
  assert.match(library, /const syncInFlight = new Map\(\)|const syncInFlight=new Map\(\)/);
  assert.match(library, /await syncLibraryForUser\(auth\.currentUser\)/);
  assert.match(library, /window\.addEventListener\("online"/);
  assert.match(library, /switchLocalOwner\(/);
  assert.match(library, /ownerKey:LOCAL_OWNER_KEY/);
  assert.match(library, /activeKeys:\[STORAGE_KEY,TOMBSTONE_STORAGE_KEY\]/);
  assert.match(library, /void startLibrarySync\(\)/);
});

test("library sync repeats after mutations and aborts on profile changes", () => {
  const library = readFileSync(new URL("../scripts/library.js", import.meta.url), "utf8");
  assert.ok(library.includes("result=await performLibrarySyncForUser(user,profileId);"));
  assert.ok(library.includes("The active account or profile changed during library sync"));
  assert.match(library, /const activeAuth=await getFirebaseAuth\(\)/);
});

test("shared navigation resolves the account destination from Firebase auth state", async () => {
  const shell = readFileSync(new URL("../scripts/app-shell.js", import.meta.url), "utf8");
  assert.match(shell, /const destination = user/);
  assert.match(shell, /function syncAccountNavigation\(\)/);
  assert.match(shell, /onAuthStateChanged\(auth, \(user\) => \{/);
  assert.match(shell, /const destination = user \? "account\.html" : "auth\.html"/);
  assert.match(shell, /syncAccountNavigation\(\)/);
});

test("Google profile sync preserves the original membership date", () => {
  const auth = readFileSync(new URL("../scripts/auth.js", import.meta.url), "utf8");
  assert.match(auth, /import \{ doc, getDoc, serverTimestamp, setDoc \}/);
  assert.match(auth, /if\(!snapshot\.exists\(\)\|\|!snapshot\.data\(\)\?\.createdAt\)profile\.createdAt=serverTimestamp\(\)/);
  assert.match(auth, /provider:\(user\.providerData\|\|\[\]\)\.some\(item=>item\.providerId==="google\.com"\)\?"google\.com":"password"/);
});

test("account renders signed-in identity before cloud profile fetch completes", () => {
  assert.match(script, /function renderSignedInIdentity\(user\)/);
  assert.match(script, /renderSignedInIdentity\(user\);\s*setStatus\("Loading your account details/);
  assert.match(script, /6500/);
  assert.match(script, /Your cloud profile took too long to respond/);
});

test("account logout gives immediate feedback and handles a stalled sign-out", () => {
  assert.match(script, /logoutButton\.textContent = "Signing out…"/);
  assert.match(script, /withTimeout\(signOut\(auth\), 10000/);
  assert.match(script, /Could not log out\. Check your connection and try again\./);
});

test("account waits for Firebase auth restoration before redirecting signed-out users", () => {
  const startup = script.slice(script.indexOf("async function startAccountAuthObserver"), script.indexOf("void startAccountAuthObserver();"));
  assert.match(startup, /auth\.authStateReady\(\)/);
  assert.match(startup, /withTimeout/);
  assert.match(startup, /redirectingToLogin/);
  assert.ok(startup.indexOf("auth.authStateReady()") < startup.indexOf("onAuthStateChanged(auth"),
    "account must not redirect while persisted Firebase auth is still restoring");
});

test("account page and account runtime are network-first for installed PWA freshness", () => {
  const worker = readFileSync(new URL("../service-worker.js", import.meta.url), "utf8");
  assert.match(page, /scripts\/account\.js\?v=phase4-household-2/);
  assert.match(page, /scripts\/app-shell\.js\?v=durable-profile-session-1/);
  assert.match(worker, /vivid-cinema-shell-v\d+/);
  assert.match(worker, /auth-diagnostics\|account\|profiles\)\\\.html/);
  assert.match(worker, /isAuthRuntime=.*profile-selector.*profiles.*cloudflare-ai/);
});


test("library server reads have a finite timeout so sync cannot spin forever", () => {
  const library = readFileSync(new URL("../scripts/library.js", import.meta.url), "utf8");
  assert.match(library, /async function withLibraryTimeout/);
  assert.match(library, /Cloud library read timed out for/);
  assert.match(library, /Cloud library deletion sync timed out/);
});

test("account page includes a visible bootstrap diagnostic and account deletion action", () => {
  assert.match(page, /account-bootstrap\.js\?v=20261016-account-bootstrap-1/);
  assert.match(page, /id="delete-account-btn"/);
  assert.match(script, /async function permanentlyDeleteAccount\(\)/);
  assert.match(script, /reauthenticateWithCredential/);
  assert.match(script, /reauthenticateWithPopup/);
  assert.match(script, /reauthenticateForDeletion\(user\)/);
  assert.match(script, /https:\/\/vivid-cinema-api\.vercel\.app\/api\/delete-account/);
  assert.match(script, /deletionResult\.ok !== true/);
  assert.match(script, /method: "POST"/);
  assert.match(script, /body: JSON\.stringify\(\{ confirm: true \}\)/);
  assert.match(script, /for \(const storage of \[window\.localStorage, window\.sessionStorage\]\)/);
});

test("release-state records can be deleted by their owner but not created or updated by clients", () => {
  const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  assert.match(rules, /match \/releaseStates\/{stateId} \{[\s\S]*?allow get, list: if isOwner\(userId\);[\s\S]*?allow delete: if isOwner\(userId\);[\s\S]*?allow create, update: if false;/);
});


test("first account visit creates a missing Firestore profile instead of silently treating it as synced", () => {
  assert.match(script, /if \(!snapshot\.exists\(\)\)/);
  assert.match(script, /setDoc\(doc\(db, "users", user\.uid\), profile, \{ merge: true \}\)/);
  assert.match(script, /Your cloud profile could not be created/);
});


test("secondary profile library sync never initializes or migrates the owner profile", () => {
  const library = readFileSync(new URL("../scripts/library.js", import.meta.url), "utf8");
  const syncBody = library.slice(
    library.indexOf("async function performLibrarySyncForUser"),
    library.indexOf("const syncInFlight")
  );
  assert.match(library, /import \{ getActiveProfileId, initializeProfileFoundation, OWNER_PROFILE_ID \} from "\.\/profiles\.js"/);
  assert.match(syncBody, /profileId=profileId\|\|getActiveProfileId\(user\.uid\)/);
  assert.match(syncBody, /if\(profileId===OWNER_PROFILE_ID\)\{\s*await initializeProfileFoundation\(user\);\s*\}/);
  assert.ok(
    syncBody.indexOf("profileId=profileId||getActiveProfileId(user.uid)") <
    syncBody.indexOf("if(profileId===OWNER_PROFILE_ID)"),
    "the active profile must be resolved before deciding whether owner-only migration is allowed"
  );
  assert.match(syncBody, /if\(getActiveProfileId\(user\.uid\)!==profileId\)/);
});


test("Library startup waits for the first real cloud reconciliation and exposes retryable sync status", () => {
  const library = readFileSync(new URL("../scripts/library.js", import.meta.url), "utf8");
  const page = readFileSync(new URL("../scripts/library-page.js", import.meta.url), "utf8");
  assert.match(library, /let authSyncReady=null/);
  assert.match(library, /sync\.then\(resolve,reject\)/);
  assert.match(library, /publishLibrarySyncStatus\("synced",user\)/);
  assert.match(library, /publishLibrarySyncStatus\("error",user,error\)/);
  assert.match(page, /await syncLibraryForUser\(auth\.currentUser\)/);
  assert.match(page, /Your library is synced across profiles and devices/);
  assert.match(page, /Cloud sync needs attention/);
  assert.match(page, /library-sync-retry/);
});
