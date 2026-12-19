# Design plan

Subject: a live AI call centre for a fictional Dubai property developer ("Dune & Harbour Properties").
Audience: hiring managers and engineers who open the link for 30 seconds. Primary job: make them *watch* it work, then click into one call.

Colour (city map at dusk-blue, like a printed transit map, not a dark "hacker" UI)
- Fog paper   #E8EDF1  page / map ground
- Harbour ink #13233F  text, roads, tower
- Inbound     #0E8F7E  teal
- Outbound    #2D57E0  cobalt
- Chat        #8A4BD6  violet
- Collections #D98A0F  amber
- Alarm       #D3402F  kill switch, violations only

Type: Bricolage Grotesque (display, the city's signage), IBM Plex Sans (UI + tabular numbers). One accent per agent, no gradients.

Layout
```
┌ header: name · sim clock · speed · spend vs limit · KILL SWITCH ─────────────┐
│ ┌──────────────── city map (canvas) ───────────────┐ ┌ live calls ─────────┐ │
│ │ districts, homes as dots, tower at centre;        │ │ rows: who/agent/    │ │
│ │ every live call is a line home→tower in the       │ │ state; click=listen │ │
│ │ agent's colour; bookings drop pins, payments ping │ ├ approvals queue ────┤ │
│ └───────────────────────────────────────────────────┘ └─────────────────────┘ │
│ metrics strip: booked · collected · cost/booking · opt-outs honoured · violations│
└ call drawer (slides over map): transcript, tool calls, Listen, Take over ─────┘
```
Principle: the map is the one bold thing. Everything else is quiet, left-aligned, and earns its place.
