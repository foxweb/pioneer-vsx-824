const INPUTS = {
  "01": "CD",
  "02": "Tuner",
  "04": "DVD",
  "05": "TV",
  "06": "Sat/Cable",
  "17": "iPod/USB",
  "19": "HDMI",
  "25": "Blu-ray",
  "38": "Net Radio",
  "44": "Mediaserver",
  "45": "Favorites",
  "46": "AirPlay",
  "47": "DMR",
  "48": "MHL",
  "49": "Game",
  "53": "Spotify",
  "56": "Bluetooth",
};

const INPUT_ICONS = {
  "01": "💿",
  "02": "📻",
  "04": "📀",
  "05": "📺",
  "06": "📡",
  "19": "🖥️",
  "25": "📀",
  "38": "🌐",
  "44": "🗂️",
  "45": "⭐",
  "49": "🎮",
};

const PASSIVE = new Set(["46", "47", "53"]);

const power = document.querySelector("#power");
const db = document.querySelector("#db");
const dbAux = document.querySelector("#db-aux");
const source = document.querySelector("#source");
const display = document.querySelector("#display");
const model = document.querySelector("#model");
const link = document.querySelector("#link");
const volume = document.querySelector("#volume");
const inputs = document.querySelector("#inputs");
const log = document.querySelector("#log");
const raw = document.querySelector("#raw-cmd");

const state = { power: "", volume: null, mute: "", source: "", online: false };
const screen = {
  type: "",
  title: "",
  canReturn: false,
  count: 0,
  start: 1,
  end: 1,
  total: 0,
  lines: [],
};
const screenTitle = document.querySelector("#screen-title");
const screenList = document.querySelector("#screen-list");
const nowPlaying = document.querySelector("#now");
const song = document.querySelector("#song");
const songText = document.querySelector("#song-text");
const station = document.querySelector("#station");
const bitrate = document.querySelector("#bitrate");
const elapsed = document.querySelector("#elapsed");
const logLines = [];
const clock = { seconds: null, at: 0 };
let holdNow = false;
let lastServerTime = "";
let listHoldLines = [];

function listModeActive() {
  return screen.type === "01" && screen.total > 0;
}

function listPaintLines() {
  const ready = screen.lines.length > 0 && (!screen.count || screen.lines.length >= screen.count);
  if (ready) listHoldLines = screen.lines;
  return listHoldLines.length ? listHoldLines : screen.lines;
}

function lockDisplayMenuHeight() {
  display.classList.add("menu-mode");
  const height = Math.ceil(display.getBoundingClientRect().height);
  const locked = parseFloat(display.style.minHeight) || 0;
  if (height > locked) display.style.minHeight = height + "px";
}

function unlockDisplayMenuHeight() {
  display.classList.remove("menu-mode");
  display.style.minHeight = "";
}

function resetListHold() {
  listHoldLines = [];
}

function internalToUser(internal) {
  if (internal <= 0) return 0;
  return Math.min(70, Math.floor(internal / 2));
}

function decibelText(internal) {
  if (internal === 0) return "MIN";
  const decibels = (internal - 161) / 2;
  const sign = decibels > 0 ? "+" : "";
  return sign + String(Math.trunc(decibels)) + " dB";
}

function paintVolume(userLevel, internal) {
  db.textContent = userLevel === null ? "—" : String(userLevel);
  dbAux.textContent = internal === null ? "" : decibelText(internal);
}

function sourceName(code) {
  return INPUTS[code] || ("Вход " + code);
}

function render() {
  const on = state.power === "PWR0";
  display.classList.toggle("off", !on);
  power.textContent = on ? "" : state.power === "PWR2" ? "Standby" : state.power === "PWR1" ? "Выключен" : "—";
  power.classList.toggle("on", on);
  power.setAttribute("aria-label", on ? "Включён" : power.textContent || "Питание");
  const shownInternal = displayedInternal !== null ? displayedInternal : state.volume;
  paintVolume(shownInternal === null ? null : internalToUser(shownInternal), shownInternal);
  const muted = state.mute === "MUT0";
  source.replaceChildren();
  if (!state.source) {
    source.textContent = "вход не известен";
    source.removeAttribute("aria-label");
  } else {
    const name = sourceName(state.source);
    source.append(document.createTextNode(name));
    if (muted) {
      const mark = document.createElement("span");
      mark.className = "mute-mark";
      mark.textContent = "🔇";
      mark.setAttribute("aria-hidden", "true");
      source.append(mark);
      source.setAttribute("aria-label", name + ", без звука");
    } else {
      source.removeAttribute("aria-label");
    }
  }
  document.querySelector("#mute-btn").classList.toggle("active", muted);
  song.classList.toggle("playing", songText.textContent !== "" && screen.type === "02");
  song.classList.toggle("muted", muted);
  document.querySelector("#power-btn").classList.toggle("active", on);
  if (state.volume !== null && !volumeDrag && volumeGoal === null) {
    volume.value = String(internalToUser(state.volume));
  }
  volume.disabled = !state.online;
  for (const button of document.querySelectorAll("button")) {
    button.disabled = !state.online;
  }
  for (const button of inputs.querySelectorAll("button")) {
    button.classList.toggle("active", button.dataset.code === state.source);
  }
}

function escapeHtml(text) {
  return text.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[char]));
}

function remember(line) {
  logLines.push(line);
  if (logLines.length > 8) logLines.shift();
  log.innerHTML = logLines
    .map((item) => {
      const className = item.startsWith("E0") ? "err" : "";
      return `<span class="${className}">${escapeHtml(item)}</span>`;
    })
    .join("\n");
}

function pad5(value) {
  return String(value).padStart(5, "0");
}

function applyScreen(line) {
  if (line.startsWith("GBP")) {
    screen.count = Number(line.slice(3)) || 0;
    screen.lines = [];
    return;
  }
  if (line.startsWith("GCP")) {
    screen.type = line.slice(3, 5);
    screen.canReturn = line[8] === "1";
    const quoted = line.match(/"([^"]*)"/);
    screen.title = quoted ? quoted[1] : "";
    return;
  }
  if (line.startsWith("GDP")) {
    const body = line.slice(3);
    screen.start = Number(body.slice(0, 5)) || 1;
    screen.end = Number(body.slice(5, 10)) || 1;
    screen.total = Number(body.slice(10, 15)) || 0;
    return;
  }
  if (!line.startsWith("GEP")) return;
  const match = line.match(/^GEP(\d{2})(\d)(\d{2})"(.*)"$/);
  if (!match) return;
  const row = {
    row: Number(match[1]),
    focus: match[2],
    kind: match[3],
    text: match[4],
  };
  const index = screen.lines.findIndex((item) => item.row === row.row);
  if (index >= 0) screen.lines[index] = row;
  else screen.lines.push(row);
  screen.lines.sort((a, b) => a.row - b.row);
  if (row.kind === "23") syncClock(row.text);
}

function parseClock(text) {
  const parts = String(text).split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  const numbers = parts.map((part) => Number(part));
  if (numbers.some((number) => !Number.isInteger(number) || number < 0)) return null;
  if (numbers.length === 2) return numbers[0] * 60 + numbers[1];
  return numbers[0] * 3600 + numbers[1] * 60 + numbers[2];
}

function formatClock(total) {
  const seconds = Math.max(0, Math.floor(total));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  if (hours) return hours + ":" + String(minutes).padStart(2, "0") + ":" + rest;
  return minutes + ":" + rest;
}

function shownSeconds() {
  if (clock.seconds === null) return null;
  return clock.seconds + Math.floor((Date.now() - clock.at) / 1000);
}

function syncClock(text) {
  const parsed = parseClock(text);
  if (parsed === null) return;
  if (clock.seconds !== null && text === lastServerTime) return;
  lastServerTime = text;
  clock.seconds = parsed;
  clock.at = Date.now();
}

function focusedAbsolute() {
  const focused = listPaintLines().find((line) => line.focus === "1");
  if (!focused) return screen.start || 1;
  return screen.start + focused.row - 1;
}

function lineText(kind) {
  const line = screen.lines.find((item) => item.kind === kind && item.text);
  return line ? line.text : "";
}

function clearPlayback() {
  holdNow = false;
  screen.type = "";
  screen.title = "";
  screen.canReturn = false;
  screen.count = 0;
  screen.total = 0;
  screen.lines = [];
  clock.seconds = null;
  lastServerTime = "";
  songText.textContent = "";
  station.textContent = "";
  bitrate.textContent = "";
  elapsed.textContent = "";
  song.classList.remove("playing");
  screenTitle.textContent = "";
  nowPlaying.hidden = true;
  screenList.replaceChildren();
  screenList.hidden = true;
  resetListHold();
  unlockDisplayMenuHeight();
}

function renderNow() {
  const channel = lineText("32");
  const track = lineText("20");
  const namedStation = lineText("33");
  songText.textContent = channel || track;
  station.textContent = namedStation || (channel ? track : lineText("21"));
  bitrate.textContent = lineText("29");
  const seconds = lineText("23") ? shownSeconds() : null;
  elapsed.textContent = seconds === null ? "" : formatClock(seconds);
  if (songText.textContent || station.textContent || bitrate.textContent || elapsed.textContent) {
    holdNow = true;
  }
  nowPlaying.hidden = !holdNow;
}

function renderScreen() {
  const listMode = listModeActive();
  if (state.power !== "PWR0" || (state.source !== "38" && state.source !== "45" && !listMode)) {
    holdNow = false;
    clock.seconds = null;
    lastServerTime = "";
    songText.textContent = "";
    station.textContent = "";
    bitrate.textContent = "";
    elapsed.textContent = "";
    song.classList.remove("playing");
    screenTitle.textContent = "";
    nowPlaying.hidden = true;
    screenList.hidden = true;
    resetListHold();
    unlockDisplayMenuHeight();
    return;
  }
  screenTitle.textContent = listMode
    ? [screen.title, focusedAbsolute() + " / " + screen.total].filter(Boolean).join(" · ")
    : screen.title;
  nowPlaying.hidden = listMode;
  screenList.hidden = !listMode;
  if (!listMode) {
    resetListHold();
    unlockDisplayMenuHeight();
    renderNow();
    return;
  }
  lockDisplayMenuHeight();
  const lines = listPaintLines();
  if (!lines.length) return;
  screenList.replaceChildren();
  for (const line of lines) {
    if (!line.text && line.focus !== "1") continue;
    const label = (line.kind === "01" ? "▸ " : "") + (line.text || "—");
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.classList.toggle("focus", line.focus === "1");
    button.classList.toggle("dim", line.focus === "9");
    button.addEventListener("click", () => openAbsolute(screen.start + line.row - 1));
    item.appendChild(button);
    screenList.appendChild(item);
  }
  lockDisplayMenuHeight();
}

async function moveList(delta) {
  if (screen.type !== "01" || screen.total < 1) {
    await send(delta < 0 ? "CUP" : "CDN");
    return;
  }
  const current = focusedAbsolute();
  const next = Math.min(screen.total, Math.max(1, current + delta));
  if (next === current) return;
  await send(pad5(next) + "GGP");
  await send("?GAP");
}

async function openAbsolute(index) {
  await send(pad5(index) + "GGP");
  await send("30PB");
  await send("?GAP");
}

async function enterScreen() {
  if (screen.type === "01" && screen.total > 0) {
    await openAbsolute(focusedAbsolute());
    return;
  }
  await send("CEN");
}

async function backScreen() {
  if (screen.canReturn || screen.type === "01" || screen.type === "02") {
    await send("31PB");
    await send("?GAP");
    return;
  }
  await send("CRT");
}

function apply(line) {
  if (line === "R" || line.startsWith("BRIDGE")) return;
  if (line.startsWith("PWR")) {
    const previous = state.power;
    state.power = line;
    if (previous === "PWR0" && line !== "PWR0") clearPlayback();
    else if (previous && previous !== "PWR0" && line === "PWR0") send("?GAP");
  }
  else if (line.startsWith("VOL")) {
    state.volume = Number(line.slice(3));
    if (volumeGoal !== null && state.volume === volumeGoal) {
      volumeGoal = null;
      displayedInternal = state.volume;
    } else if (volumeGoal === null) {
      displayedInternal = state.volume;
    }
  } else if (line.startsWith("TX ")) {
    stepDisplayed(line.slice(3));
    return;
  }
  else if (line.startsWith("MUT")) state.mute = line;
  else if (line.startsWith("FN")) {
    const code = line.slice(2);
    if (code !== state.source) {
      if (state.source === "38") clearPlayback();
      send("?GAP");
    }
    state.source = code;
  } else if (line.startsWith("GBP") || line.startsWith("GCP") || line.startsWith("GDP") || line.startsWith("GEP")) {
    applyScreen(line);
    renderScreen();
  }
  else if (line.startsWith("RGD")) {
    const match = line.match(/<([^>]*)>/g);
    if (match && match[1]) {
      const name = match[1].slice(1, -1).trim().split("/")[0];
      model.textContent = "Pioneer " + name;
    }
  } else if (line.startsWith("RGF")) {
    buildInputs(line.slice(3));
  }
  remember(line);
  render();
}

function usbIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("usb-icon");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M15 7v4h1v2h-3V5h2l-3-4-3 4h2v8H8v-2.07c.7-.37 1.2-1.08 1.2-1.93 0-1.21-.99-2.2-2.2-2.2S4.8 7.79 4.8 9c0 .85.5 1.56 1.2 1.93V13c0 1.11.89 2 2 2h3v3.05c-.71.37-1.2 1.1-1.2 1.95 0 1.22.99 2.2 2.2 2.2s2.2-.98 2.2-2.2c0-.85-.49-1.58-1.2-1.95V15h3c1.11 0 2-.89 2-2v-2h1V7h-4z");
  svg.append(path);
  return svg;
}

function androidIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("android-icon");
  const body = document.createElementNS("http://www.w3.org/2000/svg", "path");
  body.setAttribute("d", "M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85-.29-.15-.65-.06-.83.22l-1.88 3.24a11.43 11.43 0 0 0-8.94 0L5.65 5.67c-.19-.29-.58-.38-.87-.2-.28.18-.37.54-.22.83L6.4 9.48C3.3 11.25 1.28 14.44 1 18h22c-.28-3.56-2.3-6.75-5.4-8.52z");
  const leftEye = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  leftEye.setAttribute("class", "eye");
  leftEye.setAttribute("cx", "7");
  leftEye.setAttribute("cy", "14");
  leftEye.setAttribute("r", "1.25");
  const rightEye = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  rightEye.setAttribute("class", "eye");
  rightEye.setAttribute("cx", "17");
  rightEye.setAttribute("cy", "14");
  rightEye.setAttribute("r", "1.25");
  svg.append(body, leftEye, rightEye);
  return svg;
}

function bluetoothIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("bt-icon");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M17.71 7.71 12 2h-1v7.59L6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 11 14.41V22h1l5.71-5.71-4.3-4.29 4.3-4.29zM13 5.83l1.88 1.88L13 9.59V5.83zm1.88 10.46L13 18.17v-3.76l1.88 1.88z");
  svg.append(path);
  return svg;
}

function buildInputs(bitmap) {
  inputs.replaceChildren();
  for (let index = 0; index < bitmap.length; index += 1) {
    if (bitmap[index] === "0") continue;
    const code = String(index).padStart(2, "0");
    if (!INPUTS[code] || PASSIVE.has(code)) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.code = code;
    if (code === "17") {
      button.append(usbIcon(), document.createTextNode("\u00A0" + sourceName(code)));
    } else if (code === "48") {
      button.append(androidIcon(), document.createTextNode("\u00A0" + sourceName(code)));
    } else if (code === "56") {
      button.append(bluetoothIcon(), document.createTextNode("\u00A0" + sourceName(code)));
    } else {
      const icon = INPUT_ICONS[code];
      button.textContent = icon ? icon + "\u00A0" + sourceName(code) : sourceName(code);
    }
    button.addEventListener("click", () => send(code + "FN"));
    inputs.appendChild(button);
  }
  render();
}

async function send(command) {
  const response = await fetch("/api/command", { method: "POST", body: command });
  if (!response.ok) remember("E04 " + command);
}

document.querySelector("#power-btn").addEventListener("click", () => {
  send(state.power === "PWR0" ? "PF" : "PO");
});

document.querySelector("#mute-btn").addEventListener("click", () => {
  send(state.mute === "MUT0" ? "MF" : "MO");
});

document.querySelector("#vol-down").addEventListener("click", () => stepVolume(-1));
document.querySelector("#vol-up").addEventListener("click", () => stepVolume(1));

let volumeDrag = false;
let volumeGoal = null;
let displayedInternal = null;

function stepDisplayed(command) {
  if (command !== "VU" && command !== "VD") return;
  const base = displayedInternal !== null ? displayedInternal : state.volume;
  if (base === null) return;
  const delta = command === "VU" ? 2 : -2;
  displayedInternal = Math.max(0, Math.min(141, base + delta));
  paintVolume(internalToUser(displayedInternal), displayedInternal);
}

function requestVolume(userLevel) {
  if (state.volume === null) return;
  const from = volumeGoal === null ? state.volume : volumeGoal;
  const steps = userLevel - internalToUser(from);
  if (steps === 0) return;
  volumeGoal = Math.max(0, Math.min(141, from + steps * 2));
  const command = steps > 0 ? "VU" : "VD";
  for (let index = 0; index < Math.abs(steps); index += 1) send(command);
}

function stepVolume(direction) {
  if (state.volume === null) {
    send(direction < 0 ? "VD" : "VU");
    return;
  }
  const from = volumeGoal === null ? state.volume : volumeGoal;
  requestVolume(Math.max(0, Math.min(70, internalToUser(from) + direction)));
}

volume.addEventListener("pointerdown", () => {
  volumeDrag = true;
});
volume.addEventListener("input", () => {
  volumeDrag = true;
  requestVolume(Number(volume.value));
});
volume.addEventListener("change", () => {
  volumeDrag = false;
  requestVolume(Number(volume.value));
  if (volumeGoal !== null) volume.value = String(internalToUser(volumeGoal));
});

document.querySelector("#raw").addEventListener("submit", (event) => {
  event.preventDefault();
  const command = raw.value.trim().toUpperCase();
  if (!command) return;
  send(command);
  raw.value = "";
});

for (const button of document.querySelectorAll("[data-cmd]")) {
  button.addEventListener("click", () => send(button.dataset.cmd));
}

setInterval(() => {
  if (state.power !== "PWR0" || clock.seconds === null || nowPlaying.hidden) return;
  const node = elapsed;
  const seconds = shownSeconds();
  if (!node || seconds === null) return;
  node.textContent = formatClock(seconds);
}, 1000);

document.querySelector("#nav-up").addEventListener("click", () => moveList(-1));
document.querySelector("#nav-down").addEventListener("click", () => moveList(1));
document.querySelector("#nav-enter").addEventListener("click", () => enterScreen());
document.querySelector("#nav-right").addEventListener("click", () => {
  if (screen.type === "01") enterScreen();
  else send("CRI");
});
document.querySelector("#nav-left").addEventListener("click", () => backScreen());
document.querySelector("#nav-back").addEventListener("click", () => backScreen());

function isTypingTarget(target) {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

document.addEventListener("keydown", (event) => {
  if (isTypingTarget(event.target) || !state.online) return;
  if (event.key === "ArrowUp") {
    event.preventDefault();
    stepVolume(1);
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    stepVolume(-1);
  } else if (event.key === "m" || event.key === "M") {
    event.preventDefault();
    send(state.mute === "MUT0" ? "MF" : "MO");
  }
});

const events = new EventSource("/events");
events.onmessage = (event) => {
  const line = event.data;
  if (line.startsWith("BRIDGE connected")) {
    state.online = true;
    link.textContent = "online";
    link.classList.add("on");
    render();
    return;
  }
  if (line.startsWith("BRIDGE disconnected")) {
    state.online = false;
    link.textContent = "offline";
    link.classList.remove("on");
    render();
    remember(line);
    return;
  }
  apply(line);
};
events.onerror = () => {
  state.online = false;
  link.textContent = "offline";
  link.classList.remove("on");
  render();
};
