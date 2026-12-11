const accountLink = document.querySelector("[data-vap-account]");
const accountStatus = document.getElementById("vap-account-status");

function updateAccount(user) {
  if (accountLink) {
    accountLink.href = user ? "account.html" : "auth.html?returnTo=anime.html";
    accountLink.textContent = user ? "My account" : "Sign in";
    accountLink.removeAttribute("aria-disabled");
  }
  if (accountStatus) {
    accountStatus.textContent = user
      ? "Your Vivid account keeps your anime watchlist and viewing progress in sync."
      : "Explore the full Anime catalogue for free. Sign in to sync your personal anime library.";
  }
}
if (accountLink) accountLink.setAttribute("aria-disabled", "true");
import("./firebase.js").then(async ({auth}) => {
  const {onAuthStateChanged} = await import("https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js");
  if (typeof auth.authStateReady === "function") await auth.authStateReady();
  onAuthStateChanged(auth, user => updateAccount(user && !user.isAnonymous ? user : null), () => updateAccount(null));
}).catch(error => {
  console.warn("Vivid account status is temporarily unavailable:", error);
  updateAccount(null);
});
