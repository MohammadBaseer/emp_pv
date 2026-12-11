// `pnpm run eval [name…]`: asks the real model, so it uses the API quota. Not part of the checks.
import { createGemini } from "../config/llm.js";
import { cases } from "./cases.js";
import { runEvals } from "./harness.js";

const names = process.argv.slice(2);
const unknown = names.filter((name) => !cases.some((c) => c.name === name));
const chosen = names.length ? cases.filter((c) => names.includes(c.name)) : cases;

if (unknown.length) {
  console.error(`Unknown case: ${unknown.join(", ")}. Cases: ${cases.map((c) => c.name).join(", ")}`);
  process.exitCode = 1;
} else if (!process.env.GEMINI_API_KEY) {
  console.error("Set GEMINI_API_KEY (in apps/api/.env) to run the evals.");
  process.exitCode = 1;
} else {
  const llm = createGemini({ apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || undefined });
  console.log(`Model: ${llm.model}. ${chosen.length} case(s), each at least one model call.\n`);
  const results = await runEvals(llm, chosen, {
    onResult: (r) => {
      console.log(`${r.problem ? "FAIL" : "pass"}  ${r.name}  (${r.seconds}s, ${r.tokens} tokens): ${r.expects}`);
      // The answers hold only the made-up data of the cases.
      if (r.problem) console.log(`      ${r.problem}\n      Answer: ${r.answer.slice(0, 600).replace(/\n/g, "\n              ")}`);
    },
  });
  const passed = results.filter((r) => !r.problem).length;
  console.log(`\n${passed} of ${results.length} passed.`);
  if (passed < results.length) process.exitCode = 1;
}
