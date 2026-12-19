// Speech. Two options:
//  1. Natural voices: paste an OpenAI API key (kept in this tab's memory only, never stored or sent anywhere else).
//  2. Free: the best voice the browser has. Google and "Natural"/"Premium" voices sound far less robotic than the defaults.
import { speak as speakCore, hush, canSpeak as canSpeakCore, setKey, hasKey } from "./voice_core.js";
export { setKey, hasKey };

const FEMALE = new Set(["Aisha", "Priya", "Fatima", "Layla", "Sofia", "Mariam", "Elena", "Noor", "Zara", "Grace", "Meera", "Hind",
  "Amira", "Salma", "Nadia", "Sara", "Hala", "Rania"]);
export const canSpeak = canSpeakCore;
export const stopSpeaking = hush;
export const canListen = () => "webkitSpeechRecognition" in window || "SpeechRecognition" in window;

export function speak(text, { who, lang, agentName }) {
  if (lang === "ar") {
    // Arabic lines: the browser's Arabic voice, if it has one
    return new Promise((res) => {
      if (!("speechSynthesis" in window)) return res();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "ar-AE";
      const v = speechSynthesis.getVoices().find((x) => x.lang.startsWith("ar"));
      if (v) u.voice = v;
      u.onend = u.onerror = res;
      speechSynthesis.speak(u);
    });
  }
  const gender = FEMALE.has(agentName) ? "f" : "m";
  const style = who === "agent" ? "A friendly, professional call centre agent in Dubai." : "A customer on the phone, casual and natural.";
  // agents and customers get different voices even when both are women or both are men
  const voice = who === "agent" ? gender : gender === "f" ? "f2" : "m2";
  return speakCore(text.replace(/AED ([\d.]+) million/g, "$1 million dirhams").replace(/AED ([\d,]+)/g, "$1 dirhams"), voice, style);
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
