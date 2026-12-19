// Speech. Two options:
//  1. Natural voices: paste an OpenAI API key (kept in this tab's memory only, never stored or sent anywhere else).
//  2. Free: the best voice the browser has. Google and "Natural"/"Premium" voices sound far less robotic than the defaults.
let voices = [];
const load = () => { voices = speechSynthesis.getVoices(); };
if ("speechSynthesis" in window) { load(); speechSynthesis.onvoiceschanged = load; }
let apiKey = null;
let current = null;
export const setKey = (k) => { apiKey = k?.trim() || null; };
export const hasKey = () => !!apiKey;
export const canSpeak = () => "speechSynthesis" in window || !!apiKey;

const RANK = [/natural/i, /neural/i, /premium|enhanced/i, /google uk english/i, /google us english/i, /siri/i, /google/i];
function best(gender, avoid = null) {
  const en = voices.filter((v) => /^en[-_](GB|US|AU|IE|IN)/i.test(v.lang) && v !== avoid);
  const fem = /female|samantha|victoria|karen|moira|tessa|zira|aria|jenny|serena|fiona|libby|sonia|natasha|emma|ava|allison|susan/i;
  const male = /\bmale|daniel|alex|fred|david|guy|ryan|arthur|oliver|rishi|thomas|william|christopher|eric|brian|andrew/i;
  const g = en.filter((v) => (gender === "f" ? fem.test(v.name) && !/\bmale\b/i.test(v.name) : male.test(v.name) && !/female/i.test(v.name)));
  const score = (v) => { const i = RANK.findIndex((r) => r.test(v.name)); return i < 0 ? 99 : i; };
  return [...(g.length ? g : en)].sort((a, b) => score(a) - score(b))[0] || null;
}

const OPENAI = { f: "nova", m: "onyx", f2: "shimmer", m2: "echo" };

/** gender: "f" | "m"; style: a hint for the natural voice ("warm, confident property buyer") */
async function say(text, gender, style = "") {
  if (apiKey) {
    try {
      const r = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: "gpt-4o-mini-tts", voice: OPENAI[gender] || "alloy", input: text,
          instructions: `Speak naturally, like a real person in a conversation, not a narrator. ${style}` }),
      });
      if (!r.ok) throw new Error(await r.text());
      const url = URL.createObjectURL(await r.blob());
      await new Promise((res) => { current = new Audio(url); current.onended = current.onerror = res; current.play().catch(res); });
      return;
    } catch (e) { console.warn("Natural voice failed, using the browser voice:", e.message); }
  }
  if (!("speechSynthesis" in window)) return;
  const v = gender.length > 1 ? best(gender[0], best(gender[0])) : best(gender);
  // speak sentence by sentence: browser voices sound more natural in short phrases, with a breath between
  for (const s of text.match(/[^.!?]+[.!?]*/g) || [text]) {
    await new Promise((res) => {
      const u = new SpeechSynthesisUtterance(s.trim());
      if (v) { u.voice = v; u.lang = v.lang; }
      u.rate = 1.0; u.pitch = 1.0;
      u.onend = u.onerror = res;
      speechSynthesis.speak(u);
    });
    await new Promise((r) => setTimeout(r, 140));
  }
}
export function hush() { if ("speechSynthesis" in window) speechSynthesis.cancel(); if (current) { current.pause(); current = null; } }

const FEMALE = new Set(["Aisha", "Priya", "Fatima", "Layla", "Sofia", "Mariam", "Elena", "Noor", "Zara", "Grace", "Meera", "Hind",
  "Amira", "Salma", "Nadia", "Sara", "Hala", "Rania"]);
export const canListen = () => "webkitSpeechRecognition" in window || "SpeechRecognition" in window;
export const stopSpeaking = hush;
/** Call Center City API: who is "agent" or "customer"; agents and customers get different voices. */
export function speak(text, { who, lang, agentName }) {
  const spoken = text.replace(/AED ([\d.]+) million/g, "$1 million dirhams").replace(/AED ([\d,]+)/g, "$1 dirhams");
  if (lang === "ar" && "speechSynthesis" in window) {
    return new Promise((res) => { const u = new SpeechSynthesisUtterance(text); u.lang = "ar-AE"; const v = voices.find((x) => x.lang.startsWith("ar")); if (v) u.voice = v; u.onend = u.onerror = res; speechSynthesis.speak(u); });
  }
  const g = FEMALE.has(agentName) ? "f" : "m";
  return say(spoken, who === "customer" ? (g === "f" ? "f2" : "m2") : g,
    who === "agent" ? "A friendly, professional call-centre agent in Dubai." : "A customer on the phone, casual and natural.");
}
export function listenOnce(onText, onEnd) {
  const R = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!R) return null;
  const rec = new R();
  rec.lang = "en-US";
  rec.interimResults = false;
  rec.onresult = (e) => onText(e.results[0][0].transcript);
  rec.onend = onEnd;
  rec.onerror = onEnd;
  rec.start();
  return rec;
}
