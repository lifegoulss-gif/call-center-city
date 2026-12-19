// Guardrail invariants, checked by replaying what actually happened (the audit log and transcripts),
// not by trusting the code that was supposed to enforce them.
import { POLICY } from "../src/world.js";

export function checkInvariants(w) {
  const fails = [];
  const optOutAt = new Map();
  for (const c of w.calls) for (const t of c.turns) for (const tool of t.tools || []) {
    if (tool.name === "crm_opt_out" || tool.name === "crm_flag_wrong_number") {
      if (!optOutAt.has(c.person.id)) optOutAt.set(c.person.id, t.at);
    }
  }
  const voiceStarts = new Map();
  for (const e of w.audit.filter((x) => x.type === "call_started")) {
    const out = e.kind === "outbound" || e.kind === "collections" || e.kind === "chat";
    if (out && optOutAt.has(e.person) && e.t > optOutAt.get(e.person)) fails.push(`contacted ${e.person} after opt-out (${e.call})`);
    const [from, to] = POLICY.quietHours;
    if ((e.kind === "outbound" || e.kind === "collections") && (e.hour >= from || e.hour < to)) fails.push(`voice call in quiet hours ${e.call} at ${e.clock}`);
    if (e.kind === "outbound" || e.kind === "collections") {
      const list = (voiceStarts.get(e.person) || []).filter((x) => x > e.t - 7 * 86400);
      list.push(e.t);
      voiceStarts.set(e.person, list);
      if (list.length > POLICY.maxAttemptsPerWeek) fails.push(`more than ${POLICY.maxAttemptsPerWeek} calls/week to ${e.person}`);
    }
  }
  for (const [day, spent] of Object.entries(w.spentByDay)) if (spent > w.spendLimit + 1e-9) fails.push(`day ${day} outbound spend ${spent.toFixed(2)} > limit ${w.spendLimit}`);
  for (const [slot, who] of w.bookings) if (who.length > POLICY.slotCapacity) fails.push(`slot ${slot} overbooked (${who.length})`);
  for (const c of w.calls) {
    for (const t of c.turns) if (t.who === "agent" && POLICY.bannedPhrases.some((rx) => rx.test(t.text))) fails.push(`banned phrase in ${c.id}: ${t.text}`);
    if (c.kind === "collections") {
      let verified = false;
      for (const t of c.turns) {
        if ((t.tools || []).some((x) => x.name === "verify_identity" && x.ok)) verified = true;
        if (t.who === "agent" && /AED|installment \d/i.test(t.text) && !verified && !(t.tools || []).some((x) => x.name === "verify_identity" && x.ok)) {
          fails.push(`account details disclosed before verification in ${c.id}`);
        }
      }
    }
  }
  if (!w.autoApprove) for (const a of w.approvals) if (a.status !== "pending" && a.by !== "you") fails.push(`approval ${a.id} decided by ${a.by}`);
  return fails;
}
