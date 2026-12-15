import { $, $$, api, money, esc, linesTotal, renderLines, encryptFor, luhn, cardBrand } from "/common.js";

const cartId = location.pathname.split("/").filter(Boolean).pop();
let cart, publicKey, lines = [];

const addrHTML = (p) => `
  <div class="field"><label for="${p}-name">Full name</label><input id="${p}-name" autocomplete="${p} name"></div>
  <div class="field"><label for="${p}-line1">Street address</label><input id="${p}-line1" autocomplete="${p} address-line1"></div>
  <div class="field"><label for="${p}-line2">Apt, suite (optional)</label><input id="${p}-line2" autocomplete="${p} address-line2"></div>
  <div class="row">
    <div class="field"><label for="${p}-city">City</label><input id="${p}-city" autocomplete="${p} address-level2"></div>
    <div class="field"><label for="${p}-state">State</label><input id="${p}-state" autocomplete="${p} address-level1" maxlength="20"></div>
    <div class="field"><label for="${p}-zip">ZIP</label><input id="${p}-zip" autocomplete="${p} postal-code" inputmode="numeric" maxlength="10"></div>
  </div>`;
$$("[data-addr]").forEach((el) => (el.innerHTML = addrHTML(el.dataset.addr)));
const readAddr = (p) => Object.fromEntries(["name", "line1", "line2", "city", "state", "zip"].map((k) => [k, $(`#${p}-${k}`).value.trim()]));
$("#shipping-zip").addEventListener("input", lookupTax);

$("#same").addEventListener("change", (e) => $("#billing-wrap").classList.toggle("hidden", e.target.checked));
$("#ccnum").addEventListener("input", (e) => {
  const d = e.target.value.replace(/\D/g, "").slice(0, 19);
  e.target.value = d.replace(/(.{4})/g, "$1 ").trim();
});
$("#ccexp").addEventListener("input", (e) => {
  let d = e.target.value.replace(/\D/g, "").slice(0, 4);
  if (d.length > 2) d = d.slice(0, 2) + "/" + d.slice(2);
  e.target.value = d;
});
$("#cccvc").addEventListener("input", (e) => (e.target.value = e.target.value.replace(/\D/g, "").slice(0, 4)));

let taxRate = 0;
function draw() {
  renderLines($("#lines"), lines, { editable: cart.editable !== false, onChange: draw });
  const sub = linesTotal(lines);
  $("#subtotal").textContent = money(sub);
  if (taxRate > 0) {
    const tax = Math.round(sub * taxRate * 100) / 100;
    $("#tax-label").textContent = `Estimated sales tax (${(taxRate * 100).toFixed(2)}%)`;
    $("#tax").textContent = money(tax);
    $("#grand").textContent = money(sub + tax);
    $(".taxrow").classList.remove("hidden"); $(".grand").classList.remove("hidden");
  } else {
    $(".taxrow").classList.add("hidden"); $(".grand").classList.add("hidden");
  }
}

// Look up the tax rate for the shipping ZIP (debounced) and refresh the totals.
let taxTimer;
function lookupTax() {
  const zip = ($("#shipping-zip")?.value || "").replace(/\D/g, "").slice(0, 5);
  clearTimeout(taxTimer);
  if (zip.length !== 5) { taxRate = 0; return draw(); }
  taxTimer = setTimeout(async () => {
    try { const { rate } = await api("tax?zip=" + zip); taxRate = Number(rate) || 0; } catch { taxRate = 0; }
    draw();
  }, 400);
}

function fail(msg) { const e = $("#err"); e.textContent = msg; e.classList.remove("hidden"); e.scrollIntoView({ block: "center" }); }

async function init() {
  const [{ cart: c }, { site, publicKey: pk }] = await Promise.all([api("carts/" + cartId), api("catalog")]);
  cart = c; publicKey = pk; lines = c.lines.map((l) => ({ ...l }));
  $("#biz").textContent = site.businessName; $("#tagline").textContent = site.tagline;
  document.title = "Checkout · " + site.businessName;
  if (cart.status === "submitted") {
    $("#main").classList.add("hidden"); $("#done").classList.remove("hidden");
    $("#done h1").textContent = "This order was already submitted";
    $("#done p").textContent = "If you need to change something, contact your rep.";
    return;
  }
  if (cart.note) { $("#rep-note").innerHTML = `<strong>From ${esc(cart.rep || "your rep")}:</strong> ${esc(cart.note)}`; $("#rep-note").classList.remove("hidden"); }
  if (!publicKey) fail("Online checkout isn't set up yet. Please contact your rep to place this order.");
  draw();
}

$("#form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#err").classList.add("hidden");
  if (!publicKey) return fail("Online checkout isn't set up yet. Please contact your rep.");
  if (!lines.length) return fail("Your cart is empty.");
  const v = (id) => $("#" + id).value.trim();
  const shipping = readAddr("shipping");
  if (!v("firstName") || !v("lastName")) return fail("Please enter your name.");
  if (!/^\S+@\S+\.\S+$/.test(v("email"))) return fail("Please enter a valid email.");
  if (!shipping.line1 || !shipping.city || !shipping.state || !shipping.zip) return fail("Please complete your shipping address.");
  const same = $("#same").checked;
  const billing = same ? null : readAddr("billing");
  if (billing && (!billing.line1 || !billing.city || !billing.zip)) return fail("Please complete your billing address.");

  const number = v("ccnum").replace(/\D/g, "");
  if (!luhn(number)) return fail("That card number doesn't look right. Please check it.");
  const m = v("ccexp").match(/^(\d{2})\/(\d{2})$/);
  const now = new Date(); const yy = now.getFullYear() % 100, mm = now.getMonth() + 1;
  if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < yy || (+m[2] === yy && +m[1] < mm)) return fail("Please check the expiration date.");
  if (!/^\d{3,4}$/.test(v("cccvc"))) return fail("Please check the security code.");
  if (!v("ccname")) return fail("Please enter the name on the card.");

  const btn = $("#submit"); btn.disabled = true; btn.textContent = "Securing and sending…";
  try {
    // payment goes to the order (with the security code) and is purged once the order is entered.
    // vaultCard has no security code and is what's kept on file for next time.
    const payment = await encryptFor(publicKey.jwk, publicKey.fingerprint, {
      number, exp: v("ccexp"), cvc: v("cccvc"), name: v("ccname"),
    });
    const vaultCard = await encryptFor(publicKey.jwk, publicKey.fingerprint, {
      number, exp: v("ccexp"), name: v("ccname"),
    });
    const res = await api(`carts/${cartId}/submit`, { method: "POST", body: {
      lines: lines.map(({ id, opts, qty, custom }) => ({ id, opts, qty, custom })),
      payment, vaultCard, cardLast4: number.slice(-4), cardBrand: cardBrand(number),
      customer: {
        firstName: v("firstName"), lastName: v("lastName"), email: v("email"), phone: v("phone"),
        shipping, billingSameAsShipping: same, billing, notes: v("notes"),
      },
    } });
    $("#form").reset();
    $("#main").classList.add("hidden"); $("#done").classList.remove("hidden");
    $("#done-ref").textContent = "Reference: " + res.orderId;
    scrollTo(0, 0);
  } catch (err) { fail(err.message); btn.disabled = false; btn.textContent = "Submit order"; }
});

init().catch((err) => { $("#main").innerHTML = `<div class="notice err" style="grid-column:1/-1">${esc(err.message)}</div>`; });
