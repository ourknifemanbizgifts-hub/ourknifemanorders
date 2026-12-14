// Serves product images from your own site. The first request for an image fetches it once
// from Cutco, saves a copy in your storage, and serves your copy from then on. After that,
// nothing hits Cutco. The rep "Cache all images" button primes every image up front.
//
// Only a plain item code (letters and digits) is accepted, and the Cutco URL is built here,
// so this can't be used to fetch anything other than a Cutco product image.
import { getStore } from "@netlify/blobs";

const CACHE = "public, max-age=31536000, immutable";

export default async (req) => {
  const m = new URL(req.url).pathname.match(/\/img\/([A-Za-z0-9]{1,16})\.jpg$/);
  if (!m) return new Response("Not found", { status: 404 });
  const code = m[1];
  const store = getStore({ name: "orders-app", consistency: "strong" });
  const key = `img/${code}`;

  const cached = await store.get(key, { type: "arrayBuffer" });
  if (cached) {
    return new Response(cached, { headers: { "content-type": "image/jpeg", "cache-control": CACHE, "x-img": "cache" } });
  }

  let res;
  try {
    res = await fetch(`https://images.cutco.com/products/shop/${code}.jpg?width=600`);
  } catch {
    return new Response("Upstream error", { status: 502 });
  }
  if (!res.ok) return new Response("Not found", { status: 404 });
  const buf = await res.arrayBuffer();
  await store.set(key, buf, { metadata: { contentType: "image/jpeg" } });
  return new Response(buf, { headers: { "content-type": "image/jpeg", "cache-control": CACHE, "x-img": "fetched" } });
};

export const config = { path: "/img/:code" };
