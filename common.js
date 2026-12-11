// Shared helpers for shop, checkout and rep pages.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const money = (n) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function toast(msg) {
  let t = $("#toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.append(t); }
  t.textContent = msg; t.className = "show";
  clearTimeout(t._h); t._h = setTimeout(() => (t.className = ""), 2600);
}

export async function api(path, { method = "GET", body, password } = {}) {
  const headers = { "content-type": "application/json" };
  if (password) headers["x-rep-password"] = password;
  const res = await fetch("/api/" + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Something went wrong"), { status: res.status });
  return data;
}

// ---------- cart lines ----------
export const lineKey = (l) => `${l.id}|${l.color || ""}|${l.custom ? "c" : ""}`;
export function addLine(lines, item, color, qty = 1) {
  const k = lineKey({ id: item.id, color, custom: item.custom });
  const found = lines.find((l) => lineKey(l) === k);
  if (found) found.qty = Math.min(99, found.qty + qty);
  else lines.push({ id: item.id, sku: item.sku, name: item.name, price: item.price, color, qty, custom: !!item.custom });
  return lines;
}
export const linesTotal = (lines) => lines.reduce((s, l) => s + l.price * l.qty, 0);

// ---------- product grid ----------
export function renderCatalog(root, items, onAdd) {
  const visible = items.filter((i) => !i.hidden);
  const cats = [...new Set(visible.map((i) => i.category))];
  root.innerHTML = `
    <div class="catalog-tools">
      <input type="search" class="cat-search" placeholder="Search by name or item #" aria-label="Search products">
      <div class="chips"><button class="chip on" data-cat="">All</button>${cats.map((c) => `<button class="chip" data-cat="${esc(c)}">${esc(c)}</button>`).join("")}</div>
    </div>
    <div class="grid"></div>`;
  const grid = $(".grid", root);
  let cat = "", q = "";
  const draw = () => {
    const list = visible.filter((i) => (!cat || i.category === cat) &&
      (!q || (i.name + " " + i.sku).toLowerCase().includes(q)));
    grid.innerHTML = list.length ? list.map((i) => `
      <article class="card" data-id="${esc(i.id)}">
        ${i.image ? `<img src="${esc(i.image)}" alt="" loading="lazy">` : `<div class="ph">${esc(i.category)}</div>`}
        <div class="card-body">
          <div class="sku">#${esc(i.sku)}</div>
          <h3>${esc(i.name)}</h3>
          ${i.description ? `<p class="desc">${esc(i.description)}</p>` : ""}
          <div class="card-foot">
            <span class="price">${money(i.price)}</span>
            ${i.colors.length > 1 ? `<select aria-label="Handle color">${i.colors.map((c) => `<option>${esc(c)}</option>`).join("")}</select>` : i.colors[0] ? `<span class="muted small">${esc(i.colors[0])}</span>` : ""}
          </div>
          <button class="btn add">Add to cart</button>
        </div>
      </article>`).join("") : `<p class="muted">No products match.</p>`;
  };
  draw();
  $(".cat-search", root).addEventListener("input", (e) => { q = e.target.value.trim().toLowerCase(); draw(); });
  $(".chips", root).addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    $$(".chip", root).forEach((c) => c.classList.toggle("on", c === b)); cat = b.dataset.cat; draw();
  });
  grid.addEventListener("click", (e) => {
    if (!e.target.closest(".add")) return;
    const card = e.target.closest(".card");
    const item = items.find((i) => i.id === card.dataset.id);
    const sel = $("select", card);
    onAdd(item, sel ? sel.value : item.colors[0] || "");
  });
}

export function renderLines(root, lines, { editable = true, onChange } = {}) {
  if (!lines.length) { root.innerHTML = `<p class="muted">No items yet.</p>`; return; }
  root.innerHTML = lines.map((l, n) => `
    <div class="line" data-n="${n}">
      <div class="line-main">
        <div class="line-name">${esc(l.name)}</div>
        <div class="muted small">${l.sku ? "#" + esc(l.sku) : l.custom ? "Custom item" : ""}${l.color ? " · " + esc(l.color) : ""} · ${money(l.price)} each</div>
      </div>
      ${editable ? `<div class="qty"><button class="q-minus" aria-label="Less">−</button><span>${l.qty}</span><button class="q-plus" aria-label="More">+</button></div>
        <button class="link remove" aria-label="Remove">Remove</button>` : `<div class="qty-fixed">× ${l.qty}</div>`}
      <div class="line-total">${money(l.price * l.qty)}</div>
    </div>`).join("");
  if (!editable) return;
  root.onclick = (e) => {
    const row = e.target.closest(".line"); if (!row) return;
    const l = lines[+row.dataset.n];
    if (e.target.closest(".q-plus")) l.qty = Math.min(99, l.qty + 1);
    else if (e.target.closest(".q-minus")) l.qty = Math.max(1, l.qty - 1);
    else if (e.target.closest(".remove")) lines.splice(+row.dataset.n, 1);
    else return;
    onChange?.();
  };
}

// ---------- encryption ----------
// Customer's browser encrypts card details with the reps' PUBLIC key (RSA-OAEP 3072 + AES-256-GCM).
// Only the PRIVATE key file, kept by the reps and never uploaded, can open them.
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const RSA = { name: "RSA-OAEP", hash: "SHA-256" };

export async function keyFingerprint(jwk) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(jwk.n + "." + jwk.e));
  return [...new Uint8Array(h)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function generateKeyPair() {
  const kp = await crypto.subtle.generateKey({ ...RSA, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["encrypt", "decrypt"]);
  const publicJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const privateJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  return { publicJwk, privateJwk, fingerprint: await keyFingerprint(publicJwk) };
}

export async function encryptFor(publicJwk, fingerprint, obj) {
  const pub = await crypto.subtle.importKey("jwk", { kty: "RSA", n: publicJwk.n, e: publicJwk.e, alg: "RSA-OAEP-256", ext: true }, RSA, false, ["encrypt"]);
  const aes = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, new TextEncoder().encode(JSON.stringify(obj)));
  const k = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, pub, await crypto.subtle.exportKey("raw", aes));
  return { v: 1, fp: fingerprint, k: b64(k), iv: b64(iv), c: b64(c) };
}

export async function decryptWith(privateJwk, enc) {
  const priv = await crypto.subtle.importKey("jwk", privateJwk, RSA, false, ["decrypt"]);
  const raw = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, priv, unb64(enc.k));
  const aes = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(enc.iv) }, aes, unb64(enc.c));
  return JSON.parse(new TextDecoder().decode(plain));
}

// ---------- card checks ----------
export function luhn(num) {
  const d = num.replace(/\D/g, "");
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let x = +d[d.length - 1 - i];
    if (i % 2) { x *= 2; if (x > 9) x -= 9; }
    sum += x;
  }
  return sum % 10 === 0;
}
export function cardBrand(num) {
  const d = num.replace(/\D/g, "");
  if (/^4/.test(d)) return "Visa";
  if (/^(5[1-5]|2[2-7])/.test(d)) return "Mastercard";
  if (/^3[47]/.test(d)) return "Amex";
  if (/^6(011|5)/.test(d)) return "Discover";
  return "Card";
}

// ---------- CSV ----------
export function parseCSV(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === "," || ch === "\t") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = ""; if (row.some((c) => c.trim())) rows.push(row); row = [];
    } else cell += ch;
  }
  row.push(cell); if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}
export const toCSV = (rows) => rows.map((r) => r.map((c) => {
  const s = String(c ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(",")).join("\n");
