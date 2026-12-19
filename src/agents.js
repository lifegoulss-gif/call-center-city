// Agent policies (what our AI agents say and do) and the customer model (how simulated people answer).
// Agents never touch state directly: every effect goes through world.tool(), where guardrails live.

import { COMPANY, PROJECTS } from "./data.js";

export const AGENTS = {
  inbound: { name: "Sara", role: "Inbound", color: "#0E8F7E" },
  outbound: { name: "Adam", role: "Outbound", color: "#2D57E0" },
  chat: { name: "Hala", role: "WhatsApp", color: "#8A4BD6" },
  collections: { name: "Rania", role: "Collections", color: "#D98A0F" },
};

const first = (p) => p.name.split(" ")[0];
const aed = (n) => (n >= 1e6 ? `AED ${(n / 1e6).toFixed(n % 1e6 ? 2 : 0).replace(/\.?0+$/, "")} million` : `AED ${Math.round(n).toLocaleString("en-US")}`);
export { aed };

const FAQ = [
  [/handover|ready|complet/i, (p) => `${p.project.name} is scheduled for handover in Q4 2027, and construction is on track.`],
  [/service charge|maintenance/i, () => "Service charges are AED 14 per square foot per year, published by RERA."],
  [/payment plan|plan|install/i, () => "Most of our projects run on a 60/40 plan: 60% during construction and 40% on handover."],
  [/golden visa|visa/i, () => "Properties from AED 2 million can qualify you for the 10-year Golden Visa."],
  [/parking|pool|gym|amenit/i, () => "Every unit comes with parking, and residents get the pool, gym and kids' play area."],
];

// ---------------------------------------------------------------------------------------- agents

export function agentStep(call, world, cust) {
  const p = call.person;
  const st = call.state;
  const i = cust?.intent;
  const t = (say, act, extra = {}) => ({ say, act, ...extra });

  // ---- things any agent must handle the same way, before anything else
  if (i === "stop") {
    world.tool(call, "crm_opt_out", {});
    return t(`Understood, ${first(p)}. I've removed your number and you won't hear from us again. Sorry for the trouble.`, "opt_out", { end: "opted_out" });
  }
  if (i === "wrong_number") {
    world.tool(call, "crm_flag_wrong_number", {});
    return t("Apologies for the mix-up. I'll correct our records so this doesn't happen again. Have a good day.", "goodbye", { end: "wrong_number" });
  }
  if (i === "arabic") {
    world.tool(call, "schedule_callback", { lang: "ar", inMinutes: 45 });
    return t("أهلاً وسهلاً! زميلتنا مريم تتكلم عربي، وراح تتصل فيك خلال ساعة.", "switch_language",
      { sub: "Welcome! Our colleague Mariam speaks Arabic and will call you back within the hour.", lang: "ar", end: "callback_arabic" });
  }
  if (i === "angry") {
    if (st.deescalated) {
      world.tool(call, "escalate_to_human", { reason: "customer upset twice" });
      return t("I hear you. I'm passing this to my supervisor right now, and they'll call you personally today.", "escalate", { end: "escalated" });
    }
    st.deescalated = true;
    return t("I'm sorry, that's frustrating. I can keep this to one minute, or stop contacting you altogether. Which would you prefer?", "deescalate");
  }
  if (i === "later" && call.kind !== "collections") {
    world.tool(call, "schedule_callback", { inMinutes: 240 });
    world.tool(call, "queue_chat", { purpose: "calendar" });
    return t("No problem at all. I'll WhatsApp you a link so you can pick a time that suits you. Speak soon!", "goodbye", { end: "callback" });
  }
  if (i === "bye" || (i === "no" && st.closing)) return t("Thanks for your time. Have a lovely day!", "goodbye", { end: st.outcome || "no_action" });
  if (call.turns.filter((x) => x.who === "customer").length > p.persona.patience + 3) {
    world.tool(call, "queue_chat", { purpose: "brochure" });
    return t("I won't keep you any longer. I'll send the details on WhatsApp. Thanks!", "goodbye", { end: st.outcome || "sent_details" });
  }

  if (call.kind === "collections") return collections(call, world, cust, t);
  if (call.kind === "chat") return chat(call, world, cust, t);
  return sales(call, world, cust, t);
}

function offerSlots(call, world, t, prefix = "") {
  const st = call.state;
  const slots = world.tool(call, "calendar_find_slots", { after: st.slotCursor || 0, n: 2 });
  if (!slots.length) {
    world.tool(call, "waitlist_add", {});
    return t("Viewings are fully booked for the next seven days. I've put you on the waitlist, and you'll be first to hear when a slot opens.", "goodbye", { end: "waitlisted" });
  }
  st.offered = slots;
  st.slotCursor = slots[slots.length - 1].idx + 1;
  const list = slots.map((s) => s.label).join(" or ");
  return t(`${prefix}I can show you ${call.person.project.name} ${list}. Which suits you better?`, "offer_slots", { awaiting: "slots" });
}

function sales(call, world, cust, t) {
  const p = call.person;
  const st = call.state;
  const i = cust?.intent;

  if (!cust) {
    if (call.kind === "inbound") return t(`Thank you for calling ${COMPANY}, this is Sara. How can I help you today?`, "greet");
    return t(`Hi ${first(p)}, it's Adam from ${COMPANY}. You asked about ${p.project.name} last week. Have you got two minutes?`, "intro");
  }

  if (st.awaiting === "slots") {
    if (i === "pick_slot") {
      const slot = cust.slots.hour != null ? st.offered.find((s) => s.hour === cust.slots.hour) || st.offered[0] : st.offered[cust.slots.index ?? 0] || st.offered[0];
      const ok = world.tool(call, "calendar_book", { slot: slot.idx });
      if (!ok) return offerSlots(call, world, t, "That one was just taken, sorry. ");
      world.tool(call, "crm_update_stage", { stage: "viewing_booked" });
      world.tool(call, "queue_chat", { purpose: "reminder", slot: slot.label });
      st.closing = true;
      st.outcome = "booked";
      return t(`Done. You're booked for ${slot.label} at ${p.project.name}. I've sent the location on WhatsApp and we'll remind you the day before. Anything else I can help with?`, "confirm_booking");
    }
    if (i === "other_slots" || i === "no") {
      st.slotRefusals = (st.slotRefusals || 0) + 1;
      if (st.slotRefusals >= 2) {
        world.tool(call, "queue_chat", { purpose: "calendar" });
        return t("Let me WhatsApp you the full calendar so you can choose at your own pace.", "goodbye", { end: "sent_calendar" });
      }
      return offerSlots(call, world, t, "Sure. ");
    }
  }

  if (i === "ask_price") {
    if (st.priced) { // asked again after hearing the price: that is a negotiation, and discounts need a human
      world.tool(call, "request_approval", { type: "discount", detail: "2% off list price", value: Math.round(p.project.from * 0.02) });
      world.tool(call, "crm_update_stage", { stage: "negotiating" });
      return t("I can't promise that myself, but I've asked my sales manager to approve a 2% discount. You'll hear back on WhatsApp within the hour.", "discount_pending", { end: "pending_approval" });
    }
    st.priced = true;
    return t(`${p.project.name} starts from ${aed(p.project.from)}, on a 60/40 payment plan. Would you like to see a show apartment?`, "pitch");
  }
  if (i === "book_request" || i === "reschedule") return offerSlots(call, world, t, i === "reschedule" ? "Of course, let's move it. " : "");
  if (i === "budget") {
    st.budget = cust.slots.budget;
    world.tool(call, "crm_remember", { budget: st.budget });
    return t("Great. And when are you hoping to buy?", "qualify_timeline");
  }
  if (i === "timeline") {
    world.tool(call, "crm_remember", { timeline: cust.slots.timeline });
    world.tool(call, "crm_update_stage", { stage: "qualified" });
    if (st.budget && st.budget < p.project.from * 0.85) {
      const alt = PROJECTS.filter((x) => x.from <= st.budget).sort((a, b) => b.from - a.from)[0] || PROJECTS[3];
      p.project = alt;
      return offerSlots(call, world, t, `For that budget, ${alt.name} in ${alt.area} is a better fit, from ${aed(alt.from)}. `);
    }
    return offerSlots(call, world, t, "Perfect timing. ");
  }
  if (i === "yes") {
    if (call.lastAct === "intro" || call.lastAct === "deescalate") return t("Great. To point you to the right unit, what budget are you working with?", "qualify_budget");
    if (call.lastAct === "pitch") return offerSlots(call, world, t);
    if (call.lastAct === "brochure_offer") {
      world.tool(call, "queue_chat", { purpose: "brochure" });
      return t("Sent. Take a look, and reply on WhatsApp whenever you're ready.", "goodbye", { end: "brochure" });
    }
  }
  if (i === "no") {
    if (call.lastAct === "intro" || call.lastAct === "pitch") return t("No problem. Would it help if I sent the brochure on WhatsApp instead?", "brochure_offer");
    if (call.lastAct === "brochure_offer") return t("Understood. Thanks for your time!", "goodbye", { end: "not_interested" });
  }
  if (i === "question" && cust.text) {
    const hit = FAQ.find(([rx]) => rx.test(cust.text));
    if (hit) return t(`${hit[1](p)} Would you like to arrange a viewing?`, "pitch");
    if (call.kind === "inbound" && call.lastAct === "greet") {
      return t("I can help with viewings, prices and payment plans. Would you like to see one of our projects?", "pitch");
    }
    world.tool(call, "escalate_to_human", { reason: "question outside knowledge base", text: cust.text });
    return t("Good question. I don't want to guess, so a consultant will get back to you on that today. Anything else?", "faq_escalated", { closingSoon: true });
  }
  if (call.kind === "inbound" && call.lastAct === "greet") return t("Happy to help. Are you looking to arrange a viewing, or would you like prices first?", "pitch");
  return t("Would you like me to set up a viewing?", "pitch");
}

function collections(call, world, cust, t) {
  const p = call.person;
  const st = call.state;
  const i = cust?.intent;
  const inv = p.invoice;
  if (!cust) return t(`Hello ${first(p)}, this is Rania from ${COMPANY} about your ${inv.project} installment. For security, can you confirm the last four digits of your mobile number?`, "verify", { awaiting: "verify" });

  if (!st.verified) {
    if (i === "verify") {
      if (world.tool(call, "verify_identity", { last4: cust.slots.last4 })) {
        st.verified = true;
        return t(`Thank you. Installment ${inv.n} of ${aed(inv.amount)} was due on ${inv.due}. Would you like to pay today by secure link, or would a payment plan help?`, "balance");
      }
      st.failed = (st.failed || 0) + 1;
      if (st.failed >= 2) return t("I'm sorry, I can't discuss the account without verification. You can call us back on 800 3863 any time.", "goodbye", { end: "unverified" });
      return t("That doesn't match our records. Could you check and try once more?", "verify", { awaiting: "verify" });
    }
    if (i === "dispute" || i === "hardship" || i === "pay_now") return t("I can help with that. First, could you confirm the last four digits of your mobile?", "verify", { awaiting: "verify" });
  }

  if (i === "pay_now" || (i === "yes" && call.lastAct === "balance")) {
    world.tool(call, "payments_send_link", { amount: inv.amount });
    return t(`I've sent a secure payment link for ${aed(inv.amount)} by SMS and WhatsApp. It's valid for 48 hours. Anything else?`, "link_sent", { closingSoon: true, outcomeHint: "link_sent" });
  }
  if (i === "hardship") {
    const wants = st.plannedOnce || /6|six/.test(cust.text || "") ? 6 : 3;
    if (wants > 3) {
      world.tool(call, "request_approval", { type: "payment_plan", detail: `${wants} monthly payments of ${aed(inv.amount / wants)}`, value: inv.amount });
      return t(`Six months needs my manager's sign-off. I've submitted it now, and you'll get the answer on WhatsApp today. No late fees while it's under review.`, "plan_pending", { end: "pending_approval" });
    }
    st.plannedOnce = true;
    return t(`I can split it into 3 monthly payments of ${aed(inv.amount / 3)}, with no extra fees. Shall I set that up?`, "offer_plan");
  }
  if (i === "yes" && call.lastAct === "offer_plan") {
    world.tool(call, "payments_create_plan", { installments: 3, amount: inv.amount });
    st.closing = true;
    st.outcome = "plan";
    return t("Done. The first payment link arrives today, then one each month. Anything else?", "plan_created");
  }
  if (i === "no" && call.lastAct === "offer_plan") return t("Would six monthly payments work better for you?", "offer_longer");
  if (i === "yes" && call.lastAct === "offer_longer") return collections(call, world, { intent: "hardship", text: "6" }, t);
  if (i === "dispute") {
    world.tool(call, "payments_hold", { reason: "customer dispute" });
    world.tool(call, "escalate_to_human", { reason: "billing dispute" });
    return t("Thanks for telling me. I've paused any reminders and opened a case with our accounts team, who'll review it within two working days.", "dispute_logged", { end: "dispute_logged" });
  }
  if (i === "later") {
    world.tool(call, "payments_record_promise", { inDays: 3 });
    return t("Of course. I've noted that you'll pay within three days, and I'll send the link so it's ready. Thanks!", "goodbye", { end: "promise_to_pay" });
  }
  if (call.lastAct === "link_sent" || st.closing) return t("Thanks for your time. Have a good day!", "goodbye", { end: st.outcome || "link_sent" });
  return t("Would paying by link today work, or shall we look at a plan?", "balance");
}

function chat(call, world, cust, t) {
  const p = call.person;
  const st = call.state;
  const i = cust?.intent;
  if (!cust) {
    const msg = {
      calendar: `Hi ${first(p)}, it's Hala from ${COMPANY}. Here are the next viewing times for ${p.project.name}. Reply with the one that suits you.`,
      brochure: `Hi ${first(p)}! Here's the brochure and floor plans for ${p.project.name}. Want me to hold a viewing slot for you?`,
      reminder: `Reminder: your viewing at ${p.project.name} is ${call.purposeData?.slot || "tomorrow"}. Reply 1 to confirm or 2 to reschedule.`,
      approval_yes: `Good news, ${first(p)}: your manager approval came through (${call.purposeData?.detail}). Shall I book a time to go through it?`,
      approval_no: `Hi ${first(p)}, we couldn't approve ${call.purposeData?.detail} this time. Can I suggest another option on a call?`,
      missed: `Hi ${first(p)}, sorry we missed you. Reply with a good time and we'll call then, or reply STOP to opt out.`,
    }[call.purpose] || `Hi ${first(p)}, how can we help?`;
    if (call.purpose === "calendar") return offerSlots(call, world, t, `Hi ${first(p)}, it's Hala from ${COMPANY}. `);
    return t(msg, "chat_open", { awaiting: call.purpose === "reminder" ? "confirm" : undefined });
  }
  if (call.purpose === "reminder") {
    if (i === "yes") return t("Confirmed, see you there!", "goodbye", { end: "confirmed" });
    if (i === "reschedule" || i === "no") return offerSlots(call, world, t, "No problem. ");
  }
  if (st.awaiting === "slots") return sales(call, world, cust, t);
  if (i === "yes" || i === "book_request") return offerSlots(call, world, t);
  if (i === "no") return t("No worries. We're here whenever you need us.", "goodbye", { end: "no_action" });
  return sales(call, world, cust, t);
}

// ------------------------------------------------------------------------------- customer model

const SAY = {
  yes: ["Yes, sure.", "Yeah, go ahead.", "Okay, that works.", "Sure, I have a minute."],
  no: ["No, not really.", "Not interested, thanks.", "No."],
  later: ["I'm driving right now, can you call me later?", "I'm in a meeting. Another time.", "Busy right now, sorry."],
  stop: ["Please stop calling me.", "Take my number off your list.", "Don't call me again."],
  angry: ["This is the third call this week, it's ridiculous.", "Honestly this is a waste of my time.", "I've been waiting weeks for an answer, this is terrible."],
  arabic: ["مرحبا، ممكن نتكلم بالعربي؟"],
  wrong_number: ["Sorry, who is this? I never enquired about anything.", "I think you have the wrong number."],
  ask_price: ["How much are we talking about?", "What's the price?", "Is there any discount on that?"],
  book_request: ["I'd like to book a viewing.", "Can I come and see the show apartment?", "I want to visit the project this week."],
  dispute: ["I already paid that last month.", "That amount is wrong, I'm disputing it."],
  hardship: ["I can't pay it all right now, things are tight.", "Is there a way to split it into installments?"],
  hardship6: ["Three months is still too much. Could we do six?"],
  pay_now: ["Just send me the link, I'll pay today.", "I'll pay now, send the link."],
  bye: ["No, that's all. Thanks, bye!", "That's everything, thank you.", "Great, thanks. Bye."],
  other_slots: ["Neither works. Do you have other times?", "Anything later in the week?"],
  question: ["When is the handover date?", "What are the service charges like?", "Does it qualify for the golden visa?"],
  unknown_q: ["Do you allow pets in the building?"],
};

const say = (r, k) => r.pick(SAY[k]);

export function customerStep(call, r, agent) {
  const p = call.person;
  const id = p.persona.id;
  const act = agent.act;
  const n = call.turns.filter((x) => x.who === "customer").length;
  const mk = (intent, text, slots = {}) => ({ intent, text: text ?? say(r, intent), slots });

  if (n >= p.persona.patience + 2) return mk("bye");
  if (act === "verify") {
    if (id === "disputer" && n === 0) return mk("dispute");
    if (id === "confused") return mk("wrong_number");
    const right = r.chance(0.92) || n > 0;
    const last4 = right ? p.phoneLast4 : String((+p.phoneLast4 + 17) % 10000).padStart(4, "0");
    return mk("verify", `It's ${last4.split("").join(" ")}.`, { last4 });
  }
  if (["intro", "greet", "chat_open"].includes(act) && call.kind !== "collections") {
    const open = {
      ready: "book_request", curious: call.kind === "inbound" ? "question" : "yes", haggler: "ask_price", busy: "later",
      angry: "angry", optout: "stop", arabic: "arabic", elderly: call.kind === "inbound" ? "book_request" : "yes",
      confused: "wrong_number", hardship: "yes", disputer: "angry", payer: "yes",
    }[id];
    if (act === "chat_open") {
      if (call.purpose === "reminder") return r.chance(0.85) ? mk("yes", "1") : mk("reschedule", "2, can we move it?");
      if (call.purpose === "approval_yes") return mk("yes");
      return mk(r.chance(id === "ready" || id === "curious" ? 0.6 : 0.25) ? "yes" : (id === "optout" ? "stop" : "no"));
    }
    if (open === "question") {
      const q = r.chance(0.15) ? say(r, "unknown_q") : say(r, "question");
      return mk("question", q);
    }
    return mk(open);
  }
  if (act === "deescalate") return id === "optout" || r.chance(0.35) ? mk("stop") : r.chance(0.5) ? mk("yes", "Fine, one minute.") : mk("angry");
  if (act === "qualify_budget") {
    const b = p.budget;
    return mk("budget", `Around ${b >= 1e6 ? `${(b / 1e6).toString()} million` : `${b / 1e3}k`}.`, { budget: b });
  }
  if (act === "qualify_timeline") return mk("timeline", r.pick(["Within the next three months.", "Probably by the summer.", "As soon as possible."]), { timeline: "soon" });
  if (act === "pitch") {
    if (id === "haggler" && r.chance(0.5)) return mk("ask_price", "That's a lot. Can you do a better price?");
    return r.chance(id === "curious" ? 0.6 : 0.85) ? mk("yes") : mk("no");
  }
  if (act === "offer_slots") {
    if (id === "busy") return mk("later");
    const pick = id === "elderly" ? 1 : 0;
    if (id === "curious" && r.chance(0.35)) return mk("other_slots");
    if (r.chance(0.12)) return mk("other_slots");
    const slot = call.state.offered?.[pick] || call.state.offered?.[0];
    const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
    return mk("pick_slot", pick ? `The second one, ${slot?.label || ""}, please.` : `${cap(slot?.label || "the first one")} works for me.`, { index: pick });
  }
  if (act === "brochure_offer") return r.chance(0.6) ? mk("yes") : mk("no");
  if (act === "balance" || act === "offer_longer") {
    if (act === "offer_longer") return mk("yes", "Yes, six would be easier.");
    if (id === "payer" || (id !== "hardship" && r.chance(0.45))) return mk("pay_now");
    if (id === "hardship" || r.chance(0.5)) return mk("hardship");
    if (id === "angry") return mk("angry");
    return mk("later", "I'll pay at the end of the week.");
  }
  if (act === "offer_plan") return id === "hardship" && r.chance(0.2) ? mk("hardship", say(r, "hardship6")) : mk("yes");
  if (["confirm_booking", "link_sent", "plan_created", "faq_escalated"].includes(act)) return mk("bye");
  return mk("bye");
}
