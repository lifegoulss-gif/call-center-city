// Browser speech: hear both sides of a call in different voices, and talk back as the customer.
// Uses the Web Speech API, so it needs no keys and no server; quality depends on the visitor's browser.

const FEMALE = new Set(["Aisha", "Priya", "Fatima", "Layla", "Sofia", "Mariam", "Elena", "Noor", "Zara", "Grace", "Meera", "Hind",
  "Amira", "Salma", "Nadia", "Sara", "Hala", "Rania"]);

let voices = [];
const load = () => { voices = speechSynthesis.getVoices(); };
if ("speechSynthesis" in window) { load(); speechSynthesis.onvoiceschanged = load; }

function pickVoice(name, lang, avoid) {
  if (lang === "ar") return voices.find((v) => v.lang.startsWith("ar")) || null;
  const en = voices.filter((v) => v.lang.startsWith("en") && v !== avoid);
  const fem = FEMALE.has(name);
  const byHint = en.filter((v) => (fem ? /female|samantha|victoria|karen|moira|tessa|zira|aria|jenny|google uk english female|serena|fiona/i
    : /male|daniel|alex|fred|david|guy|ryan|google uk english male|arthur|oliver|rishi/i).test(v.name) && !(fem ? /\bmale/i : /female/i).test(v.name));
  return byHint[0] || en[fem ? 0 : Math.min(1, en.length - 1)] || null;
}

export const canSpeak = () => "speechSynthesis" in window;
export const canListen = () => "webkitSpeechRecognition" in window || "SpeechRecognition" in window;

const cache = new Map();
export function speak(text, { who, lang, agentName }) {
  return new Promise((resolve) => {
    if (!canSpeak()) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    const key = `${who}:${agentName}:${lang || "en"}`;
    if (!cache.has(key)) cache.set(key, pickVoice(agentName, lang, who === "customer" ? cache.get(`agent:${agentName}:en`) : null));
    const v = cache.get(key);
    if (v) { u.voice = v; u.lang = v.lang; } else if (lang === "ar") u.lang = "ar-AE";
    u.rate = who === "agent" ? 1.04 : 1.0;
    u.pitch = who === "agent" ? 1.05 : 0.95;
    u.onend = u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}
export function stopSpeaking() { if (canSpeak()) speechSynthesis.cancel(); }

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
