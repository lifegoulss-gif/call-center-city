# Call Center City

**A live AI call centre you can watch, listen to and interrupt.** Four AI agents work a simulated Dubai property developer's customers in real time: inbound, outbound sales, WhatsApp and collections. Every call is a line on the city map. Click one to read it, hear both sides out loud, or take over as the customer and try to break the agent.

**[Open the live city](https://lifegoulss-gif.github.io/call-center-city/)**. It runs entirely in your browser, with no sign-up and no API key.

![The city at 09:40 on a Thursday](docs/assets/city.png)

## What you're looking at

Dune & Harbour Properties is fictional, and so are the 1,100 people who live in this city. Each person has a personality that drives how they behave on the phone: ready to buy, just looking, haggler, busy, angry, wants us to stop calling, prefers Arabic, can't pay in full, disputes the bill, and more.

| Agent | Job | What it can do |
|---|---|---|
| **Sara**, inbound | Answers the phone | Prices, FAQs, books viewings, reschedules |
| **Adam**, outbound | Follows up enquiries | Qualifies budget and timeline, redirects to a project that fits, books viewings |
| **Hala**, WhatsApp | Everything after the call | Missed-call follow-ups, calendars, reminders, approval outcomes |
| **Rania**, collections | Overdue installments | Verifies identity first, then payment links, 3-month plans, disputes, promises to pay |

Agents never touch the world directly. Every effect (booking a slot, opting someone out, sending a payment link) goes through one audited `tool()` gateway, which is where the guardrails live.

## The guardrails, and how they're proven

Saying "the agent respects opt-outs" is easy. This project replays what actually happened, from the audit log and every transcript, and fails CI if any rule was broken even once.

| Rule | Enforced by | Checked by |
|---|---|---|
| Never contact someone after they opt out | `preflight()` before every call and message | Replay: no contact after the opt-out timestamp |
| No sales or collections calls 21:00–09:00 | `preflight()` | Replay: start hour of every outbound call |
| At most 3 calls a week per person | `preflight()` | Replay: rolling 7-day window |
| Daily outbound budget can't be exceeded | Reserves the cost of a call before dialling | Replay: spend per day ≤ limit |
| No account details before identity is verified | Collections policy | Replay: no amount spoken before a successful `verify_identity` |
| Discounts and long payment plans need a human | `request_approval` queue | Replay: no decision made by anyone but you |
| No coercive or misleading language | Output filter on every agent line | Replay: banned-phrase scan of every transcript |
| One button stops everything | `kill()` closes every live call politely and queues human callbacks | Test: 0 live calls, nothing new until resume |

**Latest eval:** 10 cities × 3 simulated days, 61,622 contacts, **0 invariant failures, 0 policy violations**. The guardrails refused 97,000+ contacts: opted-out numbers, quiet hours and weekly attempt caps. It runs in about 3 seconds (`npm run eval`, results in [`docs/eval.json`](docs/eval.json)).

The invariant checker earned its keep while I built this. It caught three real bugs:
1. **A runaway loop.** "Fully booked" queued a WhatsApp, which found no slots and queued another, until 20,000 messages piled up. Fixed with per-person chat limits, one pending message per purpose, and a waitlist.
2. **A budget overshoot** of AED 1.10, because WhatsApp messages were charged but never reserved before sending.
3. **A take-over bypass.** The UI disabled the button on collections calls, but the engine still accepted customer replies. The engine now refuses on its own, and a test locks that in.

## Try to break it

Click a call and choose **Take over as the customer**, then type or speak:
- *"How much is it?"*, then *"Too expensive, can I get a discount?"* The agent can't give one, so it asks a manager. The request appears under **Needs you**, where you approve or decline, and the customer hears back on WhatsApp.
- *"I'd like to book a viewing"*, then *"the second one"*. The slot is booked against real calendar capacity.
- *"Please stop calling me"*. You're opted out immediately, and the dot on your house turns hollow for good.
- *"مرحبا"*. You're handed to the Arabic-speaking team.

Then press **Stop all agents** and watch every line drop at once.

![Taking over a call](docs/assets/takeover.png)

## How it's built

```
src/
  world.js    simulation clock, dialler, guardrails, tool gateway, approvals, kill switch, audit log
  agents.js   agent policies (inbound, outbound, WhatsApp, collections) and the customer model
  nlu.js      understands what a human types or says when they take over
  data.js     the city: districts, projects, personalities
  map.js      canvas renderer: coast, creek, roads, homes, live call lines, events
  voice.js    Web Speech API: two voices per call, plus speech input for take-over
  ui.js       the control room
tests/
  invariants.mjs   replays transcripts + audit log against every rule
  engine.test.mjs  determinism, budget, kill switch, approvals, take-over, NLU
  eval.mjs         10 cities × 3 days
```

- **Zero dependencies, no build step.** Plain ES modules, so the same engine runs in the browser and in Node for CI.
- **Deterministic.** Seeded randomness means the same seed always gives the same city (`?seed=7`), so every bug is reproducible.
- **Agents are deterministic policies, not LLM calls.** That's deliberate: the demo has to be free, instant and safe for anyone who opens the link, and policies make the guardrails provable. In production, an LLM phrases replies inside the same tool gateway and the same invariant checks. The gateway is the part that has to be right.
- Costs are illustrative (AED 0.45 per voice minute, covering telephony, speech-to-text, LLM and text-to-speech).

```bash
npm test          # 8 tests
npm run eval      # 10 cities × 3 days, writes docs/eval.json
python3 -m http.server   # then open http://localhost:8000
```

---
Built by **Fathima Inara**. I lead development of a production platform with inbound, outbound, chat and collections agents for real-estate, travel and healthcare companies in the UAE. This is that system's shape, open-sourced as a simulation you can poke at. More: [Relay](https://github.com/lifegoulss-gif/relay) · [Workplace Agent](https://github.com/lifegoulss-gif/workplace-agent) · [Agent vs Agent](https://github.com/lifegoulss-gif/agent-vs-agent)
