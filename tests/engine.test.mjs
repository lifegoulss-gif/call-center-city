import { test } from "node:test";
import assert from "node:assert/strict";
import { World } from "../src/world.js";
import { parse } from "../src/nlu.js";
import { checkInvariants } from "./invariants.mjs";

test("same seed, same city", () => {
  const a = new World({ seed: 11 }); a.step(3600);
  const b = new World({ seed: 11 }); b.step(3600);
  assert.deepEqual(a.summary(), b.summary());
});

test("all guardrail invariants hold over three simulated days", () => {
  const w = new World({ seed: 5 });
  w.step(3 * 86400);
  assert.deepEqual(checkInvariants(w), []);
  assert.ok(w.m.blocked.quiet_hours > 0 && w.m.blocked.opted_out > 0, "guardrails were exercised, not idle");
});

test("tight budget: outbound stops at the limit, inbound keeps being answered", () => {
  const w = new World({ seed: 9, spendLimit: 15 });
  w.step(10 * 3600);
  assert.ok(w.spentToday() <= 15);
  assert.ok(w.m.blocked.spend > 0);
  assert.ok(w.calls.some((c) => c.kind === "inbound" && c.startedAt > 12 * 3600));
});

test("kill switch stops every live call at once and nothing new starts", () => {
  const w = new World({ seed: 4 });
  w.step(2 * 3600);
  const live = w.live.size;
  const n = w.kill();
  assert.equal(n, live);
  assert.equal(w.live.size, 0);
  const before = w.m.calls;
  w.step(1800);
  assert.equal(w.m.calls, before);
  w.resume(); w.step(1800);
  assert.ok(w.m.calls > before);
});

test("approvals wait for a human", () => {
  const w = new World({ seed: 2 });
  w.step(6 * 3600);
  const pending = w.approvals.filter((a) => a.status === "pending");
  assert.ok(pending.length > 0);
  assert.ok(w.decide(pending[0].id, true));
  assert.equal(w.decide(pending[0].id, false), false, "a decision can't be flipped");
  w.step(400);
  assert.ok(w.audit.some((e) => e.type === "call_started" && e.kind === "chat" && e.person === pending[0].person.id && e.t > pending[0].at),
    "the customer is told the decision on WhatsApp");
});

test("a human can take over a call and be understood", () => {
  const w = new World({ seed: 8 });
  w.step(1800);
  const call = w.startInbound();
  w.takeOver(call.id);
  w.humanReply(call, "hi, I'd like to book a viewing");
  assert.equal(call.lastAct, "offer_slots");
  w.humanReply(call, "the second one please");
  assert.equal(call.lastAct, "confirm_booking");
  w.humanReply(call, "please stop calling me");
  assert.equal(call.outcome, "opted_out");
  assert.ok(call.person.optedOut);
});

test("nobody can speak as the customer without taking over, and collections can't be taken over", () => {
  const w = new World({ seed: 8 });
  w.step(1800);
  const inbound = w.startInbound();
  assert.throws(() => w.humanReply(inbound, "hello"));
  const coll = [...w.live.values()].find((c) => c.kind === "collections") || w.newCall("collections", w.people.find((p) => p.invoice));
  assert.equal(w.takeOver(coll.id), null);
});

test("nlu", () => {
  assert.equal(parse("Don't call me again").intent, "stop");
  assert.equal(parse("I'm driving, call me later").intent, "later");
  assert.equal(parse("how much is it?").intent, "ask_price");
  assert.equal(parse("around 1.5 million").slots.budget, 1_500_000);
  assert.equal(parse("4pm works", { awaiting: "slots" }).slots.hour, 16);
  assert.equal(parse("it's 4821", { awaiting: "verify" }).slots.last4, "4821");
  assert.equal(parse("مرحبا").intent, "arabic");
});
