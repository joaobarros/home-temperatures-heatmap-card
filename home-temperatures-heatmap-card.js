/*
 * Home Temperatures Heatmap Card for Home Assistant, v1.2.0
 * Paints live room temperatures and humidity over a floor plan, with 24 hour playback.
 */

const COLOR_STOPS = {
  temperature: [
    [0.0, [44, 95, 184]],
    [0.25, [98, 174, 219]],
    [0.5, [246, 234, 168]],
    [0.75, [240, 138, 60]],
    [1.0, [196, 38, 46]],
  ],
  humidity: [ // sandy when dry, teal when humid
    [0.0, [201, 146, 72]],
    [0.25, [236, 208, 146]],
    [0.5, [232, 240, 222]],
    [0.75, [92, 184, 176]],
    [1.0, [12, 104, 122]],
  ],
};
const STEPS = 288; // 24 h in 5 minute steps
const DAY = 86400;

const table = (stops) => Array.from({ length: 256 }, (_, i) => {
  const t = i / 255;
  let k = 1;
  while (k < stops.length - 1 && t > stops[k][0]) k++;
  const [t0, a] = stops[k - 1];
  const [t1, b] = stops[k];
  const f = (t - t0) / (t1 - t0);
  return a.map((v, c) => Math.round(v + (b[c] - v) * f));
});
const LUT = { temperature: table(COLOR_STOPS.temperature), humidity: table(COLOR_STOPS.humidity) };
const FIELD = { temperature: "entity", humidity: "humidity" }; // where rooms and sensors keep each entity

const num = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const TEXT = {
  en: { in: "Interior", out: "Exterior", now: "Now", warmer: "warmer inside", cooler: "cooler inside", same: "Same as outside", short: "inside", temperature: "Temperature", humidity: "Humidity" },
  pt: { in: "Interior", out: "Exterior", now: "Agora", warmer: "mais quente dentro", cooler: "mais fresco dentro", same: "Igual ao exterior", short: "dentro", temperature: "Temperatura", humidity: "Humidade" },
};
const words = (hass) => TEXT[(hass?.locale?.language || "en").slice(0, 2)] || TEXT.en;
// Sensors report the reading as their state, weather entities as an attribute.
const reading = (state, view) => num(state?.entity_id?.startsWith("weather.") ? state.attributes[view] : state?.state);
const outsideEntity = (config, view) => {
  if (view === "temperature") return config.outside;
  return config.outside_humidity || (config.outside?.startsWith("weather.") ? config.outside : undefined);
};
const fire = (node, type, detail) =>
  node.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const hasOutline = (room) => Array.isArray(room.points) && room.points.length >= 3;
const contains = (points, x, y) => {
  let inside = false;
  for (let a = 0, b = points.length - 1; a < points.length; b = a++) {
    const [ax, ay] = points[a], [bx, by] = points[b];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
};
const isPlaced = (sensor) => num(sensor.x) !== null && num(sensor.y) !== null;
const roomAt = (rooms, sensor) =>
  isPlaced(sensor) ? rooms.findIndex((r) => hasOutline(r) && contains(r.points, Number(sensor.x), Number(sensor.y))) : -1;
const centre = (points) => {
  let area = 0, x = 0, y = 0;
  points.forEach(([x0, y0], i) => {
    const [x1, y1] = points[(i + 1) % points.length];
    const c = x0 * y1 - x1 * y0;
    area += c; x += (x0 + x1) * c; y += (y0 + y1) * c;
  });
  if (Math.abs(area) < 1e-6) return points[0];
  return [x / (3 * area), y / (3 * area)];
};
const labelPos = (room) => {
  if (num(room.x) !== null && num(room.y) !== null) return [Number(room.x), Number(room.y)];
  return hasOutline(room) ? centre(room.points) : [50, 50];
};
// Where the outside label goes: the user's spot, or the roomiest place outside the rooms (null if none).
const outsidePos = (config) => {
  if (num(config.outside_x) !== null && num(config.outside_y) !== null) return [Number(config.outside_x), Number(config.outside_y)];
  const rooms = (config.rooms || []).filter(hasOutline);
  let best = [50, 8], most = 0;
  if (!rooms.length) return best;
  for (let y = 4; y <= 96; y += 2) for (let x = 4; x <= 96; x += 2) {
    if (rooms.some((r) => contains(r.points, x, y))) continue;
    let gap = Math.min(x, 100 - x, y, 100 - y);
    for (const { points } of rooms) points.forEach(([ax, ay], i) => {
      const [bx, by] = points[(i + 1) % points.length];
      const ex = bx - ax, ey = by - ay;
      const t = Math.min(1, Math.max(0, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
      gap = Math.min(gap, Math.hypot(ax + t * ex - x, ay + t * ey - y));
    });
    if (gap > most) { most = gap; best = [x, y]; }
  }
  return most >= 7 ? best : null; // too tight for a label
};
const MAX_UPLOAD = 10 * 1024 * 1024; // Home Assistant's own limit

// Home Assistant stores PNG, JPEG and GIF up to 10 MB. Redraw anything else (SVG, WebP, huge photos).
const prepareImage = async (file) => {
  if (["image/png", "image/jpeg", "image/gif"].includes(file.type) && file.size < MAX_UPLOAD * 0.95) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, fail) => {
      img.onload = ok;
      img.onerror = () => fail(new Error("This file can't be read as an image. Try a PNG or JPEG."));
      img.src = url;
    });
    const w = img.naturalWidth || 1600, h = img.naturalHeight || 1200;
    const vector = file.type === "image/svg+xml";
    const scale = vector ? 2000 / Math.max(w, h) : Math.min(1, 2400 / Math.max(w, h));
    const canvas = el("canvas", { width: Math.round(w * scale), height: Math.round(h * scale) });
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const save = (type) => new Promise((ok) => canvas.toBlob(ok, type, 0.92));
    let blob = await save("image/png");
    if (!blob || blob.size > MAX_UPLOAD * 0.95) blob = await save("image/jpeg");
    if (!blob) throw new Error("This image couldn't be converted. Try a PNG or JPEG.");
    const name = file.name.replace(/\.[^.]*$/, "") || "floorplan";
    return new File([blob], `${name}.${blob.type === "image/png" ? "png" : "jpg"}`, { type: blob.type });
  } finally {
    URL.revokeObjectURL(url);
  }
};
const round1 = (v) => Math.round(v * 10) / 10;

/* ------------------------------------------------------------------ card */

class HomeTemperaturesHeatmapCard extends HTMLElement {
  static getConfigElement() { return document.createElement("home-temperatures-heatmap-card-editor"); }
  static getStubConfig() { return { image: "", min: 16, max: 28, rooms: [] }; }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._step = STEPS;
    this._view = "temperature";
  }

  setConfig(config) {
    for (const key of ["rooms", "sensors"]) {
      if (config[key] && !Array.isArray(config[key])) throw new Error(`${key} must be a list`);
    }
    this._stop();
    this._config = { mode: "smooth", show_names: true, history: true, ...config, rooms: config.rooms || [] };
    // Rooms first, then the extra sensors placed on the plan. A room's temperature comes
    // from its members: its own sensor plus any extra ones standing inside its outline.
    const rooms = this._config.rooms;
    this._items = [...rooms, ...(config.sensors || []).filter((x) => (x.entity || x.humidity) && isPlaced(x))];
    const has = (view) => Boolean(this._items.some((x) => x[FIELD[view]]) || (view === "humidity" ? config.outside_humidity : config.outside));
    this._views = has("humidity") ? (has("temperature") ? ["temperature", "humidity"] : ["humidity"]) : ["temperature"];
    if (!this._views.includes(this._view)) this._view = this._views[0];
    this._join();
    this._history = null;
    this._step = STEPS;
    this._sig = null;
    this._build();
    this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  _entity(item) { return item[FIELD[this._view]]; }

  // Which sensors make up each room's reading in the current view.
  _join() {
    const rooms = this._config.rooms;
    this._members = rooms.map((r, i) => (this._entity(r) ? [i] : []));
    this._items.slice(rooms.length).forEach((x, k) => {
      if (this._entity(x)) this._members[roomAt(rooms, x)]?.push(rooms.length + k);
    });
    this._weights = null;
  }

  _show(view) {
    this._view = view;
    this._join();
    this._sig = null;
    this._update();
  }

  _moreInfo(entityId) { if (entityId) fire(this, "hass-more-info", { entityId }); }

  disconnectedCallback() { this._stop(); }
  getCardSize() { return 6; }
  getGridOptions() { return { columns: 12, min_columns: 6 }; }

  _build() {
    const c = this._config;
    const root = this.shadowRoot;
    root.replaceChildren(el("style", { textContent: CARD_CSS }));
    const card = el("ha-card");
    root.append(card);
    this._tabs = null;
    const head = el("div", { className: "head" });
    if (c.title) head.append(el("h2", { textContent: c.title }));
    if (this._views.length > 1 && c.image) {
      this._tabs = this._views.map((view) => {
        const button = el("button", { type: "button" });
        button.onclick = () => this._show(view);
        return { view, button };
      });
      head.append(el("div", { className: "tabs" }, ...this._tabs.map((t) => t.button)));
    }
    if (head.childElementCount) card.append(head);

    if (!c.image) {
      this._canvas = null;
      card.append(el("p", { className: "msg", textContent: "Upload your floor plan in the card editor to get started." }));
      return;
    }

    this._summary = null;
    if (c.outside || c.outside_humidity) {
      const part = () => { const b = el("b"), t = el("span"); return { b, t }; };
      const inside = part(), outside = part(), diff = el("span", { className: "diff" });
      const button = el("button", { type: "button" }, outside.b, outside.t);
      button.onclick = () => this._moreInfo(outsideEntity(c, this._view));
      card.append(el("div", { className: "summary" }, el("div", {}, inside.b, inside.t), button, diff));
      this._summary = { inside, outside, diff, button };
    }

    this._canvas = el("canvas");
    this._img = el("img", { alt: "Floor plan" });
    this._stage = el("div", { className: "stage" }, this._img, this._canvas);
    this._error = el("p", { className: "msg", hidden: true });
    this._img.onload = () => {
      this._error.hidden = true;
      const w = this._img.naturalWidth || 1000;
      const h = this._img.naturalHeight || 700;
      const s = 1000 / Math.max(w, h);
      this._canvas.width = Math.round(w * s);
      this._canvas.height = Math.round(h * s);
      this._sig = null;
      this._update();
    };
    this._img.onerror = () => {
      this._error.hidden = false;
      this._error.textContent = `Couldn't load the floor plan from ${c.image}`;
    };
    this._img.src = c.image;

    this._labels = this._items.map((room, i) => {
      const [x, y] = labelPos(room);
      const value = el("b");
      const name = el("span");
      const label = el("button", { className: i < c.rooms.length ? "label" : "label extra", type: "button" }, value);
      if (c.show_names) label.append(name);
      label.style.left = `${x}%`;
      label.style.top = `${y}%`;
      label.onclick = () => this._moreInfo(this._entity(room));
      this._stage.append(label);
      return { label, value, name };
    });
    const spot = this._summary && outsidePos(c);
    if (spot) {
      const value = el("b"), name = el("span");
      const label = el("button", { className: "label", type: "button" }, value, name);
      const [x, y] = spot;
      label.style.left = `${x}%`;
      label.style.top = `${y}%`;
      label.onclick = () => this._moreInfo(outsideEntity(c, this._view));
      this._stage.append(label);
      this._summary.label = { label, value, name };
    }
    card.append(this._stage, this._error);

    this._lo = el("span");
    this._hi = el("span");
    this._ramp = el("i");
    card.append(el("div", { className: "legend" }, this._lo, this._ramp, this._hi));

    if (c.history) {
      this._play = el("button", { className: "play", type: "button", textContent: "▶" });
      this._play.setAttribute("aria-label", "Play the last 24 hours");
      this._play.onclick = () => (this._timer ? this._stop() : this._start());
      this._range = el("input", { type: "range", min: 0, max: STEPS, value: STEPS });
      this._range.setAttribute("aria-label", "Time, last 24 hours");
      this._range.oninput = () => { this._stop(); this._seek(Number(this._range.value)); };
      this._time = el("output", { textContent: "Now" });
      card.append(el("div", { className: "time" }, this._play, this._range, this._time));
    }
  }

  /* history */

  async _loadHistory() {
    const now = Date.now() / 1000;
    if (this._history && now - this._history.end < 300) return true;
    if (this._loading) return this._loading;
    const config = this._config;
    const ids = [...new Set([...this._items.flatMap((r) => [r.entity, r.humidity]), config.outside, config.outside_humidity].filter((id) => id?.startsWith("sensor.")))];
    if (!ids.length) return false;
    this._time.textContent = "Loading…";
    this._loading = this._hass.callWS({
      type: "history/history_during_period",
      start_time: new Date((now - DAY) * 1000).toISOString(),
      end_time: new Date(now * 1000).toISOString(),
      entity_ids: ids,
      minimal_response: true,
      no_attributes: true,
      significant_changes_only: false,
    }).then((data) => {
      if (config !== this._config) return false;
      this._history = { end: now, data };
      return true;
    }).catch(() => {
      if (config === this._config) this._time.textContent = "No history";
      return false;
    }).finally(() => { this._loading = null; });
    return this._loading;
  }

  async _seek(step) {
    this._wanted = step;
    if (step < STEPS && !(await this._loadHistory())) {
      this._stop();
      this._step = STEPS;
      if (this._range) this._range.value = STEPS;
      this._update();
      return;
    }
    if (this._wanted !== step) return; // a newer seek replaced this one
    this._step = step;
    this._range.value = step;
    if (step >= STEPS) {
      this._time.textContent = words(this._hass).now;
    } else {
      const d = new Date(this._timeAt(step) * 1000);
      this._time.textContent = d.toLocaleString(this._hass.locale?.language, { weekday: "short", hour: "2-digit", minute: "2-digit" });
    }
    this._update();
  }

  _timeAt(step) { return this._history.end - DAY + (step / STEPS) * DAY; }

  async _start() {
    const config = this._config;
    if (!(await this._loadHistory()) || config !== this._config || this._timer || !this.isConnected) return;
    let step = this._step >= STEPS ? 0 : this._step;
    this._play.textContent = "❚❚";
    this._play.setAttribute("aria-label", "Pause");
    this._timer = setInterval(() => {
      this._seek(step);
      if (step >= STEPS) this._stop();
      step += 1;
    }, 50);
  }

  _stop() {
    clearInterval(this._timer);
    this._timer = null;
    if (this._play) {
      this._play.textContent = "▶";
      this._play.setAttribute("aria-label", "Play the last 24 hours");
    }
  }

  /* drawing */

  _value(entity) {
    if (!entity) return null;
    if (this._step >= STEPS || !this._history) return reading(this._hass.states[entity], this._view);
    const rows = this._history.data[entity] || [];
    const t = this._timeAt(this._step);
    let lo = 0, hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((rows[mid].lu ?? rows[mid].lc) <= t) lo = mid + 1; else hi = mid;
    }
    return lo ? num(rows[lo - 1].s) : null;
  }

  _update() {
    if (!this._hass || !this._config || !this._canvas) return;
    const c = this._config;
    const items = this._items;
    const humid = this._view === "humidity";
    const values = items.map((r) => this._value(this._entity(r)));
    const outsideId = outsideEntity(c, this._view);
    const outside = this._value(outsideId);
    const states = items.map((r) => this._hass.states[this._entity(r)]);
    const unit = humid ? "%" : states.map((s) => s?.attributes?.unit_of_measurement).find(Boolean) || "°C";
    const names = items.map((r, i) => r.name || states[i]?.attributes?.friendly_name || this._entity(r) || "No sensor");
    const sig = JSON.stringify([this._view, values, outside, unit, names, this._hass.locale?.language]);
    if (sig === this._sig) return; // most Home Assistant updates are about other entities
    this._sig = sig;

    const f = unit.includes("F");
    const mark = humid ? "%" : "°";
    const min = num(humid ? c.humidity_min : c.min) ?? (humid ? 30 : f ? 61 : 16);
    let max = num(humid ? c.humidity_max : c.max) ?? (humid ? 70 : f ? 82 : 28);
    if (max <= min) max = min + 1;
    this._lo.textContent = `${min}${mark}`;
    this._hi.textContent = `${max}${mark}`;
    this._ramp.style.background = `linear-gradient(90deg, ${COLOR_STOPS[this._view].map(([t, rgb]) => `rgb(${rgb}) ${t * 100}%`).join(",")})`;
    const lang = this._hass.locale?.language;
    const roomValues = this._members.map((list) => {
      const live = list.map((k) => values[k]).filter((v) => v !== null);
      return live.length ? live.reduce((a, b) => a + b, 0) / live.length : null;
    });
    const digits = humid ? 0 : 1;
    const deg = (v) => (v === null ? "–" : `${v.toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits })}${mark}`);
    const w = words(this._hass);
    this._tabs?.forEach(({ view, button }) => {
      button.textContent = w[view];
      button.setAttribute("aria-pressed", String(view === this._view));
    });
    if (this._time && this._step >= STEPS && !this._loading) this._time.textContent = w.now;
    if (this._summary) {
      const known = (c.rooms.some(hasOutline) ? roomValues : values).filter((v) => v !== null);
      const inside = known.length ? round1(known.reduce((a, b) => a + b, 0) / known.length) : null;
      const { inside: i, outside: o, diff, label, button } = this._summary;
      button.hidden = !outsideId;
      if (label) label.label.hidden = !outsideId;
      if (label) { label.value.textContent = deg(outside); label.name.textContent = w.out; }
      i.b.textContent = deg(inside); i.t.textContent = w.in;
      o.b.textContent = deg(outside); o.t.textContent = w.out;
      // Relative humidity depends on the temperature, so comparing inside with outside would mislead.
      const d = humid || inside === null || outside === null ? null : round1(inside - round1(outside));
      const long = d === null ? "" : d === 0 ? w.same : `${deg(Math.abs(d))} ${d > 0 ? w.warmer : w.cooler}`;
      const short = d === null ? "" : `${d > 0 ? "+" : d < 0 ? "−" : ""}${deg(Math.abs(d))} ${w.short}`;
      diff.replaceChildren(el("span", { className: "long", textContent: long }), el("span", { className: "short", textContent: short }));
    }
    this._labels.forEach(({ label, value, name }, i) => {
      const v = values[i];
      value.textContent = deg(v);
      name.textContent = names[i];
      label.title = v === null ? `${names[i]}: no reading` : `${names[i]}: ${v} ${unit}`;
      label.classList.toggle("off", v === null);
      label.hidden = !this._entity(items[i]) && items.some((r) => this._entity(r));
    });
    this._paint(values, roomValues, min, max, outside);
  }

  _paint(values, roomValues, min, max, outside) {
    const { width: W, height: H } = this._canvas;
    const ctx = this._canvas.getContext("2d");
    ctx.clearRect(0, 0, W, H);
    const rooms = this._config.rooms;
    const color = (v) => LUT[this._view][Math.round(Math.min(1, Math.max(0, (v - min) / (max - min))) * 255)];
    const sensors = this._items
      .map((r, i) => { const [x, y] = labelPos(r); return { i, v: values[i], x: (x / 100) * W, y: (y / 100) * H }; })
      .filter((s) => s.v !== null);

    if (!rooms.some(hasOutline)) {
      if (sensors.length) this._gradient(ctx, W, H, values, color, this._pointWeights(sensors, W, H));
      return;
    }
    const trace = (room) => {
      ctx.beginPath();
      room.points.forEach(([x, y], k) => ctx[k ? "lineTo" : "moveTo"]((x / 100) * W, (y / 100) * H));
      ctx.closePath();
    };
    const live = rooms.map((r, i) => i).filter((i) => hasOutline(rooms[i]) && roomValues[i] !== null);
    const smooth = this._config.mode !== "rooms";
    // Rooms with no sensor chosen borrow their colour from the rooms around them, or stay white.
    const borrowed = rooms.map((r, i) => i).filter((i) => hasOutline(rooms[i]) && !this._members[i].length);
    for (const i of [...live, ...borrowed]) {
      trace(rooms[i]);
      ctx.fillStyle = ctx.strokeStyle = roomValues[i] === null ? "#fff" : `rgb(${color(roomValues[i])})`;
      ctx.fill();
      if (smooth) { ctx.lineWidth = 2; ctx.stroke(); } // close hairline gaps between rooms
    }
    if (smooth && live.length) {
      ctx.globalCompositeOperation = "source-in"; // keep the gradient inside the rooms
      this._gradient(ctx, W, H, values, color, this._roomWeights(W, H));
      ctx.globalCompositeOperation = "source-over";
    }
    rooms.forEach((room, i) => {
      if (!hasOutline(room) || !this._members[i].length || roomValues[i] !== null) return;
      const xs = room.points.map((q) => (q[0] / 100) * W), ys = room.points.map((q) => (q[1] / 100) * H);
      ctx.save();
      trace(room);
      ctx.clip();
      this._hatch(ctx, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
      ctx.restore();
    });
    if (outside !== null) { // everything the rooms don't cover is outdoors
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = `rgba(${color(outside)},.68)`;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = "source-over";
    }
  }

  _cells(W, H) { return [Math.ceil(W / 8), Math.ceil(H / 8)]; }

  _near(x, y, W, H, power) {
    const [w, h] = this._cells(W, H);
    const out = new Float32Array(w * h);
    for (let j = 0, p = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const d2 = (((i + 0.5) / w) * W - x) ** 2 + (((j + 0.5) / h) * H - y) ** 2 + 400;
      out[p++] = (400 / d2) ** power;
    }
    return out;
  }

  // No outlines: weight each sensor by how close it is.
  _pointWeights(sensors, W, H) {
    return sensors.map((s) => ({ out: this._near(s.x, s.y, W, H, 2), members: [{ k: s.i }] }));
  }

  // Outlined rooms: weight by distance to the room's edge (negative inside). Two
  // neighbours weigh the same at their shared wall, so the colours meet halfway there.
  _roomWeights(W, H) {
    if (this._weights?.config === this._config && this._weights.W === W && this._weights.H === H) return this._weights.list;
    const [w, h] = this._cells(W, H);
    const fade = Math.max(1, num(this._config.fade) ?? 8) / 100 * Math.max(W, H);
    const list = this._config.rooms.flatMap((room, i) => {
      if (!hasOutline(room)) return [];
      const pts = room.points.map(([x, y]) => [(x / 100) * W, (y / 100) * H]);
      const out = new Float32Array(w * h);
      for (let j = 0, p = 0; j < h; j++) for (let k = 0; k < w; k++) {
        const x = ((k + 0.5) / w) * W, y = ((j + 0.5) / h) * H;
        let best = Infinity, inside = false;
        for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) {
          const [ax, ay] = pts[a], [bx, by] = pts[b];
          const ex = bx - ax, ey = by - ay;
          const t = Math.min(1, Math.max(0, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
          best = Math.min(best, (ax + t * ex - x) ** 2 + (ay + t * ey - y) ** 2);
          if ((ay > y) !== (by > y) && x < (ex * (y - ay)) / ey + ax) inside = !inside;
        }
        out[p++] = Math.exp((inside ? 1 : -1) * Math.sqrt(best) / fade);
      }
      const list = this._members[i];
      const members = list.map((k) => {
        if (list.length === 1) return { k };
        const [x, y] = labelPos(this._items[k]); // several sensors: the temperature varies inside the room
        return { k, near: this._near((x / 100) * W, (y / 100) * H, W, H, 1.5) };
      });
      return [{ out, members }];
    });
    this._weights = { config: this._config, W, H, list };
    return list;
  }

  _gradient(ctx, W, H, values, color, weights) {
    const [w, h] = this._cells(W, H);
    const active = weights
      .map(({ out, members }) => ({ out, live: members.filter(({ k }) => values[k] !== null) }))
      .filter(({ live }) => live.length);
    const small = this._small || (this._small = document.createElement("canvas"));
    small.width = w; small.height = h;
    const sctx = small.getContext("2d");
    const data = sctx.createImageData(w, h);
    for (let p = 0; p < w * h; p++) {
      let sum = 0, total = 0;
      for (const { out, live } of active) {
        let v = values[live[0].k];
        if (live.length > 1) {
          let a = 0, b = 0;
          for (const { k, near } of live) { a += near[p] * values[k]; b += near[p]; }
          v = a / b;
        }
        sum += out[p] * v; total += out[p];
      }
      const rgb = color(sum / total);
      data.data.set([rgb[0], rgb[1], rgb[2], 255], p * 4);
    }
    sctx.putImageData(data, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(small, 0, 0, W, H);
  }

  _hatch(ctx, [x0, y0, x1, y1]) {
    ctx.fillStyle = "#e4e4e4";
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.strokeStyle = "#c2c2c2";
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = x0 - (y1 - y0); x < x1; x += 16) { ctx.moveTo(x, y1); ctx.lineTo(x + (y1 - y0), y0); }
    ctx.stroke();
  }
}

const CARD_CSS = `
  :host { display: block; }
  ha-card { display: block; container-type: inline-size; padding: 12px; overflow: hidden; color: var(--primary-text-color); }
  .head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 2px 4px 12px; }
  h2 { margin: 0; font-size: 1.15rem; font-weight: 500; }
  .tabs { display: flex; margin-left: auto; padding: 3px; border-radius: 10px; background: var(--secondary-background-color, #eee); }
  .tabs button { min-height: 36px; padding: 0 12px; border: 0; border-radius: 8px; background: none; color: var(--secondary-text-color); font: inherit; font-size: .85rem; cursor: pointer; }
  .tabs button[aria-pressed="true"] { background: var(--card-background-color, #fff); color: var(--primary-text-color); font-weight: 500; }
  .summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 22px; margin: 0 4px 12px; font-size: .9rem; color: var(--secondary-text-color); }
  .summary b { margin-right: 6px; font-size: 1.5rem; font-weight: 600; color: var(--primary-text-color); font-variant-numeric: tabular-nums; }
  .summary button { padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
  .summary button[hidden] { display: none; }
  .summary .short { display: none; }
  @container (max-width: 450px) {
    .summary .long { display: none; }
    .summary .short { display: inline; }
    .summary { gap: 4px 12px; font-size: .78rem; }
    .summary b { margin-right: 4px; font-size: 1.2rem; }
  }
  .msg { margin: 12px 4px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
  .stage { position: relative; isolation: isolate; container-type: inline-size; background: #fff; border-radius: 8px; overflow: hidden; }
  img { display: block; width: 100%; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; mix-blend-mode: multiply; opacity: .88; pointer-events: none; }
  .label { position: absolute; width: max-content; transform: translate(-50%, -50%); display: flex; flex-direction: column; align-items: center;
    padding: .25em .55em; border: 0; border-radius: .55em; background: rgba(255,255,255,.88); color: #1c1f24;
    font: inherit; font-size: clamp(10px, 2.1cqw, 16px); line-height: 1.2; cursor: pointer; }
  @container (max-width: 450px) { .label { padding: .15em .3em; } }
  .label.extra { font-size: clamp(9px, 1.8cqw, 14px); }
  .label b { font-size: 1.25em; font-weight: 600; font-variant-numeric: tabular-nums; }
  .label span { max-width: 9em; text-align: center; color: #4a4f57; }
  .label[hidden] { display: none; }
  .label.off { color: #6a6f77; }
  .label:focus-visible, .tabs button:focus-visible, .summary button:focus-visible, .play:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  .legend, .time { display: flex; align-items: center; gap: 10px; margin: 12px 4px 0; font-size: .85rem;
    color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  .legend i { flex: 1; height: 8px; border-radius: 4px; }
  .time input { flex: 1; min-width: 0; accent-color: var(--primary-color); }
  .time output { min-width: 5.6em; text-align: right; }
  .play { width: 40px; height: 40px; border: 0; border-radius: 50%; background: var(--secondary-background-color, #eee);
    color: inherit; font-size: 13px; cursor: pointer; }
`;

/* ---------------------------------------------------------------- editor */

class HomeTemperaturesHeatmapCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._active = -1; // room being outlined
    this._placing = -1; // extra sensor being placed
  }

  setConfig(config) {
    const next = JSON.stringify(config);
    if (next === this._last) return; // our own change coming back
    this._last = next;
    this._config = JSON.parse(next);
    if (!Array.isArray(this._config.rooms)) this._config.rooms = [];
    if (!Array.isArray(this._config.sensors)) this._config.sensors = [];
    if (this._active >= this._config.rooms.length) this._active = -1;
    if (this._placing >= this._config.sensors.length) this._placing = -1;
    this._render();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._render();
  }

  _commit(render = true) {
    const { sensors, ...rest } = this._config;
    this._last = JSON.stringify(sensors.length ? { ...rest, sensors } : rest);
    fire(this, "config-changed", { config: JSON.parse(this._last) });
    if (render) this._render();
  }

  _sensors(view) {
    return Object.values(this._hass.states)
      .filter((s) => s.entity_id.startsWith("sensor.") && (s.attributes.device_class === view ||
        (view === "temperature" && /^°[CF]$/.test(s.attributes.unit_of_measurement || ""))))
      .map((s) => [s.entity_id, s.attributes.friendly_name || s.entity_id, this._area(s.entity_id)]);
  }

  // The humidity sensor on the same device as a temperature sensor, if there is exactly one.
  _twin(id) {
    const { entities, states } = this._hass;
    const device = entities?.[id]?.device_id;
    if (!device) return "";
    const found = Object.keys(entities).filter((x) => entities[x].device_id === device && states[x]?.attributes.device_class === "humidity");
    return found.length === 1 ? found[0] : "";
  }

  // Choosing a temperature sensor also picks its humidity twin, unless another one was chosen by hand.
  _choose(target, field, humidityField, id) {
    const before = this._twin(target[field]);
    if (!target[humidityField] || target[humidityField] === before) {
      const twin = this._twin(id);
      if (twin) target[humidityField] = twin; else delete target[humidityField];
    }
    target[field] = id;
  }

  // An entity's own area wins over its device's, as in the rest of Home Assistant.
  _area(id) {
    const { entities, devices, areas } = this._hass;
    const entity = entities?.[id];
    return areas?.[entity?.area_id || devices?.[entity?.device_id]?.area_id]?.name || "";
  }

  // Fill a dropdown with [id, name, area] choices, grouped and sorted by area. No area comes last.
  _addChoices(select, choices) {
    const lang = this._hass.locale?.language;
    const order = (a, b) => a.localeCompare(b, lang, { numeric: true, sensitivity: "base" });
    const groups = new Map();
    choices.forEach((choice) => groups.set(choice[2], [...(groups.get(choice[2]) || []), choice]));
    [...groups.keys()].sort((a, b) => !a - !b || order(a, b)).forEach((area) => {
      const group = el("optgroup", { label: area || "No area" });
      groups.get(area).sort((a, b) => order(a[1], b[1])).forEach(([id, name]) => group.append(new Option(`${name} (${id})`, id)));
      select.append(group);
    });
  }

  _sensorField(label, select, id) {
    const field = this._field(label, select);
    const area = id && this._area(id);
    if (area) field.append(el("span", { textContent: `Location: ${area}` }));
    return field;
  }

  _field(label, input) { return el("label", {}, el("span", { textContent: label }), input); }

  _scroller() {
    for (let n = this; n; n = n.assignedSlot || n.parentNode || n.host) {
      if (n instanceof Element && n.scrollHeight > n.clientHeight && /auto|scroll/.test(getComputedStyle(n).overflowY)) return n;
    }
    return document.scrollingElement;
  }

  // Redraw without losing the user's place: the box they are working in stays where it is on screen.
  _render() {
    if (!this._config || !this._hass) return;
    const root = this.shadowRoot;
    const focused = root.activeElement;
    const box = focused?.closest("fieldset") || root.querySelector("fieldset.active");
    const key = box?.dataset.key;
    const top = box?.getBoundingClientRect().top;
    const index = focused ? [...root.querySelectorAll("button, input, select")].indexOf(focused) : -1;
    const control = box && focused ? [...box.querySelectorAll("button, input, select")].indexOf(focused) : -1;
    const scroller = this._scroller();
    const scrolled = scroller?.scrollTop;

    this._build();

    const again = key && root.querySelector(`fieldset[data-key="${key}"]`);
    const target = control >= 0 && again ? again.querySelectorAll("button, input, select")[control]
      : box ? null : root.querySelectorAll("button, input, select")[index];
    target?.focus({ preventScroll: true });
    if (!scroller) return;
    scroller.scrollTop = scrolled;
    if (again) scroller.scrollTop += again.getBoundingClientRect().top - top;
  }

  _build() {
    const c = this._config;
    const root = this.shadowRoot;
    root.replaceChildren(el("style", { textContent: EDITOR_CSS }));

    const text = (key, placeholder, type = "text") => {
      const input = el("input", { type, value: c[key] ?? "", placeholder });
      input.onchange = () => {
        const v = type === "number" ? num(input.value) : input.value.trim();
        if (v === null || v === "") delete c[key]; else c[key] = v;
        this._commit(key === "image"); // a redraw here would swallow the tap that left the field
      };
      return input;
    };
    const mode = el("select", {}, new Option("Fade between rooms", "smooth"), new Option("One colour per room", "rooms"));
    mode.value = c.mode || "smooth";
    mode.onchange = () => { c.mode = mode.value; this._commit(); };

    const sensors = { temperature: this._sensors("temperature"), humidity: this._sensors("humidity") };
    const outside = el("select", {}, new Option("Don't show", ""));
    const weather = Object.values(this._hass.states).filter((s) => s.entity_id.startsWith("weather."));
    if (weather.length) {
      const group = el("optgroup", { label: "Weather (current reading only)" });
      weather.forEach((s) => group.append(new Option(`${s.attributes.friendly_name || s.entity_id} (${s.entity_id})`, s.entity_id)));
      outside.append(group);
    }
    this._addChoices(outside, sensors.temperature);
    if (c.outside && ![...outside.options].some((o) => o.value === c.outside)) outside.append(new Option(c.outside, c.outside));
    outside.value = c.outside || "";
    outside.onchange = () => {
      this._choose(c, "outside", "outside_humidity", outside.value);
      if (!c.outside) delete c.outside;
      this._commit();
    };

    root.append(
      this._planPicker(),
      this._field("Or use an image address", text("image", "/local/floorplan.png")),
      this._field("Title (optional)", text("title", "")),
      el("div", { className: "row" },
        this._field("Minimum temperature", text("min", "16", "number")),
        this._field("Maximum temperature", text("max", "28", "number"))),
      this._sensorField("Outside temperature", outside, c.outside),
      ...this._humidityFields(sensors.humidity, text),
      this._field("Style", mode),
      ...(mode.value === "smooth" ? [this._field("Fade width (1 sharp, 20 very soft)", text("fade", "8", "number"))] : []),
    );

    // While a room is drawn or a sensor placed, the plan sits inside its box instead.
    if (c.image && this._active < 0 && this._placing < 0) root.append(this._plan());

    c.rooms.forEach((room, i) => root.append(this._room(room, i, sensors)));
    const add = el("button", { type: "button", className: "main", textContent: "Add room" });
    add.onclick = () => {
      c.rooms.push({ entity: "", name: "" });
      this._active = c.image ? c.rooms.length - 1 : -1;
      this._placing = -1;
      this._commit();
      this._showActive();
    };
    root.append(add);

    root.append(el("h3", { textContent: "Extra sensors" }),
      el("p", { textContent: "For a second sensor in a room, or one in a specific spot. The colours in that room then vary between its sensors." }));
    c.sensors.forEach((sensor, i) => root.append(this._extra(sensor, i, sensors)));
    const more = el("button", { type: "button", className: "main", textContent: "Add sensor", disabled: !c.image });
    more.onclick = () => {
      c.sensors.push({ entity: "", name: "" });
      this._placing = c.sensors.length - 1;
      this._active = -1;
      this._commit();
      this._showActive();
    };
    root.append(more);
  }

  _planPicker() {
    const { busy, error } = this._upload || {};
    const input = el("input", { type: "file", accept: "image/*", hidden: true });
    input.setAttribute("aria-label", "Floor plan file");
    input.onchange = () => input.files[0] && this._uploadPlan(input.files[0]);
    const button = el("button", {
      type: "button", className: this._config.image ? "" : "main", disabled: !!busy,
      textContent: busy ? "Uploading…" : this._config.image ? "Replace floor plan" : "Upload floor plan",
    });
    button.onclick = () => input.click();
    const box = el("div", { className: "upload" }, button, input);
    const note = el("p", { textContent: error || "PNG, JPEG or SVG. A plan with a white background works best." });
    if (error) { note.className = "error"; note.setAttribute("role", "alert"); }
    box.append(note);
    return box;
  }

  async _uploadPlan(file) {
    this._upload = { busy: true };
    this._render();
    try {
      const body = new FormData();
      body.append("file", await prepareImage(file));
      const response = await this._hass.fetchWithAuth("/api/image/upload", { method: "POST", body });
      if (response.status === 413) throw new Error("This image is too large. The limit is 10 MB.");
      if (!response.ok) throw new Error("Home Assistant didn't accept this image. Try a PNG or JPEG.");
      const { id } = await response.json();
      this._upload = null;
      this._config.image = `/api/image/serve/${id}/original`;
      this._commit();
    } catch (err) {
      const offline = err instanceof TypeError;
      this._upload = { error: offline ? "The upload didn't reach Home Assistant. Check your connection and try again." : err.message };
      this._render();
    }
  }

  _showActive() {
    this.shadowRoot.activeElement?.blur();
    const boxes = this.shadowRoot.querySelectorAll("fieldset");
    const box = this.shadowRoot.querySelector("fieldset.active") || [...boxes].filter((b) => b.dataset.key.startsWith("room")).pop();
    box?.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  _rename(target, input, fallback) {
    target.name = input.value.trim();
    input.closest("fieldset").querySelector("legend").textContent = target.name || fallback;
    const plan = this.shadowRoot.querySelector(".plan");
    if (plan) plan.replaceWith(this._plan());
    this._commit(false);
  }

  _select(target, field, choices, empty, onChange) {
    const select = el("select", {}, new Option(empty, ""));
    if (target[field] && !choices.some(([id]) => id === target[field])) select.append(new Option(target[field], target[field]));
    this._addChoices(select, choices);
    select.value = target[field] || "";
    select.onchange = () => { onChange(select.value); this._commit(); };
    return select;
  }

  _pickers(target, sensors) {
    const fields = [this._sensorField("Temperature sensor",
      this._select(target, "entity", sensors.temperature, "Choose a sensor", (id) => this._choose(target, "entity", "humidity", id)), target.entity)];
    if (sensors.humidity.length || target.humidity) fields.push(this._humidityPicker("Humidity sensor (optional)", target, "humidity", sensors.humidity));
    return fields;
  }

  _humidityPicker(label, target, field, choices) {
    return this._sensorField(label, this._select(target, field, choices, "None", (id) => { if (id) target[field] = id; else delete target[field]; }), target[field]);
  }

  // Card-wide humidity settings, only when Home Assistant has humidity sensors.
  _humidityFields(choices, text) {
    const c = this._config;
    const items = [...c.rooms, ...c.sensors];
    const fields = [];
    if (choices.length || c.outside_humidity) {
      fields.push(this._humidityPicker("Outside humidity (optional)", c, "outside_humidity", choices));
    }
    const missing = items.filter((x) => x.entity && !x.humidity && this._twin(x.entity));
    if (missing.length) {
      const button = el("button", { type: "button", textContent: `Add humidity for ${missing.length} ${missing.length === 1 ? "sensor" : "sensors"}` });
      button.onclick = () => { missing.forEach((x) => { x.humidity = this._twin(x.entity); }); this._commit(); };
      fields.push(el("div", { className: "upload" }, button,
        el("p", { textContent: "These temperature sensors also measure humidity. Adding it shows a switch on the card." })));
    }
    if (c.outside_humidity || items.some((x) => x.humidity)) {
      fields.push(el("div", { className: "row" },
        this._field("Minimum humidity", text("humidity_min", "30", "number")),
        this._field("Maximum humidity", text("humidity_max", "70", "number"))));
    }
    return fields;
  }

  _extra(sensor, i, sensors) {
    const active = this._placing === i;
    const room = this._config.rooms[roomAt(this._config.rooms, sensor)];
    const name = el("input", { type: "text", value: sensor.name || "", placeholder: "By the window" });
    name.onchange = () => this._rename(sensor, name, `Extra sensor ${i + 1}`);
    const place = el("button", { type: "button", className: active ? "main" : "", textContent: active ? "Cancel" : isPlaced(sensor) ? "Move" : "Place on plan" });
    place.onclick = () => { this._placing = active ? -1 : i; this._active = -1; this._render(); };
    const remove = el("button", { type: "button", className: "danger", textContent: "Remove" });
    remove.onclick = () => { this._config.sensors.splice(i, 1); this._placing = -1; this._commit(); };
    const where = !isPlaced(sensor) ? "Not on the plan yet."
      : room ? `In ${room.name || "a room"}.` : "Outside the rooms, so it shows its reading but doesn't change the colours.";
    const box = el("fieldset", { className: active ? "active" : "" },
      el("legend", { textContent: sensor.name || `Extra sensor ${i + 1}` }),
      this._field("Name", name), ...this._pickers(sensor, sensors), el("p", { textContent: where }),
      ...(active ? [this._plan()] : []), el("div", { className: "buttons" }, place, remove));
    box.dataset.key = `sensor-${i}`;
    return box;
  }

  _room(room, i, sensors) {
    const name = el("input", { type: "text", value: room.name || "", placeholder: "Living room" });
    name.onchange = () => this._rename(room, name, `Room ${i + 1}`);

    const active = this._active === i;
    const draw = el("button", { type: "button", textContent: active ? "Done" : hasOutline(room) ? "Edit outline" : "Draw outline" });
    draw.className = active ? "main" : "";
    draw.disabled = !this._config.image;
    draw.onclick = () => { this._active = active ? -1 : i; this._placing = -1; this._render(); };
    const buttons = el("div", { className: "buttons" }, draw);
    if (active && room.points?.length) {
      const undo = el("button", { type: "button", textContent: "Undo corner" });
      undo.onclick = () => { room.points.pop(); this._recentre(room); this._commit(); };
      const clear = el("button", { type: "button", textContent: "Clear" });
      clear.onclick = () => { delete room.points; this._recentre(room); this._commit(); };
      buttons.append(undo, clear);
    }
    const remove = el("button", { type: "button", className: "danger", textContent: "Remove" });
    remove.onclick = () => { this._config.rooms.splice(i, 1); this._active = -1; this._commit(); };
    buttons.append(remove);
    const box = el("fieldset", { className: active ? "active" : "" },
      el("legend", { textContent: room.name || `Room ${i + 1}` }),
      this._field("Name", name), ...this._pickers(room, sensors), ...(active ? [this._plan()] : []), buttons);
    box.dataset.key = `room-${i}`;
    return box;
  }

  _recentre(room) {
    if (!hasOutline(room)) { delete room.x; delete room.y; return; }
    const [x, y] = centre(room.points);
    room.x = round1(x); room.y = round1(y);
  }

  _snap(room, x, y, skip = -1) {
    const near = 1.5;
    for (const other of this._config.rooms) {
      if (other === room) continue;
      for (const [px, py] of other.points || []) {
        if (Math.abs(px - x) < near && Math.abs(py - y) < near) return [px, py];
      }
    }
    (room.points || []).forEach(([px, py], k) => { // straighten walls
      if (k === skip) return;
      if (Math.abs(px - x) < near) x = px;
      if (Math.abs(py - y) < near) y = py;
    });
    return [round1(x), round1(y)];
  }

  _plan() {
    const c = this._config;
    const room = c.rooms[this._active];
    const placing = c.sensors[this._placing];
    if (this._img?.dataset.src !== c.image) { // keep one image so redrawing doesn't flicker
      this._img = el("img", { src: c.image, alt: "Floor plan", draggable: false });
      this._img.dataset.src = c.image;
    }
    const stage = el("div", { className: `stage${room || placing ? " drawing" : ""}` }, this._img);
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("preserveAspectRatio", "none");
    const shapes = c.rooms.map((r, i) => {
      const shape = document.createElementNS(NS, "polygon");
      shape.setAttribute("points", (r.points || []).map((p) => p.join(",")).join(" "));
      if (i === this._active) shape.setAttribute("class", "active");
      svg.append(shape);
      return shape;
    });
    stage.append(svg);

    const at = (e) => {
      const b = stage.getBoundingClientRect();
      const pc = (v) => Math.min(100, Math.max(0, v * 100));
      return [pc((e.clientX - b.left) / b.width), pc((e.clientY - b.top) / b.height)];
    };
    const draggable = (node, move) => {
      node.onclick = (e) => e.stopPropagation();
      node.onpointerdown = (e) => {
        e.preventDefault();
        node.setPointerCapture(e.pointerId);
        let moved = false;
        node.onpointermove = (ev) => {
          moved = true;
          const [x, y] = move(...at(ev));
          node.style.left = `${x}%`; node.style.top = `${y}%`;
        };
        node.onpointerup = node.onpointercancel = () => {
          node.onpointermove = node.onpointerup = node.onpointercancel = null;
          if (moved) this._commit();
        };
      };
    };

    if (room) {
      (room.points || []).forEach(([x, y], k) => {
        const dot = el("div", { className: "dot" });
        dot.style.left = `${x}%`; dot.style.top = `${y}%`;
        draggable(dot, (nx, ny) => {
          room.points[k] = this._snap(room, nx, ny, k);
          this._recentre(room);
          shapes[this._active].setAttribute("points", room.points.map((p) => p.join(",")).join(" "));
          return room.points[k];
        });
        stage.append(dot);
      });
      stage.onclick = (e) => {
        room.points = [...(room.points || []), this._snap(room, ...at(e))];
        this._recentre(room);
        this._commit();
      };
    } else {
      const addTag = (r, text, className, [x, y] = labelPos(r), save = (nx, ny) => { r.x = nx; r.y = ny; }) => {
        const tag = el("div", { className, textContent: text });
        tag.style.left = `${x}%`; tag.style.top = `${y}%`;
        if (placing) tag.style.pointerEvents = "none"; // let the tap reach the plan
        else draggable(tag, (nx, ny) => { const at = [round1(nx), round1(ny)]; save(...at); return at; });
        stage.append(tag);
      };
      c.rooms.forEach((r, i) => addTag(r, r.name || `Room ${i + 1}`, "tag"));
      c.sensors.forEach((x, i) => isPlaced(x) && addTag(x, x.name || `Extra sensor ${i + 1}`, "tag extra"));
      if (c.outside) {
        addTag(null, words(this._hass).out, "tag", outsidePos(c) || [50, 4], (nx, ny) => { c.outside_x = nx; c.outside_y = ny; });
      }
      if (placing) {
        stage.onclick = (e) => {
          [placing.x, placing.y] = at(e).map(round1);
          this._placing = -1;
          this._commit();
        };
      }
    }
    const hint = placing ? `Tap where ${placing.name || "the sensor"} is.` : room
      ? `Tap each corner of ${room.name || "the room"} in order. Drag a corner to adjust it.`
      : c.rooms.length ? "Drag a label to where its sensor is." : "Add a room to start outlining it.";
    return el("div", { className: "plan" }, stage, el("p", { textContent: hint }));
  }
}

const EDITOR_CSS = `
  :host { display: grid; gap: 14px; color: var(--primary-text-color); }
  label { display: grid; gap: 4px; flex: 1; min-width: 0; }
  label span, p { font-size: .85rem; color: var(--secondary-text-color); margin: 0; }
  p { margin-top: 6px; }
  input, select { box-sizing: border-box; width: 100%; min-height: 42px; padding: 8px 10px; font: inherit; font-size: 16px; color: inherit;
    background: var(--card-background-color, #fff); border: 1px solid var(--divider-color, #ccc); border-radius: 6px; }
  .row, .buttons { display: flex; gap: 10px; flex-wrap: wrap; }
  fieldset { scroll-margin-top: 12px; display: grid; gap: 10px; min-width: 0; margin: 0; padding: 12px; border: 1px solid var(--divider-color, #ccc); border-radius: 8px; }
  fieldset.active { border-color: var(--primary-color); }
  legend { padding: 0 6px; font-weight: 500; }
  button { min-height: 40px; padding: 0 14px; font: inherit; color: inherit; cursor: pointer;
    background: var(--secondary-background-color, #eee); border: 0; border-radius: 6px; }
  button.main { background: var(--primary-color, #03a9f4); color: var(--text-primary-color, #fff); }
  button.danger { margin-left: auto; color: var(--error-color, #c62828); }
  button:disabled { opacity: .5; cursor: default; }
  .stage { position: relative; background: #fff; border-radius: 6px; overflow: hidden; user-select: none; -webkit-user-select: none; }
  .drawing { cursor: crosshair; }
  img { display: block; width: 100%; }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  polygon { fill: rgba(90,100,115,.14); stroke: #5a6473; stroke-width: 1.5; vector-effect: non-scaling-stroke; }
  polygon.active { fill: rgba(3,140,220,.22); stroke: #0277bd; stroke-width: 2.5; }
  .dot, .tag { position: absolute; transform: translate(-50%, -50%); touch-action: none; cursor: grab; }
  .dot { width: 28px; height: 28px; }
  .dot::after { content: ""; position: absolute; inset: 7px; border-radius: 50%; background: #0277bd; border: 2px solid #fff; }
  .tag.extra { background: #0277bd; color: #fff; border-color: #0277bd; z-index: 1; }
  .upload { display: grid; gap: 2px; justify-items: start; }
  .error { color: var(--error-color, #c62828); }
  h3 { margin: 10px 0 -6px; font-size: 1.05rem; font-weight: 500; }
  .tag { padding: 4px 8px; font-size: 12px; background: #fff; color: #1c1f24; border: 1px solid #5a6473; border-radius: 6px; white-space: nowrap; }
`;

if (!customElements.get("home-temperatures-heatmap-card")) {
  customElements.define("home-temperatures-heatmap-card", HomeTemperaturesHeatmapCard);
  customElements.define("home-temperatures-heatmap-card-editor", HomeTemperaturesHeatmapCardEditor);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "home-temperatures-heatmap-card",
    name: "Home Temperatures Heatmap Card",
    description: "Live room temperatures and humidity painted over your floor plan, with 24 hour playback.",
    preview: false,
  });
}
