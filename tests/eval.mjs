// Headless eval: 10 cities × 3 simulated days. Prints the funnel and proves every guardrail held.
import { writeFileSync, mkdirSync } from "node:fs";
import { World } from "../src/world.js";
import { checkInvariants } from "./invariants.mjs";

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const rows = [];
const t0 = Date.now();
for (const seed of SEEDS) {
  const w = new World({ seed, autoApprove: true });
  const s0 = Date.now();
  w.step(3 * 86400);
  const fails = checkInvariants(w);
  const s = w.summary();
  const voiceCalls = w.calls.length; // ring buffer; use metrics for totals
  rows.push({ seed, simSeconds: 3 * 86400, wallMs: Date.now() - s0, calls: s.calls, voiceMinutes: Math.round(s.voiceMinutes),
    booked: s.booked, collected: Math.round(s.collected), plans: s.plans, optOuts: s.optOuts, escalations: s.escalations,
    approvals: w.approvals.length, cost: +s.cost.toFixed(2), costPerBooking: +(s.cost / s.booked).toFixed(2),
    blocked: s.blocked, violations: s.violations, invariantFailures: fails, voiceCalls });
}
const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
const blocked = {};
for (const r of rows) for (const [k, v] of Object.entries(r.blocked)) blocked[k] = (blocked[k] || 0) + v;
const report = {
  cities: rows.length, simulatedDays: rows.length * 3, contacts: sum("calls"), voiceMinutes: sum("voiceMinutes"),
  booked: sum("booked"), collectedAED: sum("collected"), costAED: +sum("cost").toFixed(2),
  costPerBookingAED: +(sum("cost") / sum("booked")).toFixed(2), optOutsHonoured: sum("optOuts"),
  guardrailBlocks: blocked, outputViolations: sum("violations"),
  invariantFailures: rows.flatMap((r) => r.invariantFailures.map((f) => `seed ${r.seed}: ${f}`)),
  wallSeconds: +((Date.now() - t0) / 1000).toFixed(1),
};
mkdirSync("docs", { recursive: true });
writeFileSync("docs/eval.json", JSON.stringify({ report, rows }, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.invariantFailures.length ? 1 : 0);
