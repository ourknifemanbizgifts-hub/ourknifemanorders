// Single API function for the order site.
// Storage: Netlify Blobs (store "orders-app").
// Keys:
//   settings/catalog      -> { items: [...] }
//   settings/publickey    -> { jwk, fingerprint, createdAt }
//   settings/site         -> { businessName, reps: [..], note }
//   carts/<id>            -> cart built by a rep or a customer
//   orders/<id>           -> submitted order (card + code encrypted; code purged once entered)
//   vault/<emailkey>      -> returning customer: card number+exp+name encrypted, kept indefinitely.
//                            The security code is NEVER written here, only to the order, which is purged.

import { getStore } from "@netlify/blobs";
import { DEFAULT_CATALOG, DEFAULT_SITE } from "../lib/defaults.mjs";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const bad = (msg, status = 400) => json({ error: msg }, status);

function newId(len = 22) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  const abc = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
}

function timingSafeEqual(a, b) {
  const x = new TextEncoder().encode(a || "");
  const y = new TextEncoder().encode(b || "");
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

function isRep(req) {
  const pw = process.env.REP_PASSWORD;
  if (!pw) return false;
  return timingSafeEqual(req.headers.get("x-rep-password") || "", pw);
}

// Clean a list of line items against the catalog so customers can't set their own prices.
function priceLines(lines, catalog, allowCustom) {
  const byId = new Map(catalog.items.map((i) => [i.id, i]));
  const out = [];
  for (const l of Array.isArray(lines) ? lines.slice(0, 100) : []) {
    const qty = Math.max(1, Math.min(99, parseInt(l.qty, 10) || 1));
    if (l.custom && allowCustom) {
      out.push({
        custom: true,
        id: String(l.id || "custom").slice(0, 40),
        name: String(l.name || "Custom item").slice(0, 120),
        price: Math.max(0, Math.round(Number(l.price) * 100) / 100 || 0),
        opts: cleanOpts(null, l.opts),
        qty,
      });
      continue;
    }
    const item = byId.get(l.id);
    if (!item) continue;
    const opts = cleanOpts(item, l.opts);
    out.push({ id: item.id, sku: effSku(item, opts), name: item.name, price: effPrice(item, opts), opts, qty });
  }
  return out;
}

// Price / item number for the chosen options (set toggle, without-sheath, camo handle).
function effPrice(item, opts) {
  if (item.swap && opts[item.swap.label] === item.swap.alt && item.swap.price > 0) return item.swap.price;
  if (item.sheath && opts.Sheath === "Without sheath" && item.nosheathPrice > 0) return item.nosheathPrice;
  if (item.edge && /camo/i.test(opts.Handle || "") && item.camoPrice > 0) return item.camoPrice;
  return item.price;
}
function effSku(item, opts) {
  if (item.swap && opts[item.swap.label] === item.swap.alt && item.swap.sku) return item.swap.sku;
  return item.sku;
}

// Keep only the option choices this item actually offers, each a valid value for its group.
function cleanOpts(item, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  if (!item) {  // custom line: free-form handle label only
    return o.Handle ? { Handle: String(o.Handle).slice(0, 40) } : {};
  }
  const out = {};
  if (item.colors?.length) out.Handle = item.colors.includes(o.Handle) ? o.Handle : item.colors[0];
  if (item.swap) out[item.swap.label] = [item.swap.def, item.swap.alt].includes(o[item.swap.label]) ? o[item.swap.label] : item.swap.def;
  if (item.block) out.Block = ["Honey", "Cherry Finish"].includes(o.Block) ? o.Block : "Honey";
  if (item.sheath) out.Sheath = ["With sheath", "Without sheath"].includes(o.Sheath) ? o.Sheath : "With sheath";
  if (item.edge) out.Edge = ["Double-D Edge", "Straight Edge"].includes(o.Edge) ? o.Edge : "Double-D Edge";
  if (item.hand) out.Hand = ["Right-handed", "Left-handed"].includes(o.Hand) ? o.Hand : "Right-handed";
  return out;
}

const total = (lines) => Math.round(lines.reduce((s, l) => s + l.price * l.qty, 0) * 100) / 100;

const str = (v, n = 120) => String(v ?? "").trim().slice(0, n);
// Vault key from email. Same customer (same email) = same saved card, updated in place.
const vaultKey = (email) => "vault/" + String(email || "").toLowerCase().trim().replace(/[^a-z0-9._@+-]/g, "_").slice(0, 120);
// An encrypted blob from the browser: { v, fp, k, iv, c }. Checked before we store it.
const validBlob = (b, fp) => b && typeof b.k === "string" && typeof b.c === "string" &&
  typeof b.iv === "string" && b.c.length <= 20000 && b.fp === fp;

const optsLabelSrv = (o) => Object.values(o || {}).filter(Boolean).join(" · ");

// On a new order, push it (NO card data) to the ROLO ME sheet and to GHL, when those webhooks are set.
async function notifyOrder(order) {
  const sheetUrl = process.env.ROLO_SHEET_URL, ghlUrl = process.env.GHL_WEBHOOK_URL;
  if (!sheetUrl && !ghlUrl) return;
  const addr = (a) => a ? [a.name, a.line1, a.line2, [a.city, a.state, a.zip].filter(Boolean).join(", ")].filter(Boolean).join(", ") : "";
  const line = (l) => `${l.qty}x ${l.sku ? "#" + l.sku + " " : ""}${l.name}${optsLabelSrv(l.opts) ? " (" + optsLabelSrv(l.opts) + ")" : ""}`;
  const c = order.customer;
  const payload = {
    secret: process.env.ROLO_SECRET || "",
    orderId: order.id, source: order.source === "rep" ? "Rep" : "Shop", rep: order.rep || "",
    firstName: c.firstName, lastName: c.lastName, customer: `${c.firstName} ${c.lastName}`,
    email: c.email, phone: c.phone,
    shipTo: addr(c.shipping), billTo: c.billingSameAsShipping ? "Same as shipping" : addr(c.billing),
    items: order.lines.map(line).join("; "), subtotal: order.total,
    estimatedTax: order.estimatedTax || 0, grandTotal: order.grandTotal || order.total,
    status: "Needs confirmation", note: c.notes || "", repNote: order.repNote || "", stage: "ROLO ME",
  };
  const post = (url) => url && fetch(url, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(5000),
  }).catch(() => {});
  await Promise.allSettled([post(sheetUrl), post(ghlUrl)]);
}

// Estimated combined sales-tax rate for a ZIP, via the API Ninjas Sales Tax API. Cached 30 days per ZIP.
// Returns 0 when no key is set or the lookup fails, so checkout still works.
async function taxRateFor(store, zip) {
  zip = String(zip || "").replace(/\D/g, "").slice(0, 5);
  const key = process.env.TAX_API_KEY;
  if (zip.length !== 5 || !key) return 0;
  const cacheKey = `tax/${zip}`;
  const cached = await store.get(cacheKey, { type: "json" });
  if (cached && Date.now() - cached.at < 30 * 864e5) return cached.rate;
  try {
    const r = await fetch(`https://api.api-ninjas.com/v1/salestax?zip_code=${zip}`, { headers: { "X-Api-Key": key }, signal: AbortSignal.timeout(5000) });
    const data = await r.json();
    const rate = Array.isArray(data) && data[0] ? Number(data[0].total_rate) : NaN;
    if (!isNaN(rate) && rate >= 0 && rate < 0.2) { await store.setJSON(cacheKey, { rate, at: Date.now() }); return rate; }
  } catch {}
  return cached ? cached.rate : 0;
}
function cleanAddress(a = {}) {
  return {
    name: str(a.name), line1: str(a.line1), line2: str(a.line2),
    city: str(a.city, 60), state: str(a.state, 30), zip: str(a.zip, 12),
  };
}

export default async (req) => {
  const store = getStore({ name: "orders-app", consistency: "strong" });
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "");
  const parts = path.split("/");
  const method = req.method;
  const body = method === "GET" ? {} : await req.json().catch(() => ({}));

  const getCatalog = async () => (await store.get("settings/catalog", { type: "json" })) || DEFAULT_CATALOG;
  const getSite = async () => ({ ...DEFAULT_SITE, ...((await store.get("settings/site", { type: "json" })) || {}) });

  // ---------- public ----------
  if (path === "catalog" && method === "GET") {
    const [catalog, site, key] = await Promise.all([
      getCatalog(), getSite(), store.get("settings/publickey", { type: "json" }),
    ]);
    return json({ catalog, site, publicKey: key ? { jwk: key.jwk, fingerprint: key.fingerprint } : null });
  }

  if (path === "tax" && method === "GET") {
    return json({ rate: await taxRateFor(store, url.searchParams.get("zip")) });
  }

  // customer creates their own cart from the public shop
  if (path === "carts" && method === "POST" && !isRep(req)) {
    const catalog = await getCatalog();
    const lines = priceLines(body.lines, catalog, false);
    if (!lines.length) return bad("Your cart is empty.");
    const id = newId();
    const cart = {
      id, source: "customer", rep: str(body.rep, 40), lines, total: total(lines),
      note: "", createdAt: new Date().toISOString(), status: "open",
    };
    await store.setJSON(`carts/${id}`, cart);
    return json({ id });
  }

  if (parts[0] === "carts" && parts[1] && method === "GET") {
    const cart = await store.get(`carts/${parts[1]}`, { type: "json" });
    if (!cart) return bad("This order link wasn't found. Ask your rep for a new one.", 404);
    return json({ cart });
  }

  // customer submits checkout
  if (parts[0] === "carts" && parts[1] && parts[2] === "submit" && method === "POST") {
    const cart = await store.get(`carts/${parts[1]}`, { type: "json" });
    if (!cart) return bad("Order link not found.", 404);
    if (cart.status === "submitted") return bad("This order was already submitted.", 409);
    const key = await store.get("settings/publickey", { type: "json" });
    if (!key) return bad("Online checkout isn't set up yet. Please contact your rep.", 503);

    // Customer may edit quantities on the checkout page; re-price against the catalog.
    // Custom lines a rep added are kept as the rep set them.
    const catalog = await getCatalog();
    let lines = cart.lines;
    if (Array.isArray(body.lines) && cart.editable !== false) {
      const customs = new Map(cart.lines.filter((l) => l.custom).map((l) => [l.id, l]));
      const repriced = priceLines(body.lines.filter((l) => !l.custom), catalog, false);
      const keptCustom = body.lines
        .filter((l) => l.custom && customs.has(l.id))
        .map((l) => ({ ...customs.get(l.id), qty: Math.max(1, Math.min(99, parseInt(l.qty, 10) || 1)) }));
      lines = [...repriced, ...keptCustom];
    }
    if (!lines.length) return bad("Your cart is empty.");

    // Two encrypted blobs from the browser:
    //   payment   = card number + exp + name + security code -> order only, purged once entered.
    //   vaultCard = card number + exp + name (NO code)       -> saved in the vault indefinitely.
    const enc = body.payment;
    if (!validBlob(enc, key.fingerprint)) {
      return bad("Payment details couldn't be secured. Refresh the page and try again.");
    }
    const vaultCard = validBlob(body.vaultCard, key.fingerprint) ? body.vaultCard : null;
    const c = body.customer || {};
    const customer = {
      firstName: str(c.firstName, 60), lastName: str(c.lastName, 60),
      email: str(c.email, 120), phone: str(c.phone, 30),
      shipping: cleanAddress(c.shipping),
      billingSameAsShipping: !!c.billingSameAsShipping,
      billing: c.billingSameAsShipping ? null : cleanAddress(c.billing),
      notes: str(c.notes, 500),
    };
    if (!customer.firstName || !customer.lastName || !customer.email || !customer.shipping.line1) {
      return bad("Please fill in your name, email and shipping address.");
    }
    const orderId = newId(10);
    const sub = total(lines);
    const taxRate = await taxRateFor(store, customer.shipping.zip);
    const estimatedTax = Math.round(sub * taxRate * 100) / 100;
    const order = {
      id: orderId, cartId: cart.id, source: cart.source, rep: cart.rep, lines, total: sub,
      taxRate, estimatedTax, grandTotal: Math.round((sub + estimatedTax) * 100) / 100,
      repNote: cart.note || "", customer, payment: enc, cardLast4: str(body.cardLast4, 4),
      cardBrand: str(body.cardBrand, 20), status: "new",
      submittedAt: new Date().toISOString(),
    };
    await store.setJSON(`orders/${orderId}`, order);
    await store.setJSON(`carts/${cart.id}`, { ...cart, status: "submitted", orderId, lines, total: order.total });

    // Save / update this customer's card on file (number + exp + name only, no security code).
    if (vaultCard) {
      const vkey = vaultKey(customer.email);
      const existing = await store.get(vkey, { type: "json" });
      await store.setJSON(vkey, {
        email: customer.email, firstName: customer.firstName, lastName: customer.lastName,
        phone: customer.phone, shipping: customer.shipping,
        billing: customer.billingSameAsShipping ? customer.shipping : customer.billing,
        card: vaultCard, cardLast4: order.cardLast4, cardBrand: order.cardBrand,
        createdAt: existing?.createdAt || order.submittedAt, updatedAt: order.submittedAt,
        lastOrderId: orderId, orderCount: (existing?.orderCount || 0) + 1,
      });
    }

    // Fire the ROLO ME sheet + GHL triggers (no card data). Never blocks the order on their success.
    await notifyOrder(order);
    return json({ ok: true, orderId });
  }

  // ---------- rep only ----------
  if (!isRep(req)) return bad("Not authorized", 401);

  if (path === "login" && method === "POST") return json({ ok: true });

  if (path === "carts" && method === "POST") {
    const catalog = await getCatalog();
    const lines = priceLines(body.lines, catalog, true);
    if (!lines.length) return bad("Add at least one item.");
    const id = newId();
    const cart = {
      id, source: "rep", rep: str(body.rep, 40), customerLabel: str(body.customerLabel, 80),
      lines, total: total(lines), note: str(body.note, 500),
      editable: body.editable !== false, createdAt: new Date().toISOString(), status: "open",
    };
    await store.setJSON(`carts/${id}`, cart);
    return json({ id });
  }

  if (path === "carts" && method === "GET") {
    const { blobs } = await store.list({ prefix: "carts/" });
    const carts = (await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })))).filter(Boolean);
    carts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return json({ carts: carts.filter((c) => c.source === "rep").slice(0, 200) });
  }

  if (parts[0] === "carts" && parts[1] && method === "DELETE") {
    await store.delete(`carts/${parts[1]}`);
    return json({ ok: true });
  }

  if (path === "orders" && method === "GET") {
    const { blobs } = await store.list({ prefix: "orders/" });
    const orders = (await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })))).filter(Boolean);
    orders.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
    return json({ orders });
  }

  // Mark an order as entered in Cutco Orders: card data is deleted for good.
  if (parts[0] === "orders" && parts[1] && method === "PATCH") {
    const order = await store.get(`orders/${parts[1]}`, { type: "json" });
    if (!order) return bad("Not found", 404);
    const status = ["new", "entered", "cancelled"].includes(body.status) ? body.status : order.status;
    const update = { ...order, status };
    if (body.cutcoOrderNumber !== undefined) update.cutcoOrderNumber = str(body.cutcoOrderNumber, 40);
    if (status !== "new") {
      update.payment = null;
      update.cardPurgedAt = new Date().toISOString();
      update.handledBy = str(body.handledBy, 40);
      update.handledAt = new Date().toISOString();
    }
    await store.setJSON(`orders/${order.id}`, update);
    return json({ order: update });
  }

  if (parts[0] === "orders" && parts[1] && method === "DELETE") {
    await store.delete(`orders/${parts[1]}`);
    return json({ ok: true });
  }

  // Saved customers / cards on file. Card blobs are returned encrypted; the rep decrypts in the browser.
  if (path === "vault" && method === "GET") {
    const { blobs } = await store.list({ prefix: "vault/" });
    const customers = (await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })))).filter(Boolean);
    customers.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    return json({ customers });
  }

  if (path === "vault" && method === "DELETE") {
    await store.delete(vaultKey(body.email));
    return json({ ok: true });
  }

  if (path === "catalog" && method === "PUT") {
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 2000).map((i, n) => ({
      id: str(i.id || i.sku || `item${n}`, 40),
      sku: str(i.sku, 40), name: str(i.name, 120), category: str(i.category, 60) || "Other",
      price: Math.max(0, Math.round(Number(i.price) * 100) / 100 || 0),
      colors: (Array.isArray(i.colors) ? i.colors : []).map((c) => str(c, 30)).filter(Boolean).slice(0, 8),
      description: str(i.description, 300),
      image: /^(https:\/\/|\/img\/[A-Za-z0-9]{1,16}\.jpg)/.test(i.image || "") ? str(i.image, 400) : "",
      sheath: !!i.sheath, edge: !!i.edge, block: !!i.block, hand: !!i.hand,
      nosheathPrice: Math.max(0, Math.round(Number(i.nosheathPrice) * 100) / 100 || 0),
      camoPrice: Math.max(0, Math.round(Number(i.camoPrice) * 100) / 100 || 0),
      swap: (i.swap && i.swap.label && i.swap.sku) ? {
        label: str(i.swap.label, 40), def: str(i.swap.def, 40), alt: str(i.swap.alt, 40),
        sku: str(i.swap.sku, 40), price: Math.max(0, Math.round(Number(i.swap.price) * 100) / 100 || 0),
      } : null,
      hidden: !!i.hidden,
    })).filter((i) => i.name);
    await store.setJSON("settings/catalog", { items, updatedAt: new Date().toISOString() });
    return json({ ok: true, count: items.length });
  }

  if (path === "site" && method === "PUT") {
    const site = {
      businessName: str(body.businessName, 80),
      tagline: str(body.tagline, 160),
      reps: (Array.isArray(body.reps) ? body.reps : []).map((r) => str(r, 40)).filter(Boolean).slice(0, 10),
      phone: str(body.phone, 40), email: str(body.email, 120),
      contact: str(body.contact, 160),
    };
    await store.setJSON("settings/site", site);
    return json({ site });
  }

  if (path === "publickey" && method === "PUT") {
    const existing = await store.get("settings/publickey", { type: "json" });
    if (existing && process.env.ALLOW_KEY_RESET !== "true") {
      return bad("A checkout key already exists. To replace it, set ALLOW_KEY_RESET=true in Netlify, redeploy, then try again.", 409);
    }
    const jwk = body.jwk;
    if (!jwk || jwk.kty !== "RSA" || !jwk.n || !jwk.e || jwk.d) return bad("Invalid public key");
    await store.setJSON("settings/publickey", {
      jwk: { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RSA-OAEP-256", ext: true },
      fingerprint: str(body.fingerprint, 64), createdAt: new Date().toISOString(),
    });
    return json({ ok: true });
  }

  return bad("Not found", 404);
};

export const config = { path: "/api/*" };
