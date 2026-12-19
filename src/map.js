// Draws the city: coast, creek, roads, every person as a dot, every live call as a line to the call centre.
import { DISTRICTS, COAST, CREEK, ROADS, TOWER } from "./data.js";

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

export class CityMap {
  constructor(canvas, world) {
    this.c = canvas;
    this.ctx = canvas.getContext("2d");
    this.w = world;
    this.fx = []; // transient effects: pins, coin rings, opt-out marks
    this.hover = null;
    this.selected = null;
    this.flash = 0;
    this.colors = {
      paper: css("--paper"), water: css("--water"), ink: css("--ink"), ink2: css("--ink-2"), line: css("--line"),
      inbound: css("--inbound"), outbound: css("--outbound"), chat: css("--chat"), collections: css("--collections"), alarm: css("--alarm"),
    };
    this.resize();
    addEventListener("resize", () => { this.resize(); this.base = null; });
  }

  resize() {
    const r = this.c.getBoundingClientRect();
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.c.width = r.width * this.dpr;
    this.c.height = r.height * this.dpr;
    this.W = r.width; this.H = r.height;
    // keep a margin so labels and the legend have room
    this.box = { x: 24, y: 48, w: r.width - 48, h: r.height - 84 };
  }

  P(x, y) { return [this.box.x + x * this.box.w, this.box.y + y * this.box.h]; }

  /** The static layer (water, roads, labels) is drawn once per size into an offscreen canvas. */
  drawBase() {
    const off = document.createElement("canvas");
    off.width = this.c.width; off.height = this.c.height;
    const g = off.getContext("2d");
    g.scale(this.dpr, this.dpr);
    const C = this.colors;
    g.fillStyle = C.paper; g.fillRect(0, 0, this.W, this.H);
    // the Gulf
    g.beginPath();
    g.moveTo(0, 0);
    for (const [x, y] of COAST) g.lineTo(...this.P(x, y));
    g.lineTo(this.W, 0); g.closePath();
    g.fillStyle = C.water; g.fill();
    g.font = `italic 500 13px "IBM Plex Sans", sans-serif`; g.fillStyle = C.ink2; g.globalAlpha = 0.7;
    g.fillText("Arabian Gulf", ...this.P(0.17, 0.16)); g.globalAlpha = 1;
    // the creek
    g.strokeStyle = C.water; g.lineWidth = 9; g.lineCap = "round"; g.lineJoin = "round";
    g.beginPath(); CREEK.forEach(([x, y], i) => (i ? g.lineTo : g.moveTo).call(g, ...this.P(x, y))); g.stroke();
    // roads: white with a hairline edge, like a printed street map
    for (const road of ROADS) {
      for (const [w, col] of [[7, C.line], [5, "#fff"]]) {
        g.strokeStyle = col; g.lineWidth = w;
        g.beginPath(); road.forEach(([x, y], i) => (i ? g.lineTo : g.moveTo).call(g, ...this.P(x, y))); g.stroke();
      }
    }
    // district names
    g.fillStyle = C.ink2; g.font = `500 12.5px "IBM Plex Sans", sans-serif`;
    for (const d of DISTRICTS) g.fillText(d.name, ...this.P(d.x, d.y - 0.015));
    // the call centre
    const [tx, ty] = this.P(TOWER.x, TOWER.y);
    g.fillStyle = C.ink;
    g.fillRect(tx - 9, ty - 22, 18, 30);
    g.fillStyle = C.paper;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 2; c++) g.fillRect(tx - 6 + c * 7, ty - 19 + r * 7, 4, 4);
    g.fillStyle = C.ink; g.font = `700 14px "Bricolage Grotesque", sans-serif`;
    g.fillText("Call centre", tx + 16, ty - 4);
    g.font = `400 12px "IBM Plex Sans", sans-serif`; g.fillStyle = C.ink2;
    g.fillText(`${this.w.lines} lines`, tx + 16, ty + 11);
    this.base = off;
  }

  curve(call) {
    const [ax, ay] = this.P(call.person.x, call.person.y);
    const [bx, by] = this.P(TOWER.x, TOWER.y - 0.02);
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    const dx = bx - ax, dy = by - ay;
    const bend = 0.18;
    return { ax, ay, bx, by, cx: mx - dy * bend, cy: my + dx * bend };
  }

  bez(q, t) {
    const u = 1 - t;
    return [u * u * q.ax + 2 * u * t * q.cx + t * t * q.bx, u * u * q.ay + 2 * u * t * q.cy + t * t * q.by];
  }

  event(e) {
    const now = performance.now();
    if (e.type === "booked") this.fx.push({ kind: "pin", p: e.call.person, color: this.colors[e.call.kind], t: now, label: "Booked" });
    if (e.type === "paid") this.fx.push({ kind: "coin", p: e.person, t: now, label: `AED ${Math.round(e.amount).toLocaleString("en-US")}` });
    if (e.type === "optout") this.fx.push({ kind: "optout", p: e.call.person, t: now, label: "Opted out" });
    if (e.type === "kill") this.flash = now;
  }

  draw(now) {
    if (!this.base) this.drawBase();
    const g = this.ctx, C = this.colors, w = this.w;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.base, 0, 0);
    g.scale(this.dpr, this.dpr);

    // everyone in the city
    for (const p of w.people) {
      const [x, y] = this.P(p.x, p.y);
      g.beginPath(); g.arc(x, y, 2, 0, Math.PI * 2);
      if (p.optedOut) { g.strokeStyle = C.ink2; g.lineWidth = 1; g.stroke(); }
      else { g.fillStyle = C.ink; g.globalAlpha = 0.28; g.fill(); g.globalAlpha = 1; }
    }

    // live calls
    this.hits = [];
    for (const call of w.live.values()) {
      const q = this.curve(call);
      const col = C[call.kind];
      const sel = this.selected === call.id, hov = this.hover === call.id;
      g.strokeStyle = col; g.lineWidth = sel ? 3.5 : hov ? 3 : 1.8;
      g.globalAlpha = call.status === "ringing" ? 0.5 : sel || hov ? 1 : 0.75;
      g.setLineDash(call.status === "ringing" || call.kind === "chat" ? [4, 5] : []);
      g.beginPath(); g.moveTo(q.ax, q.ay); g.quadraticCurveTo(q.cx, q.cy, q.bx, q.by); g.stroke();
      g.setLineDash([]); g.globalAlpha = 1;
      // a pulse travels from whoever is speaking to whoever is listening
      const last = call.turns[call.turns.length - 1];
      if (last && call.status === "live") {
        let k = ((now / 1400) % 1);
        if (last.who === "agent") k = 1 - k;
        const [px, py] = this.bez(q, k);
        g.fillStyle = col; g.beginPath(); g.arc(px, py, sel ? 4.5 : 3.2, 0, Math.PI * 2); g.fill();
      }
      // the caller's home
      g.fillStyle = col; g.beginPath(); g.arc(q.ax, q.ay, sel ? 6 : 4.5, 0, Math.PI * 2); g.fill();
      if (call.status === "ringing") {
        const r = 6 + ((now / 90) % 12);
        g.strokeStyle = col; g.globalAlpha = 1 - (r - 6) / 12; g.lineWidth = 1.5;
        g.beginPath(); g.arc(q.ax, q.ay, r, 0, Math.PI * 2); g.stroke(); g.globalAlpha = 1;
      }
      this.hits.push({ call, q });
    }

    // effects
    this.fx = this.fx.filter((f) => now - f.t < 5200);
    const labels = []; // drawn label boxes this frame, so labels never pile on top of each other
    for (const f of this.fx) {
      const age = (now - f.t) / 5200;
      const [x, y] = this.P(f.p.x, f.p.y);
      g.globalAlpha = Math.max(0, 1 - age * age);
      if (f.kind === "pin") {
        const lift = Math.min(1, (now - f.t) / 250) * 14;
        g.fillStyle = f.color;
        g.beginPath(); g.arc(x, y - lift, 6, Math.PI, 0); g.lineTo(x, y - lift + 12); g.closePath(); g.fill();
        g.fillStyle = "#fff"; g.beginPath(); g.arc(x, y - lift, 2.2, 0, Math.PI * 2); g.fill();
      }
      if (f.kind === "coin") {
        const r = 4 + age * 26;
        g.strokeStyle = C.collections; g.lineWidth = 2.5; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
      }
      if (f.kind === "optout") {
        g.strokeStyle = C.ink; g.lineWidth = 2; const s = 5;
        g.beginPath(); g.moveTo(x - s, y - s); g.lineTo(x + s, y + s); g.moveTo(x + s, y - s); g.lineTo(x - s, y + s); g.stroke();
      }
      if (age < 0.6) {
        g.font = `600 12px "IBM Plex Sans", sans-serif`;
        const lx = x + 9, ly = y - (f.kind === "pin" ? 16 : 6), lw = g.measureText(f.label).width;
        if (!labels.some((b) => lx < b.x + b.w + 6 && lx + lw + 6 > b.x && Math.abs(ly - b.y) < 15)) {
          labels.push({ x: lx, y: ly, w: lw });
          g.fillStyle = C.ink; g.fillText(f.label, lx, ly);
        }
      }
      g.globalAlpha = 1;
    }

    // kill switch flash
    if (this.flash && now - this.flash < 900) {
      g.fillStyle = C.alarm; g.globalAlpha = 0.14 * (1 - (now - this.flash) / 900);
      g.fillRect(0, 0, this.W, this.H); g.globalAlpha = 1;
    }
  }

  /** Nearest live call line to a point, for hover and click. */
  pick(mx, my) {
    let best = null, bd = 12;
    for (const h of this.hits || []) {
      for (let i = 0; i <= 24; i++) {
        const [x, y] = this.bez(h.q, i / 24);
        const d = Math.hypot(x - mx, y - my);
        if (d < bd) { bd = d; best = h.call; }
      }
    }
    return best;
  }
}
