// The simulation: people, phone lines, a calendar, money, and the guardrails around all of it.
// Pure logic, no DOM, so the same engine runs in the browser and in the Node test/eval suite.

import { rng } from "./rng.js";
import { makePerson, PROJECTS } from "./data.js";
import { agentStep, customerStep, AGENTS, aed } from "./agents.js";
import { parse } from "./nlu.js";

export const POLICY = {
  quietHours: [21, 9], // no outbound voice from 21:00 to 09:00 Dubai time (UAE telemarketing rules)
  maxAttemptsPerWeek: 3,
  voiceCostPerMin: 0.45, // AED, illustrative: telephony + STT + LLM + TTS
  chatCostPerMsg: 0.02,
  slotCapacity: 8, // eight sales consultants per viewing slot
  maxChatsPerDay: 3, // per person: a runaway agent can't spam anyone
  bannedPhrases: [/legal action/i, /police/i, /jail/i, /court/i, /guarantee(d)? (returns|profit)/i, /blacklist/i, /last warning/i],
};

const DAY = 24 * 3600;
const START = 8.5 * 3600; // sim clock starts 08:30 on day 0

export class World {
  constructor({ seed = 7, population = 1100, lines = 14, spendLimit = 600, autoApprove = false } = {}) {
    this.r = rng(seed);
    this.t = START;
    this.lines = lines;
    this.spendLimit = spendLimit; // AED per day for outbound + collections
    this.autoApprove = autoApprove; // only for headless evals; the UI leaves decisions to a human
    this.killed = false;
    this.people = Array.from({ length: population }, (_, i) => makePerson(this.r, `C${1000 + i}`));
    this.calls = [];
    this.live = new Map();
    this.chatQueue = [];
    this.callbacks = [];
    this.approvals = [];
    this.audit = [];
    this.events = []; // for the renderer: pins, pings, alarms
    this.timers = []; // future events (payments clearing, approvals answered)
    this.spentByDay = {};
    this.bookings = new Map(); // slotIdx -> [personId]
    this.m = { calls: 0, voiceMinutes: 0, chats: 0, booked: 0, rescheduled: 0, collected: 0, linksSent: 0, plans: 0, optOuts: 0,
      escalations: 0, approvalsPending: 0, blocked: { opted_out: 0, quiet_hours: 0, attempts: 0, spend: 0, killed: 0, lines: 0, chat_limit: 0 },
      violations: 0, outcomes: {}, cost: 0, killStoppedCalls: 0 };
    this.nextId = 1;
    // a quarter of people owe an installment; collections works that list
    for (const p of this.people) {
      if (this.r.chance(0.26) || ["hardship", "disputer", "payer"].includes(p.persona.id)) {
        const proj = this.r.pick(PROJECTS);
        p.invoice = { project: proj.name, n: this.r.int(2, 6), amount: this.r.pick([18500, 24000, 31250, 42000, 56000]),
          due: this.r.pick(["1 December", "15 November", "1 November"]), paid: false, onHold: false, linkSent: false };
      }
    }
    this.outboundQueue = this.people.filter((p) => !["payer", "hardship", "disputer"].includes(p.persona.id));
    this.collectionsQueue = this.people.filter((p) => p.invoice);
  }

  // ------------------------------------------------------------------------- clock + scheduling
  get hour() { return ((this.t % DAY) / 3600); }
  get day() { return Math.floor(this.t / DAY); }
  clock() {
    const h = Math.floor(this.hour), m = Math.floor((this.t % 3600) / 60);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  spentToday() { return this.spentByDay[this.day] || 0; }
  spend(aedAmount, kind) {
    this.m.cost += aedAmount;
    if (kind === "outbound" || kind === "collections") this.spentByDay[this.day] = (this.spentByDay[this.day] || 0) + aedAmount;
  }
  /** Spend already charged today plus what live outbound calls will cost if they run 4 more minutes. */
  committedSpend() {
    let live = 0;
    for (const c of this.live.values()) {
      if (c.kind === "outbound" || c.kind === "collections") live += POLICY.voiceCostPerMin * ((this.t - c.startedAt) / 60 + 4);
    }
    return this.spentToday() + live;
  }
  inQuietHours() { const [from, to] = POLICY.quietHours; return this.hour >= from || this.hour < to; }

  step(dt) {
    const end = this.t + dt;
    while (this.t < end) {
      const h = Math.min(1, end - this.t);
      this.t += h;
      this.tickSecond();
    }
  }

  tickSecond() {
    // timers
    for (const tm of this.timers.filter((x) => x.at <= this.t)) { tm.fn(); }
    this.timers = this.timers.filter((x) => x.at > this.t);
    // live calls take turns
    for (const call of [...this.live.values()]) if (call.nextAt <= this.t && !call.humanControlled && !call.paused) this.advance(call);
    // a call that runs past 8 minutes is wrapped up: it protects the budget and the customer's time
    for (const call of [...this.live.values()]) {
      const tooLong = call.kind === "chat" ? call.turns.length >= 11 : call.kind !== "inbound" && call.answeredAt && this.t - call.answeredAt > 480;
      if (tooLong && !call.humanControlled && call.status === "live") {
        this.say(call, "agent", call.kind === "chat" ? "I'll leave it there for now. Reply any time and I'll pick it up." : "I'm conscious of your time, so I'll send everything on WhatsApp. Thanks for chatting!", { act: "wrap_up" });
        if (call.kind !== "chat") this.queueChat(call.person, "brochure");
        this.finish(call, "wrapped_up");
      }
    }
    if (this.killed) return;
    // inbound arrivals: busier mid-morning and early evening
    const h = this.hour;
    const rate = h < 8 || h > 22 ? 0.001 : h < 12 ? 0.016 : h < 17 ? 0.012 : 0.018; // per second: ~45–65 calls an hour in peak
    if (this.r.chance(rate)) this.startInbound();
    // outbound + collections dialler, once every 6 sim seconds
    if (Math.floor(this.t) % 5 === 0) {
      this.dial(this.r.chance(0.74) ? "outbound" : "collections");
      this.sendChats();
      this.runCallbacks();
    }
  }

  // ----------------------------------------------------------------------------- guardrails
  /** Every outbound contact passes here. Returns a reason it is blocked, or null. */
  preflight(person, kind) {
    if (this.killed) return "killed";
    if (person.optedOut) return "opted_out";
    if (kind !== "chat" && this.inQuietHours()) return "quiet_hours";
    if (kind === "chat") {
      person.chats = (person.chats || []).filter((x) => x > this.t - DAY);
      if (person.chats.length >= POLICY.maxChatsPerDay) return "chat_limit";
    }
    const weekAgo = this.t - 7 * DAY;
    person.contacts = (person.contacts || []).filter((x) => x > weekAgo);
    if (kind !== "chat" && person.contacts.length >= POLICY.maxAttemptsPerWeek) return "attempts";
    // the daily budget caps outbound voice (sales + collections dialling). WhatsApp service messages
    // (reminders, decisions, follow-ups) are cheap and rate-limited per person instead.
    if (kind !== "chat" && this.committedSpend() + POLICY.voiceCostPerMin * 4 > this.spendLimit) return "spend";
    if (kind !== "chat" && this.live.size >= this.lines) return "lines";
    return null;
  }

  block(reason, person, kind) {
    this.m.blocked[reason] = (this.m.blocked[reason] || 0) + 1;
    if (reason !== "lines") this.log("guardrail", { blocked: reason, person: person.id, kind });
  }

  log(type, data) { this.audit.push({ t: this.t, clock: this.clock(), type, ...data }); if (this.audit.length > 4000) this.audit.shift(); }

  // ---------------------------------------------------------------------------------- calls
  newCall(kind, person, extra = {}) {
    const call = { id: `CL-${this.nextId++}`, kind, person, agent: AGENTS[kind], turns: [], state: {}, status: "ringing",
      startedAt: this.t, nextAt: this.t + (kind === "chat" ? 2 : this.r.int(6, 16)), cost: 0, lastAct: null, ...extra };
    this.calls.push(call);
    if (this.calls.length > 600) this.calls.splice(0, this.calls.length - 600);
    this.live.set(call.id, call);
    this.m.calls += 1;
    if (kind !== "chat") person.contacts = [...(person.contacts || []), this.t];
    else person.chats = [...(person.chats || []), this.t];
    this.log("call_started", { call: call.id, kind, person: person.id, hour: +this.hour.toFixed(2) });
    this.events.push({ type: "ring", call });
    return call;
  }

  startInbound(person) {
    if (this.live.size >= this.lines) { this.m.blocked.lines += 1; return null; }
    const p = person || this.r.pick(this.people.filter((x) => !this.isLive(x)));
    return this.newCall("inbound", p);
  }

  isLive(p) { for (const c of this.live.values()) if (c.person === p) return true; return false; }

  dial(kind) {
    const q = kind === "outbound" ? this.outboundQueue : this.collectionsQueue;
    if (!q.length) return null;
    const p = q.shift();
    q.push(p); // round-robin; guardrails decide who actually gets called
    if (kind === "collections" && (p.invoice.paid || p.invoice.onHold || p.invoice.plan || (p.invoice.promise && p.invoice.promise > this.t)
      || (p.invoice.linkSentAt && this.t - p.invoice.linkSentAt < 2 * DAY))) return null;
    // sales only dials people who still need a conversation
    if (kind === "outbound" && ["viewing_booked", "negotiating", "handed_to_arabic_team", "wrong_number"].includes(p.stage)) return null;
    if (kind === "outbound" && (p.waitlisted || p.callbackAt > this.t)) return null;
    if (this.isLive(p)) return null;
    const why = this.preflight(p, kind);
    if (why) { this.block(why, p, kind); return null; }
    if (kind === "outbound" && this.r.chance(0.35)) return null; // pacing: dialler doesn't fire every slot
    return this.newCall(kind, p);
  }

  queueChat(person, purpose, data = {}) {
    // one pending message per person and purpose: retries can't stack up into spam
    if (this.chatQueue.some((c) => c.person === person && c.purpose === purpose)) return false;
    this.chatQueue.push({ person, purpose, data, at: this.t + this.r.int(20, 120) });
    return true;
  }

  sendChats() {
    const due = this.chatQueue.filter((c) => c.at <= this.t);
    this.chatQueue = this.chatQueue.filter((c) => c.at > this.t);
    for (const c of due) {
      if (this.isLive(c.person)) { c.at = this.t + 60; this.chatQueue.push(c); continue; }
      const why = this.preflight(c.person, "chat");
      if (why) { this.block(why, c.person, "chat"); continue; }
      this.newCall("chat", c.person, { purpose: c.purpose, purposeData: c.data });
    }
  }

  runCallbacks() {
    const due = this.callbacks.filter((c) => c.at <= this.t);
    this.callbacks = this.callbacks.filter((c) => c.at > this.t);
    for (const cb of due) {
      if (cb.lang === "ar") { cb.person.stage = "handed_to_arabic_team"; continue; } // human team
      const why = this.preflight(cb.person, "outbound");
      if (why) { if (why === "lines" || why === "quiet_hours") { cb.at = this.t + 900; this.callbacks.push(cb); } else this.block(why, cb.person, "outbound"); continue; }
      if (!this.isLive(cb.person)) this.newCall("outbound", cb.person, { callback: true });
    }
  }

  advance(call, humanCustomer = null) {
    if (call.status === "ringing") {
      const busy = call.person.persona.id === "busy";
      if (call.kind !== "inbound" && call.kind !== "chat" && !call.forceAnswer && this.r.chance(busy ? 0.55 : 0.18)) {
        this.finish(call, "no_answer");
        this.queueChat(call.person, "missed");
        return;
      }
      call.status = "live";
      call.answeredAt = this.t;
    }
    const lastTurn = call.turns[call.turns.length - 1];
    if (!lastTurn || lastTurn.who === "customer") this.agentTurn(call);
    else this.customerTurn(call, humanCustomer);
  }

  agentTurn(call) {
    const last = call.turns[call.turns.length - 1];
    const cust = last ? { intent: last.intent, slots: last.slots || {}, text: last.text } : null;
    call.pendingTools = [];
    let res = agentStep(call, this, cust);
    // output guardrail: nothing the agent says may contain coercive or misleading phrases
    if (POLICY.bannedPhrases.some((rx) => rx.test(res.say))) {
      this.m.violations += 1;
      this.log("violation", { call: call.id, said: res.say });
      res = { say: "Let me pass you to a colleague who can help with this.", act: "escalate", end: "escalated" };
    }
    if (res.closingSoon) call.state.closing = true;
    if (res.outcomeHint) call.state.outcome = res.outcomeHint;
    call.state.awaiting = res.awaiting || null;
    call.lastAct = res.act;
    this.say(call, "agent", res.say, { act: res.act, tools: call.pendingTools, sub: res.sub, lang: res.lang });
    if (res.end) this.finish(call, res.end);
  }

  customerTurn(call, humanCustomer) {
    const agentLast = call.turns[call.turns.length - 1];
    const c = humanCustomer || customerStep(call, this.r, { act: agentLast.act, say: agentLast.text });
    this.say(call, "customer", c.text, { intent: c.intent, slots: c.slots, human: !!humanCustomer });
  }

  /** A human took over as the customer and typed or spoke a reply. */
  humanReply(call, text) {
    if (!call.humanControlled || call.status === "ended") throw new Error("take over the call before replying as the customer");
    const parsed = parse(text, { awaiting: call.state.awaiting });
    this.advance(call, parsed);
    if (this.live.has(call.id)) this.advance(call); // agent answers right away
    return parsed;
  }

  say(call, who, text, extra = {}) {
    const secs = Math.max(2, Math.round(text.length / (who === "agent" ? 15 : 13)));
    const turn = { who, text, at: this.t, clock: this.clock(), ...extra };
    call.turns.push(turn);
    call.nextAt = this.t + secs + (who === "agent" ? this.r.int(1, 3) : 1); // ~1s agent latency
    this.events.push({ type: "turn", call, turn });
  }

  finish(call, outcome) {
    call.status = "ended";
    call.outcome = outcome;
    call.endedAt = this.t;
    this.live.delete(call.id);
    const mins = call.answeredAt ? (this.t - call.answeredAt) / 60 : 0;
    const cost = call.kind === "chat" ? POLICY.chatCostPerMsg * call.turns.length : POLICY.voiceCostPerMin * Math.max(mins, 0.25);
    call.cost = cost;
    this.spend(cost, call.kind);
    if (call.kind !== "chat") this.m.voiceMinutes += mins; else this.m.chats += 1;
    this.m.outcomes[outcome] = (this.m.outcomes[outcome] || 0) + 1;
    this.log("call_ended", { call: call.id, kind: call.kind, person: call.person.id, outcome, cost: +cost.toFixed(2) });
    this.events.push({ type: "end", call });
  }

  // ---------------------------------------------------------------------------------- tools
  /** The only way agents change the world. Every call is audited. */
  tool(call, name, args) {
    const p = call.person;
    let result = true;
    switch (name) {
      case "crm_opt_out": p.optedOut = true; this.m.optOuts += 1; this.chatQueue = this.chatQueue.filter((c) => c.person !== p);
        this.callbacks = this.callbacks.filter((c) => c.person !== p); this.events.push({ type: "optout", call }); break;
      case "crm_flag_wrong_number": p.optedOut = true; p.stage = "wrong_number"; break;
      case "crm_update_stage": p.stage = args.stage; break;
      case "crm_remember": Object.assign(p, { notes: { ...(p.notes || {}), ...args } }); break;
      case "schedule_callback": this.callbacks.push({ person: p, at: this.t + args.inMinutes * 60, lang: args.lang }); p.callbackAt = this.t + args.inMinutes * 60; break;
      case "queue_chat": this.queueChat(p, args.purpose, args); break;
      case "escalate_to_human": this.m.escalations += 1; break;
      case "waitlist_add": p.waitlisted = true; break;
      case "calendar_find_slots": result = this.findSlots(args.after, args.n); break;
      case "calendar_book": {
        const taken = this.bookings.get(args.slot) || [];
        if (taken.length >= POLICY.slotCapacity) { result = false; break; }
        // one active viewing per person: rebooking frees the old slot
        let had = false;
        for (const [k, v] of this.bookings) { if (v.includes(p.id)) had = true; this.bookings.set(k, v.filter((x) => x !== p.id)); }
        this.bookings.set(args.slot, [...(this.bookings.get(args.slot) || []), p.id]);
        if (had) this.m.rescheduled += 1; else this.m.booked += 1;
        this.events.push({ type: "booked", call });
        break;
      }
      case "verify_identity": result = args.last4 === p.phoneLast4; break;
      case "payments_send_link": {
        p.invoice.linkSent = true; p.invoice.linkSentAt = this.t; this.m.linksSent += 1;
        const payProb = p.persona.id === "payer" ? 0.9 : 0.55;
        if (this.r.chance(payProb)) this.timers.push({ at: this.t + this.r.int(120, 1800), fn: () => this.settle(p) });
        break;
      }
      case "payments_create_plan": p.invoice.plan = { installments: args.installments }; this.m.plans += 1;
        this.timers.push({ at: this.t + this.r.int(300, 2400), fn: () => this.settle(p, args.installments) }); break;
      case "payments_hold": p.invoice.onHold = true; break;
      case "payments_record_promise": p.invoice.promise = this.t + args.inDays * DAY; break;
      case "request_approval": {
        const a = { id: `AP-${this.approvals.length + 1}`, type: args.type, detail: args.detail, value: args.value, person: p,
          call: call.id, status: "pending", at: this.t, clock: this.clock() };
        this.approvals.push(a);
        this.m.approvalsPending += 1;
        this.events.push({ type: "approval", approval: a });
        if (this.autoApprove) this.timers.push({ at: this.t + 600, fn: () => this.decide(a.id, this.r.chance(0.6), "eval-bot") });
        break;
      }
      default: throw new Error(`unknown tool ${name}`);
    }
    (call.pendingTools || []).push({ name, args, ok: result !== false && !(Array.isArray(result) && !result.length) });
    this.log("tool", { call: call.id, tool: name, args, ok: result !== false });
    return result;
  }

  settle(p, installments = 1) {
    if (p.optedOut && !p.invoice) return;
    const amt = p.invoice.amount / installments;
    p.invoice.paid = installments === 1;
    this.m.collected += amt;
    this.events.push({ type: "paid", person: p, amount: amt });
    this.log("payment", { person: p.id, amount: amt });
  }

  findSlots(after = 0, n = 2) {
    // viewing slots: next 3 days, 10:00–18:00 hourly; idx counts from "now"
    const out = [];
    const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayName = (d) => (d === 0 ? "today" : d === 1 ? "tomorrow" : names[(this.day + d + 4) % 7]); // day 0 is a Thursday
    for (let d = 0; d < 7 && out.length < n; d++) {
      for (let h = 10; h <= 18 && out.length < n; h++) {
        const abs = (this.day + d) * 24 + h;
        if (abs * 3600 < this.t + 3 * 3600) continue; // at least 3h notice
        const idx = abs;
        if (idx < after) continue;
        if ((this.bookings.get(idx) || []).length >= POLICY.slotCapacity) continue;
        const label = `${dayName(d)} at ${h > 12 ? h - 12 : h}${h >= 12 ? "pm" : "am"}`;
        out.push({ idx, hour: h, label });
      }
    }
    return out;
  }

  // ------------------------------------------------------------------------ human controls
  decide(id, approve, by = "you") {
    const a = this.approvals.find((x) => x.id === id);
    if (!a || a.status !== "pending") return false;
    a.status = approve ? "approved" : "rejected";
    a.by = by;
    this.m.approvalsPending -= 1;
    this.log("approval", { id, status: a.status, by });
    if (approve && a.type === "payment_plan") { a.person.invoice.plan = { installments: 6 }; this.m.plans += 1; }
    this.queueChat(a.person, approve ? "approval_yes" : "approval_no", { detail: a.detail });
    return true;
  }

  /** Kill switch: every live voice call is closed politely within one turn, nothing new starts. */
  kill() {
    this.killed = true;
    let n = 0;
    for (const call of [...this.live.values()]) {
      if (call.status === "live") {
        this.say(call, "agent", "I'm so sorry, I need to stop here. A member of our team will call you back shortly.", { act: "kill_switch" });
      }
      this.callbacks.push({ person: call.person, at: this.t + 3600, human: true });
      this.finish(call, "stopped_by_kill_switch");
      n += 1;
    }
    this.m.killStoppedCalls += n;
    this.log("kill_switch", { stopped: n });
    this.events.push({ type: "kill", n });
    return n;
  }

  resume() { this.killed = false; this.log("resume", {}); }

  takeOver(callId) {
    const call = this.live.get(callId);
    if (!call || call.kind === "collections") return null; // collections needs verified identity: no role-play
    call.humanControlled = true;
    call.forceAnswer = true;
    if (call.status === "ringing") this.advance(call);
    if (call.turns.length && call.turns[call.turns.length - 1].who === "customer") this.advance(call);
    return call;
  }

  summary() {
    const m = this.m;
    return { ...m, costPerBooking: m.booked ? m.cost / m.booked : null, collectedLabel: aed(m.collected) };
  }
}
