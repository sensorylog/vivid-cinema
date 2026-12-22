const PAYSTACK_PUBLIC_KEY = "pk_live_d43279760e5f3ea84aed449e8026da10fab2f1ad";

const CURRENCIES = {
  GHS: { symbol: "₵", presets: [5, 10, 20, 50], min: 0.10 }
};

const form = document.getElementById("donation-form");
const email = document.getElementById("donation-email");
const amount = document.getElementById("donation-amount");
const currency = document.getElementById("donation-currency");
const symbol = document.getElementById("currency-symbol");
const presets = document.getElementById("donation-presets");
const status = document.getElementById("donate-status");
const submit = document.getElementById("donate-submit");
const submitText = document.getElementById("donate-submit-text");
const defaultSubmitText = submitText.textContent;

function trackSupportEvent(name, params = {}) {
  try { window.vividAnalytics?.track(name, params); } catch {}
}

trackSupportEvent("support_page_view");

function config() {
  return CURRENCIES[currency.value] || CURRENCIES.GHS;
}

function syncPresetSelection(selectedValue = "") {
  presets.querySelectorAll(".donate-preset").forEach(button => {
    const selected = button.dataset.amount === String(selectedValue);
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

function renderCurrency() {
  const c = config();
  symbol.textContent = c.symbol;
  amount.min = String(c.min);
  amount.placeholder = Number(c.presets[1]).toFixed(2);
  presets.innerHTML = c.presets.map(value =>
    '<button type="button" class="donate-preset" data-amount="' + value + '" aria-pressed="false">' +
    c.symbol + Number(value).toLocaleString() + '</button>'
  ).join("");
  presets.querySelectorAll(".donate-preset").forEach(button => {
    button.addEventListener("click", () => {
      amount.value = button.dataset.amount;
      syncPresetSelection(button.dataset.amount);
      trackSupportEvent("support_amount_selected", { currency: currency.value, amount_band: Number(button.dataset.amount) <= 10 ? "small" : Number(button.dataset.amount) <= 20 ? "medium" : "large" });
      amount.setCustomValidity("");
    });
  });
}

function setStatus(message, kind = "") {
  status.textContent = message;
  status.className = "donate-status" + (kind ? " is-" + kind : "");
}

function setBusy(busy) {
  submit.disabled = busy;
  submit.setAttribute("aria-busy", busy ? "true" : "false");
  submitText.textContent = busy ? "Opening Paystack…" : defaultSubmitText;
}

currency.addEventListener("change", renderCurrency);

amount.addEventListener("input", () => {
  syncPresetSelection(amount.value);
});

amount.addEventListener("change", () => {
  const value = Number(amount.value);
  if (Number.isFinite(value) && value > 0) {
    trackSupportEvent("support_amount_entered", { currency: currency.value, amount_band: value <= 10 ? "small" : value <= 20 ? "medium" : "large" });
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setStatus("");

  const emailValue = email.value.trim();
  const value = Number(amount.value);
  const c = config();

  if (!emailValue || !email.checkValidity()) {
    email.focus();
    setStatus("Please enter a valid email address.", "error");
    return;
  }

  if (!Number.isFinite(value) || value < c.min) {
    amount.focus();
    setStatus("Please enter at least " + c.symbol + Number(c.min).toLocaleString() + ".", "error");
    return;
  }

  if (!window.PaystackPop) {
    trackSupportEvent("support_checkout_failed", { provider: "paystack", reason: "unavailable" });
    setStatus("Paystack could not load. Check your connection and try again.", "error");
    return;
  }

  trackSupportEvent("support_checkout_started", { provider: "paystack", currency: currency.value, amount_band: value <= 10 ? "small" : value <= 20 ? "medium" : "large" });
  setBusy(true);
  setStatus("Preparing secure checkout…");

  try {
    const popup = new PaystackPop();
    const transaction = popup.newTransaction({
      key: PAYSTACK_PUBLIC_KEY,
      email: emailValue,
      amount: Math.round(value * 100),
      currency: currency.value,
      channels: ["card", "bank_transfer", "mobile_money", "apple_pay", "google_pay"],
      metadata: {
        purpose: "Vivid Cinema voluntary donation"
      },
      onSuccess: (response) => {
        setBusy(false);
        const reference = response && response.reference ? response.reference : "";
        window.location.assign("donation-success.html" + (reference ? "?reference=" + encodeURIComponent(reference) : ""));
      },
      onCancel: () => {
        trackSupportEvent("support_checkout_cancelled", { provider: "paystack" });
        setBusy(false);
        setStatus("Checkout closed. No contribution was made.", "info");
      }
    });
    void transaction;
  } catch (error) {
    trackSupportEvent("support_checkout_failed", { provider: "paystack", reason: "initialization" });
    console.error("Paystack checkout error:", error);
    setBusy(false);
    setStatus("We couldn't open Paystack checkout. Please try again.", "error");
  }
});

document.querySelector(".donate-gumroad-link")?.addEventListener("click", () => {
  trackSupportEvent("support_checkout_started", { provider: "gumroad" });
});

document.querySelector(".donate-recognition-form")?.addEventListener("submit", () => {
  trackSupportEvent("supporter_recognition_requested");
});

renderCurrency();
