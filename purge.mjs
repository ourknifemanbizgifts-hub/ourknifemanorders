// Runs once a day. Deletes encrypted card details from any order older than PURGE_DAYS (default 14),
// even if nobody marked it entered, so card data never sits around.
import { getStore } from "@netlify/blobs";

export default async () => {
  const store = getStore({ name: "orders-app", consistency: "strong" });
  const days = Number(process.env.PURGE_DAYS || 14);
  const cutoff = Date.now() - days * 864e5;
  const { blobs } = await store.list({ prefix: "orders/" });
  let purged = 0;
  for (const b of blobs) {
    const o = await store.get(b.key, { type: "json" });
    if (o && o.payment && Date.parse(o.submittedAt) < cutoff) {
      await store.setJSON(b.key, { ...o, payment: null, cardPurgedAt: new Date().toISOString(), autoPurged: true });
      purged++;
    }
  }
  console.log(`purged card data from ${purged} orders`);
};

export const config = { schedule: "@daily" };
