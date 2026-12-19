import { World, POLICY } from "./world.js";
import { CityMap } from "./map.js";
import { aed } from "./agents.js";
import { speak, stopSpeaking, canSpeak, canListen, listenOnce, setKey, hasKey } from "./voice.js";

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const world = new World({ seed: +(params.get("seed") || 21), spendLimit: 600 });
world.step(70 * 60); // open the doors at 09:40 so the floor is already busy
world.events.length = 0;
const map = new CityMap($("#map"), world);
const DAYS = ["Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"];
let speed = [1, 10, 60].includes(+params.get("speed")) ? +params.get("speed") : 10;
document.querySelectorAll(".speed button").forEach((x) => x.setAttribute("aria-pressed", +x.dataset.speed === speed));
let selected = null; // call object open in the drawer
let listening = false;
let spoken = 0;
let speaking = false;
let last = performance.now();

// ------------------------------------------------------------------------------------ loop
function frame(now) {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  world.step(dt * speed);
  for (const e of world.events.splice(0)) {
    map.event(e);
    if (selected && e.call === selected) renderTranscript();
  }
  if (listening && selected) narrate();
  map.selected = selected?.id;
  map.draw(now);
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------------------- header + stats
function renderChrome() {
  $("#clock").textContent = world.clock();
  $("#day").textContent = DAYS[world.day % 7];
  const spent = world.spentToday();
  $("#budget-meter").value = spent;
  $("#budget-text").textContent = `AED ${spent.toFixed(0)} of ${world.spendLimit}${world.inQuietHours() ? ", quiet hours" : ""}`;
  const m = world.m;
  $("#s-booked").textContent = m.booked.toLocaleString("en-US");
  $("#s-collected").textContent = aed(m.collected).replace(" million", "M");
  $("#s-cpb").textContent = m.booked ? `AED ${(m.cost / m.booked).toFixed(2)}` : "–";
  $("#s-opt").textContent = m.optOuts;
  const blocked = Object.entries(m.blocked).filter(([k]) => k !== "lines").reduce((a, [, v]) => a + v, 0);
  $("#s-blocked").textContent = blocked.toLocaleString("en-US");
  $("#s-viol").textContent = m.violations;
  renderRail();
}

const sinceLabel = (c) => {
  const s = Math.max(0, Math.round(world.t - (c.answeredAt || c.startedAt)));
  return c.status === "ringing" ? "ringing" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function renderRail() {
  const live = [...world.live.values()].sort((a, b) => a.startedAt - b.startedAt);
  $("#n-live").textContent = live.length;
  $("#live-list").innerHTML = live.map((c) => {
    const lt = c.turns[c.turns.length - 1];
    return `<li data-id="${c.id}" style="--c:var(--${c.kind})">
      <span class="stripe"></span>
      <span class="who">${c.person.name}<small><em>${c.agent.name}, ${c.agent.role === "WhatsApp" ? "WhatsApp" : c.agent.role.toLowerCase()}</em>. ${c.person.persona.label}</small></span>
      <span class="dur">${sinceLabel(c)}</span>
      <span class="last" tabindex="-1">${lt ? `${lt.who === "agent" ? c.agent.name : c.person.name.split(" ")[0]}: ${escape(lt.sub || lt.text)}` : "Dialling…"}</span></li>`;
  }).join("") || `<li class="empty"><span></span><span class="last">${world.killed ? "All agents are stopped." : "Quiet right now."}</span></li>`;

  const pending = world.approvals.filter((a) => a.status === "pending");
  const badge = $("#n-appr");
  badge.textContent = pending.length;
  badge.classList.toggle("hot", pending.length > 0);
  const recent = [...world.approvals].reverse().slice(0, 30);
  $("#appr-list").innerHTML = recent.map((a) => `<li class="${a.status === "pending" ? "" : "done"}">
      <h3>${a.type === "discount" ? "Discount" : "Payment plan"} for ${a.person.name}</h3>
      <p>${escape(a.detail)}${a.type === "discount" ? `, worth ${aed(a.value)}` : ` on ${aed(a.value)}`}. Asked at ${a.clock} on call ${a.call}.</p>
      ${a.status === "pending" ? `<div class="btns"><button class="yes" data-approve="${a.id}">Approve</button><button data-reject="${a.id}">Decline</button></div>`
        : `<p>${a.status === "approved" ? "Approved" : "Declined"} by ${a.by}. The customer was told on WhatsApp.</p>`}</li>`).join("")
    || `<li class="done"><p>Nothing needs you yet. Discounts and long payment plans will appear here.</p></li>`;

  const LABEL = { opted_out: "opted out", quiet_hours: "quiet hours (21:00–09:00)", attempts: `already called ${POLICY.maxAttemptsPerWeek}× this week`,
    spend: "daily budget reached", killed: "agents stopped", chat_limit: `${POLICY.maxChatsPerDay} WhatsApps today already` };
  const blocks = world.audit.filter((e) => e.type === "guardrail").slice(-80).reverse();
  $("#log-list").innerHTML = blocks.map((e) => {
    const p = world.people.find((x) => x.id === e.person);
    return `<li><time>${e.clock}</time><span>Didn't ${e.kind === "chat" ? "message" : "call"} ${p?.name || e.person}: ${LABEL[e.blocked] || e.blocked}</span></li>`;
  }).join("");
}

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ------------------------------------------------------------------------------------ drawer
const OUTCOME = {
  booked: "Viewing booked", opted_out: "Opted out, number removed", callback: "Callback scheduled", callback_arabic: "Handed to Arabic-speaking team",
  wrong_number: "Wrong number, records fixed", escalated: "Escalated to a supervisor", pending_approval: "Waiting for your approval",
  link_sent: "Payment link sent", plan: "Payment plan set up", dispute_logged: "Dispute logged, reminders paused", promise_to_pay: "Promise to pay recorded",
  sent_calendar: "Calendar sent on WhatsApp", waitlisted: "Waitlisted", brochure: "Brochure sent", not_interested: "Not interested",
  no_answer: "No answer, WhatsApp follow-up queued", confirmed: "Viewing confirmed", unverified: "Couldn't verify identity",
  stopped_by_kill_switch: "Stopped by the kill switch, callback queued", wrapped_up: "Wrapped up, details sent", no_action: "Ended", sent_details: "Details sent",
};

function open(call) {
  if (selected?.id !== call.id) { stopSpeaking(); speaking = false; if (selected) selected.paused = false; }
  selected = call;
  spoken = listening ? Math.max(0, call.turns.length - 1) : call.turns.length;
  $("#drawer").hidden = false;
  $("#tabs").hidden = true;
  for (const t of ["live", "approvals", "log"]) $(`#panel-${t}`).hidden = true;
  $("#hint").hidden = true;
  const p = call.person;
  $("#d-title").textContent = p.name;
  const what = { inbound: "called in", outbound: "is being called by Adam", chat: "is chatting with Hala on WhatsApp", collections: "is being called about an overdue installment" }[call.kind];
  const fn = p.name.split(" ")[0];
  const persona = call.kind === "collections" && ["ready", "curious", "haggler", "elderly"].includes(p.persona.id) ? "means to pay but hasn't yet" : p.persona.desc;
  $("#d-sub").textContent = `${fn} ${what}. In this simulation, ${fn} ${persona}.`;
  const tk = $("#takeover");
  tk.disabled = call.kind === "collections" || call.status === "ended" || call.humanControlled;
  tk.title = call.kind === "collections" ? "Collections calls verify identity first, so you can't role-play the customer." : "";
  $("#reply").hidden = !call.humanControlled;
  $("#d-note").textContent = call.kind === "collections" ? "Collections calls verify identity before any account details are shared, so take-over is off here." : "";
  renderTranscript();
}

function renderTranscript() {
  const c = selected;
  if (!c) return;
  const TOOL = { calendar_find_slots: "checked the calendar", calendar_book: "booked the slot", crm_update_stage: "updated the CRM",
    crm_remember: "saved to the CRM", crm_opt_out: "removed the number", crm_flag_wrong_number: "fixed the record", queue_chat: "queued a WhatsApp",
    schedule_callback: "scheduled a callback", escalate_to_human: "alerted a supervisor", request_approval: "asked a manager to approve",
    verify_identity: "verified identity", payments_send_link: "sent a payment link", payments_create_plan: "set up the plan",
    payments_hold: "paused reminders", payments_record_promise: "recorded the promise", waitlist_add: "added to the waitlist" };
  const items = c.turns.map((t, i) => {
    const name = t.who === "agent" ? c.agent.name : (t.human ? "You" : c.person.name.split(" ")[0]);
    const did = (t.tools || []).filter((x) => x.name !== "crm_remember" || x.ok)
      .map((x) => x.ok ? TOOL[x.name] || x.name : `<span class="no">${(TOOL[x.name] || x.name).replace(/^\w+ed/, (w) => w)} failed</span>`);
    const isSpeaking = listening && speaking && i === spoken - 1;
    const didLine = did.length ? `<span class="did">${did.join(", ").replace(/^./, (m) => m.toUpperCase())}.</span>` : "";
    return `<li class="${t.who}${isSpeaking ? " speaking" : ""}" style="--c:var(--${c.kind})">
      <time>${t.clock}</time><span class="who">${name}</span>
      <span class="text" ${t.lang === "ar" ? 'lang="ar" dir="auto"' : ""}>${escape(t.text)}${t.sub ? `<span class="sub" lang="en">${escape(t.sub)}</span>` : ""}${didLine}</span></li>`;
  });
  if (c.status === "ended") items.push(`<li class="end"><b>${OUTCOME[c.outcome] || c.outcome}.</b> AI cost for this ${c.kind === "chat" ? "chat" : "call"}: AED ${c.cost.toFixed(2)}.</li>`);
  if (c.status === "ringing") items.push(`<li class="end">Ringing.</li>`);
  const el = $("#transcript");
  el.innerHTML = items.join("");
  el.scrollTop = el.scrollHeight;
  if (c.status === "ended") { $("#takeover").disabled = true; $("#reply").hidden = true; if (c.humanControlled) $("#d-note").textContent = "Call ended. Pick another line on the map to keep going."; }
}

function close() {
  stopSpeaking(); speaking = false;
  if (selected) selected.paused = false;
  selected = null;
  $("#drawer").hidden = true;
  $("#tabs").hidden = false;
  const tab = document.querySelector(".tabs button[aria-selected=true]").dataset.tab;
  for (const t of ["live", "approvals", "log"]) $(`#panel-${t}`).hidden = t !== tab;
}

/** Read new turns aloud one by one; the call waits for each line to finish, like a real conversation. */
function narrate() {
  const c = selected;
  if (speaking || spoken >= c.turns.length) { if (c.status !== "ended" && !speaking) c.paused = false; return; }
  const t = c.turns[spoken++];
  speaking = true;
  c.paused = true;
  renderTranscript();
  speak(t.text, { who: t.who, lang: t.lang, agentName: t.who === "agent" ? c.agent.name : c.person.name.split(" ")[0] }).then(() => {
    speaking = false;
    c.paused = false;
    c.nextAt = Math.max(c.nextAt, world.t + 0.5);
    renderTranscript();
  });
}

// ------------------------------------------------------------------------------------ events
$("#map").addEventListener("mousemove", (e) => {
  const r = e.target.getBoundingClientRect();
  const c = map.pick(e.clientX - r.left, e.clientY - r.top);
  map.hover = c?.id || null;
  const tip = $("#tip");
  if (!c) { tip.hidden = true; e.target.style.cursor = "crosshair"; return; }
  e.target.style.cursor = "pointer";
  const lt = c.turns[c.turns.length - 1];
  tip.innerHTML = `<b>${c.person.name}</b>, ${c.person.persona.label.toLowerCase()}<br>${c.agent.name} (${c.agent.role})${lt ? `: “${escape((lt.sub || lt.text).slice(0, 90))}${(lt.text.length > 90 ? "…" : "")}”` : ", ringing"}`;
  tip.style.left = `${Math.min(e.clientX - r.left + 14, r.width - 290)}px`;
  tip.style.top = `${e.clientY - r.top + 14}px`;
  tip.hidden = false;
});
$("#map").addEventListener("mouseleave", () => { $("#tip").hidden = true; map.hover = null; });
$("#map").addEventListener("click", (e) => {
  const r = e.target.getBoundingClientRect();
  const c = map.pick(e.clientX - r.left, e.clientY - r.top);
  if (c) open(c);
});
$("#live-list").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-id]");
  const c = li && world.live.get(li.dataset.id);
  if (c) open(c);
});
$("#appr-list").addEventListener("click", (e) => {
  const id = e.target.dataset.approve || e.target.dataset.reject;
  if (id) { world.decide(id, !!e.target.dataset.approve, "you"); renderRail(); }
});
document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".tabs button").forEach((x) => x.setAttribute("aria-selected", x === b));
  for (const t of ["live", "approvals", "log"]) $(`#panel-${t}`).hidden = t !== b.dataset.tab;
}));
document.querySelectorAll(".speed button").forEach((b) => b.addEventListener("click", () => {
  speed = +b.dataset.speed;
  document.querySelectorAll(".speed button").forEach((x) => x.setAttribute("aria-pressed", x === b));
}));
$("#kill").addEventListener("click", () => {
  const banner = $("#banner");
  if (!world.killed) {
    const n = world.kill();
    $("#kill").textContent = "Resume agents";
    $("#kill").setAttribute("aria-pressed", "true");
    banner.textContent = `All agents stopped. ${n} live ${n === 1 ? "call was" : "calls were"} closed politely, and your team has callbacks queued.`;
    banner.hidden = false;
    if (selected) renderTranscript();
  } else {
    world.resume();
    $("#kill").textContent = "Stop all agents";
    $("#kill").setAttribute("aria-pressed", "false");
    banner.hidden = true;
  }
});
$("#close").addEventListener("click", close);
$("#key-form").addEventListener("submit", (e) => {
  e.preventDefault(); setKey($("#key").value); $("#key").value = "";
  e.target.closest("details").querySelector("summary").textContent = hasKey() ? "Natural voices are on" : "Want human-sounding voices?";
});
$("#live-list").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.closest("li[data-id]")?.click(); });
addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
$("#listen").hidden = !canSpeak();
$("#listen").addEventListener("click", () => {
  listening = !listening;
  $("#listen").setAttribute("aria-pressed", listening);
  $("#listen").textContent = listening ? "Listening" : "Listen";
  if (listening && selected) spoken = Math.max(0, selected.turns.length - 1);
  if (!listening) { stopSpeaking(); speaking = false; if (selected) selected.paused = false; }
});
$("#takeover").addEventListener("click", () => {
  if (!selected) return;
  const c = world.takeOver(selected.id);
  if (!c) return;
  $("#takeover").disabled = true;
  $("#reply").hidden = false;
  $("#d-note").textContent = "You're the customer now. Try booking a viewing, asking the price, saying you're busy, or asking them to stop calling.";
  $("#reply-text").focus();
  renderTranscript();
});
$("#reply").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("#reply-text").value.trim();
  if (!text || !selected || selected.status === "ended" || !selected.humanControlled) return;
  $("#reply-text").value = "";
  world.humanReply(selected, text);
  renderTranscript();
});
$("#mic").hidden = !canListen();
$("#mic").addEventListener("click", () => {
  const mic = $("#mic");
  mic.setAttribute("aria-pressed", "true");
  listenOnce((text) => { $("#reply-text").value = text; $("#reply").requestSubmit(); }, () => mic.setAttribute("aria-pressed", "false"));
});

setInterval(renderChrome, 400);
renderChrome();
requestAnimationFrame(frame);
window.world = world; // for the curious: open the console and poke at it
window.openCall = (id) => open(world.live.get(id) || world.calls.find((c) => c.id === id));

$("#key-form").addEventListener("submit", (e) => {
  e.preventDefault(); setKey($("#key").value); $("#key").value = "";
  $("#d-note").textContent = hasKey() ? "Natural voices on for this tab. Press Listen." : "Key cleared.";
});
