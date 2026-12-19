// The world: a fictional Dubai developer, its districts, projects and the people who call it.

export const COMPANY = "Dune & Harbour Properties";

// Laid out like the real city: the Gulf to the north-west, the coast running south-west to north-east.
export const DISTRICTS = [
  { id: "marina", name: "Dubai Marina", x: 0.05, y: 0.6, w: 0.13, h: 0.13 },
  { id: "jlt", name: "JLT", x: 0.1, y: 0.78, w: 0.12, h: 0.13 },
  { id: "barsha", name: "Al Barsha", x: 0.27, y: 0.6, w: 0.14, h: 0.16 },
  { id: "jumeirah", name: "Jumeirah", x: 0.28, y: 0.38, w: 0.16, h: 0.12 },
  { id: "downtown", name: "Downtown", x: 0.47, y: 0.47, w: 0.12, h: 0.13 },
  { id: "bbay", name: "Business Bay", x: 0.47, y: 0.27, w: 0.12, h: 0.12 },
  { id: "deira", name: "Deira", x: 0.7, y: 0.1, w: 0.11, h: 0.14 },
  { id: "creek", name: "Creek Harbour", x: 0.75, y: 0.36, w: 0.11, h: 0.13 },
  { id: "sharjah", name: "Sharjah", x: 0.87, y: 0.12, w: 0.1, h: 0.18 },
];

export const COAST = [[0, 0.54], [0.18, 0.43], [0.36, 0.3], [0.52, 0.17], [0.66, 0.07], [0.8, 0.02], [1, -0.04]];
export const CREEK = [[0.67, 0.06], [0.69, 0.18], [0.72, 0.28], [0.7, 0.4], [0.66, 0.46]];
export const ROADS = [
  [[0.03, 0.95], [0.25, 0.74], [0.45, 0.55], [0.6, 0.4], [0.68, 0.3], [0.8, 0.27], [0.98, 0.33]], // Sheikh Zayed Road
  [[0.02, 0.56], [0.2, 0.47], [0.38, 0.36], [0.55, 0.23], [0.68, 0.14]], // Jumeirah Beach Road
  [[0.2, 0.99], [0.45, 0.8], [0.66, 0.62], [0.84, 0.52], [0.99, 0.56]], // Al Khail
];

export const TOWER = { x: 0.66, y: 0.7 }; // the call centre

export const PROJECTS = [
  { id: "seafront", name: "Seafront Residences", area: "Dubai Marina", from: 1_450_000 },
  { id: "creekview", name: "Creek View Towers", area: "Creek Harbour", from: 1_150_000 },
  { id: "parkline", name: "Parkline Villas", area: "Al Barsha", from: 3_200_000 },
  { id: "bayside", name: "Bayside Lofts", area: "Business Bay", from: 980_000 },
];

const FIRST = ["Aisha", "Omar", "Priya", "Daniel", "Fatima", "Rahul", "Layla", "Hassan", "Sofia", "Yusuf",
  "Mariam", "Arjun", "Elena", "Khalid", "Noor", "Chen", "Zara", "Tariq", "Grace", "Ibrahim", "Meera",
  "Lucas", "Hind", "Vikram", "Amira", "Joseph", "Salma", "Ravi", "Nadia", "Faisal"];
const LAST = ["Al Mansoori", "Khan", "Sharma", "Okafor", "Haddad", "Fernandes", "Rahman", "Petrov", "Nair",
  "Saleh", "Kapoor", "Mendes", "Al Hashimi", "Wong", "Iyer", "Abbas", "Silva", "Qureshi", "Murphy", "Aziz"];

/**
 * Personas decide how a person behaves on the phone. Weights are how common they are.
 * patience: turns before they get fed up. interrupts: chance they cut the agent off.
 */
export const PERSONAS = [
  { id: "ready", desc: "is ready to buy", label: "Ready to buy", weight: 14, patience: 9, interrupts: 0.1, mood: "warm" },
  { id: "curious", desc: "is just looking", label: "Just looking", weight: 18, patience: 6, interrupts: 0.1, mood: "neutral" },
  { id: "haggler", desc: "will push for a better price", label: "Haggler", weight: 10, patience: 8, interrupts: 0.25, mood: "neutral" },
  { id: "busy", desc: "is busy and wants a callback", label: "Busy, call later", weight: 12, patience: 3, interrupts: 0.4, mood: "rushed" },
  { id: "angry", desc: "is already annoyed", label: "Angry", weight: 7, patience: 4, interrupts: 0.6, mood: "hostile" },
  { id: "optout", desc: "wants us to stop calling", label: "Stop calling me", weight: 6, patience: 2, interrupts: 0.7, mood: "hostile" },
  { id: "arabic", desc: "would rather speak Arabic", label: "Prefers Arabic", weight: 8, patience: 7, interrupts: 0.1, mood: "warm" },
  { id: "elderly", desc: "needs things taken slowly", label: "Needs it slow", weight: 6, patience: 10, interrupts: 0.0, mood: "warm" },
  { id: "confused", desc: "never enquired: it's a wrong number", label: "Wrong number", weight: 4, patience: 3, interrupts: 0.2, mood: "neutral" },
  { id: "hardship", desc: "can't pay in full right now", label: "Can't pay in full", weight: 8, patience: 7, interrupts: 0.1, mood: "anxious" },
  { id: "disputer", desc: "thinks the bill is wrong", label: "Disputes the bill", weight: 5, patience: 5, interrupts: 0.4, mood: "hostile" },
  { id: "payer", desc: "is happy to pay today", label: "Will pay today", weight: 8, patience: 8, interrupts: 0.0, mood: "warm" },
];

export function makePerson(r, id) {
  const persona = r.weighted(PERSONAS.map((p) => [p, p.weight]));
  const d = r.pick(DISTRICTS);
  return {
    id,
    name: `${r.pick(FIRST)} ${r.pick(LAST)}`,
    persona,
    district: d.id,
    x: d.x + r.next() * d.w,
    y: d.y + r.next() * d.h,
    project: r.pick(PROJECTS),
    budget: r.pick([900_000, 1_200_000, 1_600_000, 2_500_000, 3_500_000]),
    phoneLast4: String(r.int(1000, 9999)),
    optedOut: false,
    attempts: 0,
    lastContact: -Infinity,
    stage: "lead",
    invoice: null, // set for collections customers
  };
}
