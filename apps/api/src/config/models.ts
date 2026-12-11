// The models a project can choose from. Tiers and prices are copied from Google's Gemini API
// pricing page and change over time: check it and update PRICES_AS_OF when editing.

export const PRICES_AS_OF = "2026-12-03";

/** `tier` "free": has a free tier (with limits). "paid": needs billing. Prices are USD per million tokens when billed. */
export const MODELS = [
  { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", tier: "free", input: 0.75, output: 3.75, note: "Newest Flash. Price doubles on 1 January 2027." },
  { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", tier: "free", input: 0.3, output: 2.5, note: "Fastest and cheapest of the 3.5 models." },
  { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash-Lite", tier: "free", input: 0.25, output: 1.5, note: "Older, lowest price here." },
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", tier: "free", input: 1.5, output: 7.5, note: "For everyday coding and agent work." },
  { id: "gemini-4-neon", name: "Gemini 4 Neon", tier: "paid", input: 3, output: 15, note: "Larger Gemini 4 model." },
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon", tier: "paid", input: 4, output: 20, note: "Highest priced model here." },
] as const;
