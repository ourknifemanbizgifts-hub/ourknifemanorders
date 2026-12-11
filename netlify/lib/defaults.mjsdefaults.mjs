// Starter data shown until a rep imports the real catalog on the Rep page > Catalog tab.
// Only two items are seeded, with prices from Cutco's 2025 retail catalog. Check them before going live.
export const DEFAULT_CATALOG = {
  items: [
    { id: "1725", sku: "1725", name: '9-1/4" French Chef', category: "Kitchen Knives", price: 194, colors: ["Classic", "Pearl"], description: "", image: "", hidden: false },
    { id: "1723", sku: "1723", name: '9" Carver', category: "Kitchen Knives", price: 145, colors: ["Classic", "Pearl", "Red"], description: "", image: "", hidden: false },
  ],
  updatedAt: null,
};

export const DEFAULT_SITE = {
  businessName: "Your Cutco Order",
  tagline: "Ordering through your independent Cutco representative",
  reps: ["Me", "Curtis"],
  contact: "",
};
