import { $, $$, api, money, esc, toast, addLine, linesTotal, optsLabel, renderCatalog, renderLines,
  generateKeyPair, decryptWith, keyFingerprint, parseCSV, toCSV } from "/common.js";

let pw = sessionStorage.getItem("repPw") || "";
let catalog = { items: [] }, site = {}, publicKey = null;
let privateKey = null;
let build = [];
const call = (path, opts = {}) => api(path, { ...opts, password: pw });
const me = () => $("#rep-name").value || "";

try { const k = localStorage.getItem("orderPrivateKey"); if (k) privateKey = JSON.parse(k); } catch {}

// ---------- login ----------
$("#login").addEventListener("submit", async (e) => {
  e.preventDefault();
  pw = $("#pw").value;
  try { await call("login", { method: "POST" }); sessionStorage.setItem("repPw", pw); start(); }
  catch { $("#login-err").textContent = "Wrong password."; $("#login-err").classList.remove("hidden"); }
});
$("#logout").addEventListener("click", () => { sessionStorage.removeItem("repPw"); location.reload(); });

async function start() {
  const data = await api("catalog");
  catalog = data.catalog; site = data.site; publicKey = data.publicKey;
  $("#login-view").classList.add("hidden"); $("#app").classList.remove("hidden");
  $("#logout").classList.remove("hidden");
  const sel = $("#rep-name"); sel.classList.remove("hidden");
  sel.innerHTML = site.reps.map((r) => `<option>${esc(r)}</option>`).join("");
  const saved = localStorage.getItem("repName"); if (saved && site.reps.includes(saved)) sel.value = saved;
  sel.onchange = () => localStorage.setItem("repName", sel.value);
  drawBuild(); drawKeyPanels(); drawCatalogTable(); drawSettings(); loadOrders();
}

// ---------- tabs ----------
$("#tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tab]"); if (!b) return;
  $$("#tabs button").forEach((x) => x.classList.toggle("on", x === b));
  $$("[data-pane]").forEach((p) => p.classList.toggle("hidden", p.dataset.pane !== b.dataset.tab));
  if (b.dataset.tab === "orders") loadOrders();
  if (b.dataset.tab === "links") loadLinks();
  if (b.dataset.tab === "saved") loadVault();
});

// ---------- build ----------
function drawBuild() {
  renderCatalog($("#catalog"), catalog.items, (item, opts) => { addLine(build, item, opts); drawBuildCart(); toast(`Added ${item.name}`); });
  drawBuildCart();
}
function drawBuildCart() {
  renderLines($("#b-lines"), build, { onChange: drawBuildCart });
  $("#b-subtotal").textContent = money(linesTotal(build));
  $("#b-create").disabled = !build.length;
}
$("#cu-add").addEventListener("click", () => {
  const name = $("#cu-name").value.trim(), price = parseFloat($("#cu-price").value);
  if (!name || isNaN(price)) return toast("Add a name and price");
  const sku = $("#cu-sku").value.trim();
  const col = $("#cu-color").value.trim();
  addLine(build, { id: "custom-" + (sku || name).slice(0, 30), sku, name, price, custom: true }, col ? { Handle: col } : {});
  ["#cu-sku", "#cu-name", "#cu-price", "#cu-color"].forEach((s) => ($(s).value = ""));
  drawBuildCart();
});
$("#b-create").addEventListener("click", async (e) => {
  e.target.disabled = true;
  try {
    const { id } = await call("carts", { method: "POST", body: {
      lines: build, rep: me(), customerLabel: $("#cust-label").value, note: $("#b-note").value, editable: $("#b-editable").checked,
    } });
    const link = `${location.origin}/o/${id}`;
    $("#b-link").value = link;
    const msg = `Hi! Here's the link to review and finish your Cutco order: ${link}`;
    $("#b-sms").href = `sms:?&body=${encodeURIComponent(msg)}`;
    $("#b-mail").href = `mailto:?subject=${encodeURIComponent("Your Cutco order")}&body=${encodeURIComponent(msg)}`;
    $("#b-result").classList.remove("hidden");
  } catch (err) { toast(err.message); e.target.disabled = false; }
});
$("#b-copy").addEventListener("click", async () => { await navigator.clipboard.writeText($("#b-link").value); toast("Link copied"); });
$("#b-new").addEventListener("click", () => {
  build = []; $("#cust-label").value = ""; $("#b-note").value = ""; $("#b-result").classList.add("hidden"); drawBuildCart();
});

// ---------- keys ----------
function drawKeyPanels() {
  const kp = $("#key-panel");
  if (!publicKey) {
    kp.innerHTML = `<div class="notice warn">Checkout isn't switched on yet. Go to <strong>Settings</strong> and create the checkout key first.</div>`;
  } else if (privateKey) {
    kp.innerHTML = `<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
      <span class="notice ok" style="flex:1">🔓 Private key loaded on this device. You can view card details.</span>
      <button class="btn small secondary" id="forget-key">Remove key from this device</button></div>`;
    $("#forget-key").onclick = () => { privateKey = null; localStorage.removeItem("orderPrivateKey"); drawKeyPanels(); loadOrders(); };
  } else {
    kp.innerHTML = `<h2>Unlock card details</h2>
      <p class="muted small">Choose the private key file (<code>order-private-key-${esc(publicKey.fingerprint)}.json</code>) that was saved when checkout was set up.</p>
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <input type="file" id="key-file" accept=".json" style="width:auto">
        <label class="check"><input type="checkbox" id="key-remember"> Remember on this device</label></div>`;
    $("#key-file").onchange = async (e) => {
      try {
        const jwk = JSON.parse(await e.target.files[0].text());
        if (!jwk.d) throw new Error("That file isn't a private key.");
        if ((await keyFingerprint(jwk)) !== publicKey.fingerprint) throw new Error("That key doesn't match this site's checkout key.");
        privateKey = jwk;
        if ($("#key-remember").checked) localStorage.setItem("orderPrivateKey", JSON.stringify(jwk));
        drawKeyPanels(); loadOrders(); toast("Key loaded");
      } catch (err) { toast(err.message); }
    };
  }

  const ks = $("#key-setup");
  ks.innerHTML = `<h2>Checkout key</h2>` + (publicKey
    ? `<p>Checkout is on. Key ID <code>${esc(publicKey.fingerprint)}</code>.</p>
       <p class="muted small">Customers' card details are locked with this key. Only the private key file opens them. Keep that file in two safe places (for example, your password manager and Curtis's). If it's lost, cards already submitted can't be read and you'd ask those customers to resubmit.</p>`
    : `<p>Create the key that locks customers' card details. Your browser makes two parts:</p>
       <ul class="small"><li>A <strong>public</strong> part, saved to the site, which customers' browsers use to lock their card.</li>
       <li>A <strong>private</strong> part, downloaded as a file to this device only and never uploaded. It's the only way to unlock cards. Give a copy to Curtis privately (AirDrop or in person, not by plain email or text).</li></ul>
       <button class="btn" id="make-key">Create checkout key</button>`);
  $("#make-key")?.addEventListener("click", async (e) => {
    e.target.disabled = true; e.target.textContent = "Creating…";
    try {
      const { publicJwk, privateJwk, fingerprint } = await generateKeyPair();
      await call("publickey", { method: "PUT", body: { jwk: publicJwk, fingerprint } });
      const blob = new Blob([JSON.stringify(privateJwk)], { type: "application/json" });
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `order-private-key-${fingerprint}.json` });
      document.body.append(a); a.click(); a.remove();
      privateKey = privateJwk; publicKey = { jwk: publicJwk, fingerprint };
      drawKeyPanels(); toast("Checkout key created. Private key downloaded.");
    } catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = "Create checkout key"; }
  });
}

// ---------- orders ----------
let orders = [];
async function loadOrders() {
  try { ({ orders } = await call("orders")); } catch (err) { return toast(err.message); }
  const n = orders.filter((o) => o.status === "new").length;
  $("#new-count").innerHTML = n ? `<span class="badge new">${n}</span>` : "";
  drawOrders();
}
$("#o-filter").onchange = drawOrders;
$("#o-refresh").onclick = loadOrders;

const addr = (a) => a ? [a.name, a.line1, a.line2, [a.city, a.state, a.zip].filter(Boolean).join(", ")].filter(Boolean).map(esc).join("<br>") : "";
const kvRow = (k, v) => `<dt>${k}</dt><dd>${esc(v)}</dd><button class="link copy" data-copy="${esc(v)}">Copy</button>`;

function drawOrders() {
  const f = $("#o-filter").value;
  const list = orders.filter((o) => !f || o.status === f);
  $("#orders").innerHTML = list.length ? list.map((o) => `
    <details class="order" data-id="${esc(o.id)}">
      <summary>
        <span class="badge ${esc(o.status)}">${o.status === "new" ? "Needs entering" : esc(o.status)}</span>
        <strong>${esc(o.customer.firstName)} ${esc(o.customer.lastName)}</strong>
        <span>${money(o.total)}</span>
        <span class="muted small">${new Date(o.submittedAt).toLocaleString()} · ${o.source === "rep" ? "Rep link" : "Shop"}${o.rep ? " · " + esc(o.rep) : ""}</span>
      </summary>
      <div class="body">
        <div>
          <h3>Items</h3>
          ${o.lines.map((l) => `<div class="small">${l.qty} × ${l.sku ? "#" + esc(l.sku) + " " : ""}${esc(l.name)}${optsLabel(l.opts) ? " (" + esc(optsLabel(l.opts)) + ")" : ""} · ${money(l.price * l.qty)}</div>`).join("")}
          <div class="totals" style="font-size:1rem"><span>Subtotal</span><span>${money(o.total)}</span></div>
          ${o.estimatedTax ? `<div class="small muted" style="display:flex;justify-content:space-between"><span>Est. tax (${((o.taxRate || 0) * 100).toFixed(2)}%)</span><span>${money(o.estimatedTax)}</span></div>
          <div class="small" style="display:flex;justify-content:space-between;font-weight:600"><span>Est. total</span><span>${money(o.grandTotal)}</span></div>` : ""}
          ${o.repNote ? `<p class="small muted">Rep note: ${esc(o.repNote)}</p>` : ""}
          ${o.customer.notes ? `<p class="small"><strong>Customer note:</strong> ${esc(o.customer.notes)}</p>` : ""}
        </div>
        <div>
          <h3>Customer</h3>
          <dl class="kv">${kvRow("Email", o.customer.email)}${kvRow("Phone", o.customer.phone)}</dl>
          <p class="small"><strong>Ship to</strong><br>${addr(o.customer.shipping)}</p>
          <p class="small"><strong>Bill to</strong><br>${o.customer.billingSameAsShipping ? "Same as shipping" : addr(o.customer.billing)}</p>
        </div>
        <div>
          <h3>Payment</h3>
          <p class="small">${esc(o.cardBrand)} ending ${esc(o.cardLast4)}</p>
          <div class="card-slot">${o.payment
            ? (privateKey ? `<button class="btn small show-card">Show card details</button>` : `<p class="muted small">Load the private key above to view.</p>`)
            : `<p class="muted small">Card details deleted ${o.cardPurgedAt ? new Date(o.cardPurgedAt).toLocaleDateString() : ""}${o.autoPurged ? " (automatically)" : ""}.</p>`}</div>
          ${o.status === "new" ? `
            <div class="field" style="margin-top:12px"><label>Cutco order # (optional)</label><input class="cutco-no"></div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn small mark-entered">Entered in Cutco · delete card</button>
              <button class="btn small secondary mark-cancel">Cancel order</button>
            </div>` : `<p class="small">${o.status === "entered" ? "Entered" : "Cancelled"} by ${esc(o.handledBy || "—")} ${o.handledAt ? new Date(o.handledAt).toLocaleDateString() : ""}${o.cutcoOrderNumber ? " · Cutco #" + esc(o.cutcoOrderNumber) : ""}</p>`}
        </div>
      </div>
    </details>`).join("") : `<p class="muted">Nothing here.</p>`;
}

$("#orders").addEventListener("click", async (e) => {
  const copy = e.target.closest("[data-copy]");
  if (copy) { await navigator.clipboard.writeText(copy.dataset.copy); return toast("Copied"); }
  const box = e.target.closest(".order"); if (!box) return;
  const o = orders.find((x) => x.id === box.dataset.id);
  if (e.target.closest(".show-card")) {
    try {
      const c = await decryptWith(privateKey, o.payment);
      $(".card-slot", box).innerHTML = `<dl class="kv">${kvRow("Name", c.name)}${kvRow("Number", c.number.replace(/(.{4})/g, "$1 ").trim())}${kvRow("Exp", c.exp)}${kvRow("CVC", c.cvc)}</dl>
        <button class="link small hide-card">Hide</button>`;
    } catch { toast("Couldn't unlock this card with the loaded key."); }
  } else if (e.target.closest(".hide-card")) {
    drawOrders(); $(`.order[data-id="${o.id}"]`).open = true;
  } else if (e.target.closest(".mark-entered") || e.target.closest(".mark-cancel")) {
    const status = e.target.closest(".mark-entered") ? "entered" : "cancelled";
    if (!confirm(status === "entered"
      ? "Mark as entered in Cutco? The security code is deleted now. The card stays on file under Saved cards."
      : "Cancel this order? The security code is deleted now. The card stays on file under Saved cards.")) return;
    try {
      await call("orders/" + o.id, { method: "PATCH", body: { status, handledBy: me(), cutcoOrderNumber: $(".cutco-no", box)?.value || "" } });
      toast(status === "entered" ? "Marked entered. Security code deleted." : "Order cancelled. Security code deleted.");
      loadOrders();
    } catch (err) { toast(err.message); }
  }
});

// ---------- links ----------
async function loadLinks() {
  try {
    const { carts } = await call("carts");
    $("#links").innerHTML = carts.length ? carts.map((c) => `
      <div class="panel" style="margin-bottom:10px;display:flex;gap:12px;align-items:center;flex-wrap:wrap" data-id="${esc(c.id)}">
        <span class="badge ${esc(c.status)}">${c.status === "submitted" ? "Submitted" : "Waiting on customer"}</span>
        <strong>${esc(c.customerLabel || "No name")}</strong>
        <span>${money(c.total)}</span>
        <span class="muted small">${esc(c.rep)} · ${new Date(c.createdAt).toLocaleDateString()}</span>
        <span style="margin-left:auto;display:flex;gap:8px">
          <button class="btn small secondary" data-copy="${location.origin}/o/${esc(c.id)}">Copy link</button>
          ${c.status !== "submitted" ? `<button class="btn small secondary del-link">Delete</button>` : ""}
        </span>
      </div>`).join("") : `<p class="muted">No links yet.</p>`;
  } catch (err) { toast(err.message); }
}
$("#links").addEventListener("click", async (e) => {
  const copy = e.target.closest("[data-copy]");
  if (copy) { await navigator.clipboard.writeText(copy.dataset.copy); return toast("Link copied"); }
  if (e.target.closest(".del-link") && confirm("Delete this link? The customer won't be able to use it.")) {
    await call("carts/" + e.target.closest("[data-id]").dataset.id, { method: "DELETE" }); loadLinks();
  }
});

// ---------- saved cards ----------
let vault = [];
async function loadVault() {
  const needKey = $("#saved-needkey");
  if (!privateKey) { needKey.classList.remove("hidden"); } else { needKey.classList.add("hidden"); }
  try { ({ customers: vault } = await call("vault")); } catch (err) { return toast(err.message); }
  drawVault();
}
$("#saved-search")?.addEventListener("input", drawVault);
function drawVault() {
  const q = ($("#saved-search")?.value || "").toLowerCase().trim();
  const list = vault.filter((c) => !q || (`${c.firstName} ${c.lastName} ${c.email} ${c.phone}`).toLowerCase().includes(q));
  $("#saved-count").textContent = `(${vault.length})`;
  $("#saved").innerHTML = list.length ? list.map((c) => `
    <details class="order" data-email="${esc(c.email)}">
      <summary>
        <strong>${esc(c.firstName)} ${esc(c.lastName)}</strong>
        <span class="muted small">${esc(c.cardBrand)} ending ${esc(c.cardLast4)}</span>
        <span class="muted small">${c.orderCount || 1} order${(c.orderCount || 1) > 1 ? "s" : ""} · last ${c.updatedAt ? new Date(c.updatedAt).toLocaleDateString() : ""}</span>
      </summary>
      <div class="body">
        <div>
          <h3>Contact</h3>
          <dl class="kv">${kvRow("Email", c.email)}${kvRow("Phone", c.phone)}</dl>
          <p class="small"><strong>Ship to</strong><br>${addr(c.shipping)}</p>
          ${c.billing ? `<p class="small"><strong>Bill to</strong><br>${addr(c.billing)}</p>` : ""}
        </div>
        <div>
          <h3>Card on file</h3>
          <p class="small">${esc(c.cardBrand)} ending ${esc(c.cardLast4)}</p>
          <div class="card-slot">${privateKey
            ? `<button class="btn small show-saved">Show card</button>`
            : `<p class="muted small">Load the private key on the Submitted orders tab to view.</p>`}</div>
          <p class="muted small" style="margin-top:8px">No security code is kept. Ask for it when you place the order, or use Cutco's card-on-file for a returning customer.</p>
          <button class="btn small secondary del-saved" style="margin-top:8px">Remove this card</button>
        </div>
      </div>
    </details>`).join("") : `<p class="muted">${vault.length ? "No matches." : "No saved customers yet. Cards are saved automatically when a customer checks out."}</p>`;
}
$("#saved").addEventListener("click", async (e) => {
  const copy = e.target.closest("[data-copy]");
  if (copy) { await navigator.clipboard.writeText(copy.dataset.copy); return toast("Copied"); }
  const box = e.target.closest(".order"); if (!box) return;
  const c = vault.find((x) => x.email === box.dataset.email);
  if (e.target.closest(".show-saved")) {
    try {
      const card = await decryptWith(privateKey, c.card);
      $(".card-slot", box).innerHTML = `<dl class="kv">${kvRow("Name", card.name)}${kvRow("Number", card.number.replace(/(.{4})/g, "$1 ").trim())}${kvRow("Exp", card.exp)}</dl>
        <button class="link small hide-saved">Hide</button>`;
    } catch { toast("Couldn't unlock this card with the loaded key."); }
  } else if (e.target.closest(".hide-saved")) {
    drawVault(); const d = $(`.order[data-email="${CSS.escape(c.email)}"]`); if (d) d.open = true;
  } else if (e.target.closest(".del-saved")) {
    if (!confirm(`Remove the saved card for ${c.firstName} ${c.lastName}? This can't be undone.`)) return;
    try { await call("vault", { method: "DELETE", body: { email: c.email } }); toast("Card removed"); loadVault(); }
    catch (err) { toast(err.message); }
  }
});

// ---------- catalog ----------
let editItems = [];
function drawCatalogTable() {
  editItems = catalog.items.map((i) => ({ ...i, colors: [...i.colors] }));
  renderCatTable();
}
function renderCatTable() {
  $("#cat-count").textContent = `(${editItems.length})`;
  $("#cat-table").innerHTML = `<tr><th>Item #</th><th>Name</th><th>Price</th><th>Category</th><th>Colors</th><th>Hide</th><th></th></tr>` +
    editItems.map((i, n) => `<tr data-n="${n}">
      <td><input data-f="sku" value="${esc(i.sku)}" style="width:80px"></td>
      <td><input data-f="name" value="${esc(i.name)}" style="min-width:200px"></td>
      <td><input data-f="price" type="number" step="0.01" value="${i.price}" style="width:90px"></td>
      <td><input data-f="category" value="${esc(i.category)}" style="min-width:130px"></td>
      <td><input data-f="colors" value="${esc(i.colors.join("|"))}" style="min-width:140px"></td>
      <td><input data-f="hidden" type="checkbox" ${i.hidden ? "checked" : ""} style="width:auto"></td>
      <td><button class="link del">Delete</button></td></tr>`).join("");
}
$("#cat-table").addEventListener("input", (e) => {
  const tr = e.target.closest("tr[data-n]"); if (!tr) return;
  const it = editItems[+tr.dataset.n], f = e.target.dataset.f;
  if (f === "colors") it.colors = e.target.value.split("|").map((s) => s.trim()).filter(Boolean);
  else if (f === "hidden") it.hidden = e.target.checked;
  else if (f === "price") it.price = parseFloat(e.target.value) || 0;
  else { it[f] = e.target.value; if (f === "sku") it.id = e.target.value; }
});
$("#cat-table").addEventListener("click", (e) => {
  if (!e.target.closest(".del")) return;
  editItems.splice(+e.target.closest("tr").dataset.n, 1); renderCatTable();
});
$("#cat-add").onclick = () => { editItems.unshift({ id: "", sku: "", name: "", price: 0, category: "", colors: [], description: "", image: "", hidden: false }); renderCatTable(); };
$("#cat-save").onclick = () => saveCatalog(editItems);

async function saveCatalog(items) {
  const seen = new Set();
  for (const i of items) {
    i.id = i.sku || i.id || i.name;
    if (seen.has(i.id)) return toast(`Item # ${i.id} is listed twice`);
    seen.add(i.id);
  }
  try {
    const r = await call("catalog", { method: "PUT", body: { items } });
    ({ catalog } = await api("catalog"));
    drawCatalogTable(); drawBuild(); toast(`Saved ${r.count} products`);
  } catch (err) { toast(err.message); }
}

// Prime the image cache: request every product image once so your site stores its own copy.
$("#img-cache").onclick = async (e) => {
  const codes = [...new Set(catalog.items.map((i) => (i.image.match(/\/img\/([A-Za-z0-9]+)\.jpg/) || [])[1]).filter(Boolean))];
  if (!codes.length) return toast("No images to cache. Import the catalog first.");
  e.target.disabled = true;
  let done = 0, failed = 0;
  const prog = $("#img-progress");
  for (let i = 0; i < codes.length; i += 6) {
    await Promise.all(codes.slice(i, i + 6).map((c) =>
      fetch(`/img/${c}.jpg`, { cache: "reload" }).then((r) => { r.ok ? done++ : failed++; }).catch(() => failed++)));
    prog.textContent = `${done + failed} of ${codes.length} done${failed ? ` (${failed} not found)` : ""}`;
  }
  prog.textContent = `Cached ${done} images${failed ? `, ${failed} couldn't be fetched` : ""}. Nothing loads from Cutco now.`;
  e.target.disabled = false;
};

$("#csv-file").onchange = async (e) => { $("#csv").value = await e.target.files[0].text(); };
$("#csv-import").onclick = () => {
  const rows = parseCSV($("#csv").value);
  if (rows.length && isNaN(parseFloat(String(rows[0][2]).replace(/[$,]/g, "")))) rows.shift(); // header row
  const imported = rows.map((r) => ({
    sku: (r[0] || "").trim(), id: (r[0] || "").trim(), name: (r[1] || "").trim(),
    price: parseFloat(String(r[2] || "").replace(/[$,]/g, "")) || 0,
    category: (r[3] || "").trim() || "Other",
    colors: (r[4] || "").split("|").map((s) => s.trim()).filter(Boolean),
    description: (r[5] || "").trim(), image: (r[6] || "").trim(),
    sheath: /^(y|yes|true|1)$/i.test((r[7] || "").trim()), edge: /^(y|yes|true|1)$/i.test((r[8] || "").trim()),
    nosheathPrice: parseFloat(String(r[9] || "").replace(/[$,]/g, "")) || 0,
    camoPrice: parseFloat(String(r[10] || "").replace(/[$,]/g, "")) || 0,
    block: /^(y|yes|true|1)$/i.test((r[11] || "").trim()), hand: /^(y|yes|true|1)$/i.test((r[12] || "").trim()),
    swap: (r[13] || "").trim() && (r[16] || "").trim() ? {
      label: (r[13] || "").trim(), def: (r[14] || "").trim(), alt: (r[15] || "").trim(),
      sku: (r[16] || "").trim(), price: parseFloat(String(r[17] || "").replace(/[$,]/g, "")) || 0,
    } : null,
    hidden: false,
  })).filter((i) => i.name);
  if (!imported.length) return toast("No rows found");
  const mode = $("input[name=mode]:checked").value;
  let items = imported;
  if (mode === "merge") {
    const map = new Map(catalog.items.map((i) => [i.id, i]));
    imported.forEach((i) => map.set(i.id || i.name, i));
    items = [...map.values()];
  }
  if (confirm(`${mode === "replace" ? "Replace the catalog with" : "Add/update"} ${imported.length} products?`)) saveCatalog(items);
};
$("#csv-export").onclick = () => {
  const csv = toCSV([["item #", "name", "price", "category", "colors", "description", "image", "sheath", "edge", "nosheath_price", "camo_price", "block", "hand", "swap_label", "swap_default", "swap_alt", "swap_sku", "swap_price"],
    ...catalog.items.map((i) => [i.sku, i.name, i.price, i.category, i.colors.join("|"), i.description, i.image, i.sheath ? "yes" : "", i.edge ? "yes" : "", i.nosheathPrice || "", i.camoPrice || "", i.block ? "yes" : "", i.hand ? "yes" : "", i.swap?.label || "", i.swap?.def || "", i.swap?.alt || "", i.swap?.sku || "", i.swap?.price || ""])]);
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: "catalog.csv" });
  document.body.append(a); a.click(); a.remove();
};

// ---------- settings ----------
function drawSettings() {
  $("#s-biz").value = site.businessName; $("#s-tag").value = site.tagline; $("#s-reps").value = site.reps.join(", ");
  $("#s-phone").value = site.phone || ""; $("#s-email").value = site.email || "";
  $("#shop-link").href = $("#shop-link").textContent = location.origin + "/";
}
$("#s-save").onclick = async () => {
  try {
    ({ site } = await call("site", { method: "PUT", body: {
      businessName: $("#s-biz").value, tagline: $("#s-tag").value,
      phone: $("#s-phone").value, email: $("#s-email").value,
      reps: $("#s-reps").value.split(",").map((s) => s.trim()).filter(Boolean),
    } }));
    toast("Saved"); start();
  } catch (err) { toast(err.message); }
};

if (pw) call("login", { method: "POST" }).then(start).catch(() => sessionStorage.removeItem("repPw"));
