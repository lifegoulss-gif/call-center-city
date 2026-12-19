// Understands what a human types or says when they take over a call as the customer.
// Rule-based on purpose: it is instant, explainable, and the same in every browser.

const RX = {
  stop: /\b(stop|don'?t call|do not call|remove me|unsubscribe|leave me alone|take me off|never call)\b/i,
  wrong: /\b(wrong number|who is this|didn'?t (enquire|inquire|ask)|not me)\b/i,
  arabic: /(مرحبا|السلام|عربي|arabic|بالعربي|نعم|لا شكرا)/i,
  angry: /\b(ridiculous|scam|useless|annoying|angry|fed up|waste of (my )?time|stupid|terrible)\b/i,
  dispute: /\b(dispute|already paid|not my (bill|invoice)|wrong amount|incorrect|overcharged)\b/i,
  hardship: /\b(can'?t (afford|pay)|lost my job|tight|struggling|hardship|not able to pay|installments?|payment plan|split)\b/i,
  pay: /\b(pay (it )?(now|today)|send (me )?(the |a )?link|i'?ll pay|pay in full|settle)\b/i,
  later: /\b(busy|later|call (me )?back|another time|not now|in a meeting|driving)\b/i,
  price: /\b(price|cost|how much|expensive|discount|cheaper|too much|deal|best price|negotiate)\b/i,
  book: /\b(view(ing)?|visit|see (it|the)|book|appointment|tour|come (in|by)|meet)\b/i,
  reschedule: /\b(reschedule|move (my|the)|change (my|the) (time|booking))\b/i,
  bye: /\b(bye|goodbye|that'?s all|thanks,? bye|have a good)\b/i,
  no: /^\s*(no|nope|nah|not really|not interested)\b/i,
  yes: /^\s*(yes|yeah|yep|sure|ok(ay)?|sounds good|perfect|great|go ahead|that works|please)\b/i,
};

const ORDINAL = { first: 0, "1st": 0, one: 0, second: 1, "2nd": 1, two: 1, other: 1, later: 1, earlier: 0 };

export function parse(text, ctx = {}) {
  const t = text.trim();
  const out = { text: t, intent: "question", slots: {} };
  const digits = t.match(/\b(\d{4})\b/);
  if (ctx.awaiting === "verify" && digits) return { ...out, intent: "verify", slots: { last4: digits[1] } };
  if (ctx.awaiting === "slots") {
    for (const [w, i] of Object.entries(ORDINAL)) if (new RegExp(`\\b${w}\\b`, "i").test(t)) return { ...out, intent: "pick_slot", slots: { index: i } };
    const hour = t.match(/\b(\d{1,2})(?::\d{2})?\s*(am|pm)?\b/i);
    if (hour && !digits) return { ...out, intent: "pick_slot", slots: { hour: +hour[1] + (/pm/i.test(hour[2] || "") && +hour[1] < 12 ? 12 : 0) } };
    if (/\b(none|neither|another|different|other (day|time)s?)\b/i.test(t)) return { ...out, intent: "other_slots" };
  }
  for (const k of ["stop", "wrong", "arabic", "angry", "dispute", "hardship", "pay", "reschedule", "later", "price", "book", "bye", "no", "yes"]) {
    if (RX[k].test(t)) {
      const intent = { pay: "pay_now", price: "ask_price", book: "book_request", wrong: "wrong_number" }[k] || k;
      return { ...out, intent };
    }
  }
  const budget = t.match(/(\d+(?:\.\d+)?)\s*(m|mil|million|k)\b/i);
  if (budget) {
    const n = +budget[1] * (/k/i.test(budget[2]) ? 1e3 : 1e6);
    return { ...out, intent: "budget", slots: { budget: n } };
  }
  if (/\b(month|year|asap|soon|weeks?|now)\b/i.test(t)) return { ...out, intent: "timeline", slots: { timeline: t } };
  return out;
}
