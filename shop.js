import { $, $$, api, money, esc, toast, addLine, linesTotal, renderSectioned, renderLines } from "/common.js";

const params = new URLSearchParams(location.search);
if (params.get("rep")) sessionStorage.setItem("rep", params.get("rep"));
const CART_KEY = "shopCart";
let lines = [];
try { lines = JSON.parse(localStorage.getItem(CART_KEY) || "[]"); } catch { lines = []; }

const save = () => { try { localStorage.setItem(CART_KEY, JSON.stringify(lines)); } catch {} };

function drawCart() {
  renderLines($("#lines"), lines, { onChange: () => { save(); drawCart(); } });
  $("#subtotal").textContent = money(linesTotal(lines));
  $("#checkout").disabled = !lines.length;
  $("#fab-count").textContent = lines.reduce((s, l) => s + l.qty, 0);
}

async function init() {
  const { catalog, site } = await api("catalog");
  $("#biz").textContent = site.businessName;
  $("#tagline").textContent = site.tagline;
  document.title = site.businessName;

  const contact = [];
  if (site.phone) contact.push(`<a class="contact-box" href="tel:${esc(site.phone.replace(/[^0-9+]/g, ""))}"><span class="muted small">Call</span><strong>${esc(site.phone)}</strong></a>`);
  if (site.email) contact.push(`<a class="contact-box" href="mailto:${esc(site.email)}"><span class="muted small">Email</span><strong>${esc(site.email)}</strong></a>`);
  $("#banner-contact").innerHTML = contact.join("");

  // drop saved lines whose product no longer exists; refresh prices and names
  const byId = new Map(catalog.items.map((i) => [i.id, i]));
  lines = lines.filter((l) => byId.has(l.id)).map((l) => ({ ...l, price: byId.get(l.id).price, name: byId.get(l.id).name }));

  const cats = renderSectioned($("#catalog"), catalog.items, (item, opts) => {
    addLine(lines, item, opts); save(); drawCart(); toast(`Added ${item.name}`);
  });
  $("#navrow").innerHTML = cats.map((c) => `<a href="#cat-${c.slug}">${esc(c.name)}</a>`).join("");
  drawCart();
}

$("#checkout").addEventListener("click", async (e) => {
  e.target.disabled = true;
  try {
    const { id } = await api("carts", { method: "POST", body: { lines, rep: sessionStorage.getItem("rep") || "" } });
    localStorage.removeItem(CART_KEY);
    location.href = "/o/" + id;
  } catch (err) { toast(err.message); e.target.disabled = false; }
});

init().catch((err) => { $("#catalog").innerHTML = `<div class="notice err">${err.message}</div>`; });
