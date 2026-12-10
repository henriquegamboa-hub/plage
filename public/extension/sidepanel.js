/**
 * Interface du side panel. Le même fichier tourne dans Chrome
 * et, sans `chrome.runtime`, dans le banc d'essai (iframe).
 */
import {
  DEFAULT_SETTINGS,
  bindingsFor,
  cellsFromPayload,
  chordDot,
  dotsFromMask,
  helpText,
  isNumpadCode,
  numpadCommand,
  rawDots,
} from "./braille-core.js";
import { ENCODE_MODES, PRESS_TEMPOS, createChordInput } from "./chord-input.js";

const chromeApi = globalThis.chrome;
const EXTENSION = Boolean(chromeApi?.runtime?.id);

async function ensurePageScripts(tabId) {
  if (tabId == null || !EXTENSION || !chromeApi.scripting?.executeScript) return;
  const target = { tabId };
  try {
    await chromeApi.scripting.executeScript({
      target,
      files: ["hid-device.js"],
      world: "MAIN",
    });
  } catch {
    return;
  }
  try {
    await chromeApi.scripting.executeScript({ target, files: ["content.js"] });
  } catch {
    /* monde isolé indisponible sur cet onglet */
  }
}

async function injectOpenPages() {
  if (!EXTENSION || !chromeApi.tabs?.query) return;
  let tabs = [];
  try {
    tabs = await chromeApi.tabs.query({});
  } catch {
    return;
  }
  for (const tab of tabs) {
    if (tab.id == null) continue;
    const url = tab.url || "";
    if (url && !/^https?:/i.test(url)) continue;
    await ensurePageScripts(tab.id);
  }
}

async function activeTabId() {
  const queries = [
    { active: true, currentWindow: true },
    { active: true, lastFocusedWindow: true },
  ];
  for (const query of queries) {
    try {
      const [tab] = await chromeApi.tabs.query(query);
      if (tab && tab.id != null) return tab.id;
    } catch {
      /* le panneau n’a pas toujours de fenêtre d’onglets */
    }
  }
  return null;
}

const $ = (id) => document.getElementById(id);
const DOT_ORDER = [1, 4, 2, 5, 3, 6, 7, 8];
const MODE_IDS = new Set(ENCODE_MODES.map((entry) => entry.id));
const TEMPO_MS = new Set(PRESS_TEMPOS.map((entry) => entry.ms));
const IDLE_HINT = {
  release: "Maintenez, puis relâchez.",
  press: "L’accord s’écrit à l’appui.",
  "toggle-release": "Relâchez la dernière touche.",
  "toggle-button": "Puis le bouton Encoder.",
};

const state = {
  settings: { ...DEFAULT_SETTINGS },
  bindings: bindingsFor(DEFAULT_SETTINGS.keymap),
  cells: [],
  text: "",
  cursor: null,
  cursorCell: null,
  offset: 0,
  origin: "vide",
  sourceLabel: "",
  fromHid: false,
  tabId: null,
  lastDetail: null,
};

let previewDots = [];
let liveChar = false;
let unknownTimer = 0;
let unknownUntil = 0;

const chords = createChordInput({
  resolve(raw) {
    const dots = rawDots(raw);
    return dots.length ? { dots } : null;
  },
  onPreview(next) {
    previewDots = next;
    renderWriteState();
  },
  onProvisional(hit) {
    if (liveChar && hit) {
      perform({ action: "backspace" }, "chord");
      perform({ action: "insert", dots: hit.dots }, "chord");
    } else if (liveChar && !hit) {
      perform({ action: "backspace" }, "chord");
      liveChar = false;
    } else if (!liveChar && hit) {
      perform({ action: "insert", dots: hit.dots }, "chord");
      liveChar = true;
    }
  },
  onCommit(hit) {
    clearUnknown();
    liveChar = false;
    perform({ action: "insert", dots: hit.dots }, "chord");
  },
  onUnknown() {
    showUnknown();
  },
  onLock() {
    liveChar = false;
  },
});

function clearUnknown() {
  unknownUntil = 0;
  window.clearTimeout(unknownTimer);
}

function showUnknown() {
  unknownUntil = Date.now() + 900;
  window.clearTimeout(unknownTimer);
  renderWriteState();
  unknownTimer = window.setTimeout(() => {
    unknownUntil = 0;
    renderWriteState();
  }, 900);
}

function defaultEncodeMode() {
  const narrow = window.matchMedia("(max-width: 767px)").matches;
  const touch = window.matchMedia("(pointer: coarse) and (max-width: 1024px)").matches;
  return narrow || touch ? "toggle-button" : "release";
}

function adoptSettings(stored) {
  const bag = stored && typeof stored === "object" ? stored : null;
  const hadMode = bag && typeof bag.encodeMode === "string" && MODE_IDS.has(bag.encodeMode);
  state.settings = { ...DEFAULT_SETTINGS, ...(bag || {}) };
  delete state.settings.table;
  if (!hadMode || !MODE_IDS.has(state.settings.encodeMode))
    state.settings.encodeMode = defaultEncodeMode();
  const tempo = Number(state.settings.tempo);
  state.settings.tempo = TEMPO_MS.has(tempo) ? tempo : 0;
  clearUnknown();
  chords.setTempo(state.settings.tempo);
  chords.setMode(state.settings.encodeMode);
}

function maxOffset() {
  return Math.max(0, state.cells.length - state.settings.cellCount);
}

function clampOffset() {
  state.offset = Math.max(0, Math.min(state.offset, maxOffset()));
}

function revealCursor() {
  let idx = state.cursorCell;
  if (idx == null && state.cursor != null) {
    idx = state.cells.findIndex(
      (c) => c.textIndex === state.cursor && c.kind !== "cap" && c.kind !== "num",
    );
    if (idx < 0 && state.cursor === state.text.length) idx = state.cells.length;
  }
  if (idx == null || idx < 0) {
    clampOffset();
    return;
  }
  const size = state.settings.cellCount;
  if (idx < state.offset || idx >= state.offset + size) {
    state.offset = Math.min(maxOffset(), Math.floor(idx / size) * size);
  }
}

function labelOf(cell) {
  const hook = globalThis.VisAVisRender;
  if (hook && typeof hook.labelText === "function") {
    try {
      const value = hook.labelText(cell);
      if (typeof value === "string") return value;
    } catch {
      /* un hook défaillant ne doit pas casser la ligne */
    }
  }
  return cell.label;
}

function statusText() {
  const total = state.cells.length;
  const from = total ? state.offset + 1 : 0;
  const to = Math.min(total, state.offset + state.settings.cellCount);
  const who =
    state.origin === "page"
      ? state.sourceLabel || "page"
      : state.origin === "selection"
        ? "sélection"
        : state.origin === "vide"
          ? "en attente"
          : state.origin;
  const cur = state.cursor == null ? "" : ` · curseur ${state.cursor}`;
  return `${who} · ${from}–${to} / ${total}${cur}`;
}

function stamp() {
  const now = new Date();
  return [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

function quoteText(text) {
  const raw = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return "(vide)";
  return `«${raw.length > 60 ? raw.slice(0, 60) + "…" : raw}»`;
}

function rememberTrace(direction, who, summary) {
  const list = $("trace");
  if (!list) return;
  const item = document.createElement("li");
  item.textContent = `${stamp()}  ${direction}  ${who}  ${summary}`;
  list.prepend(item);
  while (list.children.length > 30) list.lastElementChild.remove();
}

function traceUpdate(detail, origin, via) {
  const payload = detail && typeof detail === "object" ? detail : {};
  const source =
    typeof payload.source === "string" && payload.source ? payload.source : origin || "sans source";
  let summary = "(vide)";
  if (Array.isArray(payload.cells)) summary = `${payload.cells.length} cellules`;
  else if (typeof payload.braille === "string" && payload.braille) summary = "braille brut";
  else if (typeof payload.text === "string" && payload.text) summary = quoteText(payload.text);
  rememberTrace("←", `${via || "reçu"} · ${source}`, summary);
}

function traceAction(detail) {
  const action = detail && detail.action ? detail.action : "?";
  const source = detail && detail.source ? detail.source : "panneau";
  let extra = "";
  if (detail && Array.isArray(detail.dots) && detail.dots.length)
    extra = " " + detail.dots.join("-");
  else if (detail && detail.dot != null) extra = ` point ${detail.dot}`;
  else if (detail && detail.cell != null) extra = ` cellule ${Number(detail.cell) + 1}`;
  rememberTrace("→", `${source} · onglet ${state.tabId ?? "?"}`, action + extra);
}

function present(detail, origin, reveal, via) {
  traceUpdate(detail, origin, via);
  // Une ligne HID est déjà la fenêtre : pas de second décalage, pas de verrou « clavier ».
  if (via === "hid") {
    state.fromHid = true;
    state.lastDetail = detail && typeof detail === "object" ? detail : null;
    const norm = cellsFromPayload(detail);
    state.cells = norm.cells;
    state.text = "";
    state.cursor = null;
    state.cursorCell = null;
    state.offset = 0;
    state.origin = origin || "page";
    state.sourceLabel = "";
    render();
    return;
  }
  const source = detail && typeof detail.source === "string" ? detail.source : "";
  // Après un envoi du clavier, la ligne ne montre plus que ce message.
  if (source !== "clavier" && state.sourceLabel === "clavier") return;
  state.fromHid = false;
  state.lastDetail = detail && typeof detail === "object" ? detail : null;
  applyNormalized(cellsFromPayload(detail), origin, reveal);
  if (source === "clavier") {
    state.offset = 0;
    clampOffset();
    render();
  }
}

function applyNormalized(norm, origin, reveal) {
  const textChanged = norm.text !== state.text;
  const cursorChanged = norm.cursor !== state.cursor || norm.cursorCell !== state.cursorCell;
  state.cells = norm.cells;
  state.text = norm.text;
  state.cursor = norm.cursor;
  state.cursorCell = norm.cursorCell;
  state.origin = origin;
  state.sourceLabel = norm.sourceLabel || "";
  if (reveal || textChanged || cursorChanged) revealCursor();
  else clampOffset();
  render();
}

function cellAbs(windowIndex) {
  return state.cells[state.offset + windowIndex] || null;
}

function buildDetail(partial, source, edge) {
  const windowIndex = Number.isInteger(partial.cell) ? partial.cell : null;
  const shown = windowIndex == null ? null : cellAbs(windowIndex);
  const textIndex = shown && shown.textIndex >= 0 ? shown.textIndex : null;
  return {
    action: partial.action,
    cell: windowIndex,
    absoluteCell: windowIndex == null ? null : state.offset + windowIndex,
    textIndex,
    key: partial.name || null,
    dot: Number.isInteger(partial.dot) ? partial.dot : null,
    offset: state.offset,
    cellCount: state.settings.cellCount,
    source,
    label: shown ? labelOf(shown) : null,
    unicode: shown ? shown.unicode : null,
    dots: Array.isArray(partial.dots)
      ? rawDots(partial.dots)
      : shown
        ? dotsFromMask(shown.mask)
        : null,
    text: null,
    edge: !!edge,
  };
}

function flash(button) {
  if (!button) return;
  button.classList.add("is-down");
  window.setTimeout(() => button.classList.remove("is-down"), 140);
}

function perform(partial, source) {
  if (
    source !== "chord" &&
    (partial.action === "backspace" || partial.action === "space" || partial.action === "insert")
  ) {
    liveChar = false;
  }
  if (partial.action === "dot") {
    traceAction(buildDetail(partial, source, false));
    return;
  }
  let edge = false;
  // La page qui parle HID possède la fenêtre. Le panneau ne la décale pas une seconde fois.
  if (!state.fromHid && (partial.action === "pan-left" || partial.action === "pan-right")) {
    const before = state.offset;
    const step = state.settings.cellCount;
    if (partial.action === "pan-left") state.offset = Math.max(0, state.offset - step);
    else state.offset = Math.min(maxOffset(), state.offset + step);
    edge = state.offset === before;
  } else if (!state.fromHid && partial.action === "home") {
    edge = state.offset === 0;
    state.offset = 0;
  } else if (!state.fromHid && partial.action === "end") {
    const end = maxOffset();
    edge = state.offset === end;
    state.offset = end;
  }
  const detail = buildDetail(partial, source, edge);
  render();
  const selector =
    partial.action === "routing"
      ? `.route[data-cell="${partial.cell}"]`
      : partial.action === "dot"
        ? `[data-action="dot"][data-dot="${partial.dot}"]`
        : partial.action === "function"
          ? `[data-action="function"][data-name="${partial.name}"]`
          : `[data-action="${partial.action}"]`;
  flash(document.querySelector(selector));
  transport.sendAction(detail);
}

function runBinding(binding, source) {
  if (!binding) return;
  if (chords.held() && binding.action === "space") return;
  if (binding.action === "routing") {
    if (!Number.isInteger(binding.cell) || binding.cell >= state.settings.cellCount) return;
    perform({ action: "routing", cell: binding.cell }, source);
    return;
  }
  if (binding.action === "function") {
    perform({ action: "function", name: binding.name }, source);
    return;
  }
  if (binding.action === "dot") {
    perform({ action: "dot", dot: binding.dot, name: binding.name }, source);
    return;
  }
  perform({ action: binding.action }, source);
}

function setKeyboard(on) {
  if (!on && state.settings.keyboard) chords.cancel();
  state.settings.keyboard = on;
  persist();
  renderChrome();
}

function takeNumpad(event, prevent) {
  if (!state.settings.keyboard || !isNumpadCode(event.code)) return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  if (prevent) {
    event.preventDefault();
    event.stopPropagation();
  }
  const dot = chordDot(event.code);
  if (dot != null) {
    if (!event.repeat) chords.press(event.code, dot);
    return true;
  }
  if (!event.repeat) {
    const command = numpadCommand(event.code);
    if (command) runBinding(command, "keyboard");
  }
  return true;
}

function handleKey(event, prevent) {
  if (takeNumpad(event, prevent)) return true;
  if (
    event.key === "Escape" &&
    state.settings.keyboard &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey
  ) {
    if (prevent) {
      event.preventDefault();
      event.stopPropagation();
    }
    setKeyboard(false);
    return true;
  }
  return false;
}

function renderChrome() {
  const on = state.settings.keyboard;
  document.documentElement.dataset.keyboard = on ? "on" : "off";
  $("led").classList.toggle("on", on);
  $("kbdToggle").querySelector(".led").classList.toggle("on", on);
  $("kbdToggle").setAttribute("aria-pressed", on ? "true" : "false");
  $("kbdToggle").setAttribute(
    "aria-label",
    on ? "Mapping clavier activé" : "Mapping clavier inactif",
  );
  $("kbdToggle").title = on
    ? "Couper le pavé numérique. Échap le coupe aussi."
    : "Capturer le pavé numérique : 1 à 8 sont les points, comme les boutons.";
  $("kbdToggleLabel").textContent = on ? "Activé" : "Inactif";
  $("kbdFlag").hidden = !on;
  const help = $("keymapHelp");
  help.hidden = !on;
  help.textContent = helpText(state.settings.keymap);
  $("cellCount").value = String(state.settings.cellCount);
  $("renderMode").value = state.settings.renderMode;
  $("keymap").value = state.settings.keymap;
  $("follow").checked = !!state.settings.followFocus;
  $("status").textContent = statusText();
  const who = state.sourceLabel || (state.origin === "vide" ? "" : state.origin);
  const codes = state.cells
    .map((cell) => {
      const list = dotsFromMask(cell.mask);
      return list.length ? list.join("-") : "∅";
    })
    .join(" ");
  $("received").textContent = codes
    ? `${who ? who + " · " : ""}${codes.length > 80 ? codes.slice(0, 80) + "…" : codes}`
    : state.text
      ? `Texte reçu${who ? " · " + who : ""} : ${quoteText(state.text)}`
      : "(vide)";
  $("line").dataset.render = state.settings.renderMode;
}

function renderLine() {
  const line = $("line");
  line.replaceChildren();
  const count = state.settings.cellCount;
  const showPins = state.settings.showCursorPins !== false && !state.fromHid;
  for (let i = 0; i < count; i++) {
    const abs = state.offset + i;
    const shown = state.cells[abs] || {
      mask: 0,
      unicode: "\u2800",
      label: "",
      textIndex: -1,
      kind: "space",
    };
    const atEnd =
      state.cursor != null &&
      state.cursor === state.text.length &&
      state.text.length > 0 &&
      abs === state.cells.length;
    const isCursor =
      (state.cursorCell != null && abs === state.cursorCell) ||
      (state.cursor != null &&
        shown.textIndex === state.cursor &&
        shown.textIndex >= 0 &&
        shown.kind !== "cap" &&
        shown.kind !== "num");

    const col = document.createElement("div");
    col.className = "col" + (isCursor ? " is-cursor" : "") + (atEnd ? " is-end" : "");
    col.dataset.kind = shown.kind;

    const route = document.createElement("button");
    route.type = "button";
    route.className = "route";
    route.dataset.action = "routing";
    route.dataset.cell = String(i);
    const arrow = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    arrow.setAttribute("viewBox", "0 0 16 16");
    arrow.setAttribute("aria-hidden", "true");
    const arrowPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    arrowPath.setAttribute("d", "M3.2 5.5 8 10.3l4.8-4.8");
    arrow.append(arrowPath);
    route.append(arrow);
    const dots = dotsFromMask(shown.mask);
    const name = labelOf(shown);
    route.setAttribute("aria-label", `Routage ${i + 1}${name ? ", " + name : ""}`);
    const detail = [name, dots.length ? "points " + dots.join("-") : "vide"].filter(Boolean).join(", ");
    route.title = `Placer le curseur sur la cellule ${i + 1} (${detail}).`;

    const cellBox = document.createElement("div");
    cellBox.className = "cell";
    if (state.settings.renderMode === "unicode") {
      const glyph = document.createElement("span");
      glyph.className = "glyph";
      glyph.textContent = shown.unicode;
      cellBox.append(glyph);
    } else {
      let mask = shown.mask;
      if (showPins && isCursor) mask |= 0xc0;
      for (const dot of DOT_ORDER) {
        const pip = document.createElement("span");
        const on = (mask & (1 << (dot - 1))) !== 0;
        const cursorPin = dot >= 7 && on && (shown.mask & (1 << (dot - 1))) === 0;
        pip.className = "dot" + (on ? " on" : "") + (cursorPin ? " cursor-pin" : "");
        pip.dataset.dot = String(dot);
        cellBox.append(pip);
      }
    }

    const label = document.createElement("span");
    label.className = "label";
    label.textContent = name;
    label.hidden = !name;

    col.append(route, cellBox, label);
    line.append(col);
  }
}

function hintText() {
  if (Date.now() < unknownUntil) return "Accord vide.";
  const mode = chords.mode;
  if (previewDots.length === 0) return IDLE_HINT[mode] || "";
  const code = previewDots.join("-");
  const toggles = chords.toggleDots();
  const keyboardChord =
    mode === "toggle-button" && previewDots.some((dot) => !toggles.includes(dot));
  if (mode === "toggle-button" && !keyboardChord) return `Encodez ${code}.`;
  if (mode === "press") {
    if (chords.tempo === 0) return `À l’appui : ${code}.`;
    const label = PRESS_TEMPOS.find((entry) => entry.ms === chords.tempo)?.label ?? "Immédiat";
    return `Tempo ${label} : ${code}.`;
  }
  return `Relâchez : ${code}`;
}

function renderChordPreview() {
  const box = $("chordPreview");
  if (!box) return;
  const cell = document.createElement("div");
  cell.className = "cell";
  const on = new Set(previewDots);
  for (const dot of DOT_ORDER) {
    const pip = document.createElement("span");
    pip.className = "dot" + (on.has(dot) ? " on" : "");
    pip.dataset.dot = String(dot);
    cell.append(pip);
  }
  box.replaceChildren(cell);
}

function renderWriteState() {
  const mode = state.settings.encodeMode;
  const latch = mode === "toggle-button";
  renderChordPreview();
  for (const button of document.querySelectorAll('[data-action="dot"]')) {
    const dot = Number(button.dataset.dot);
    const down = previewDots.includes(dot);
    button.dataset.down = down ? "1" : "0";
    button.setAttribute("aria-pressed", down ? "true" : "false");
    button.disabled = false;
  }
  $("tempoWrap").hidden = mode !== "press";
  $("tempo").value = String(state.settings.tempo);
  const encode = $("encode");
  encode.hidden = !latch;
  encode.disabled = chords.toggleDots().length === 0;
  if (MODE_IDS.has(mode)) $("encodeMode").value = mode;
  $("chordHint").textContent = hintText();
}

function render() {
  renderChrome();
  renderLine();
  renderWriteState();
}

function persist() {
  state.bindings = bindingsFor(state.settings.keymap);
  const payload = { ...state.settings, bindings: state.bindings };
  transport.saveSettings(payload);
}

const transport = createTransport();

function createTransport() {
  if (!EXTENSION) {
    return {
      async init() {
        let stored = null;
        try {
          const raw = localStorage.getItem("plage-settings");
          if (raw) stored = JSON.parse(raw);
        } catch {
          /* réglages illisibles : on garde le défaut */
        }
        adoptSettings(stored);
        state.bindings = bindingsFor(state.settings.keymap);
        const boot = readBootHash();
        if (boot) present(boot, "page", true, "démarrage");
        const announce = () => {
          parent.postMessage(
            { source: "plage-panel", type: "ready", settings: publicSettings() },
            "*",
          );
        };
        announce();
        window.setTimeout(announce, 250);
        window.setTimeout(announce, 900);
      },
      saveSettings(settings) {
        localStorage.setItem("plage-settings", JSON.stringify(state.settings));
        parent.postMessage({ source: "plage-panel", type: "settings", settings }, "*");
      },
      sendAction(detail) {
        traceAction(detail);
        parent.postMessage({ source: "plage-panel", type: "display-action", detail }, "*");
      },
    };
  }

  return {
    async init() {
      const bag = await chromeApi.storage.local.get("settings");
      adoptSettings(bag.settings);
      state.bindings = bindingsFor(state.settings.keymap);
      persist();
      state.tabId = await activeTabId();
      if (state.tabId != null) {
        const row = await chromeApi.runtime
          .sendMessage({ type: "get-last", tabId: state.tabId })
          .catch(() => null);
        if (row?.payload) present(row.payload, row.origin || "page", true, "mémoire");
      }
      chromeApi.runtime.onMessage.addListener((msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "display-update") {
          // Le message brut du script de contenu n’a pas d’onglet : le service
          // worker le renvoie avec tabId. On ignore le doublon.
          if (msg.tabId == null) return;
          state.tabId = msg.tabId;
          present(msg.payload, msg.origin || "page", false, msg.via || "page");
        }
        if (msg.type === "hotkey") {
          if (state.tabId != null && msg.tabId != null && msg.tabId !== state.tabId) return;
          runBinding(msg.binding, "keyboard");
        }
        if (msg.type === "chord") {
          if (state.tabId != null && msg.tabId != null && msg.tabId !== state.tabId) return;
          if (!state.settings.keyboard) return;
          const dot = chordDot(msg.code);
          if (dot == null) return;
          if (msg.phase === "up") chords.release(msg.code);
          else chords.press(msg.code, dot);
        }
        if (msg.type === "keyboard-off") {
          if (state.settings.keyboard) chords.cancel();
          state.settings.keyboard = false;
          renderChrome();
        }
      });
      chromeApi.tabs.onActivated.addListener(async ({ tabId }) => {
        await ensurePageScripts(tabId);
        const row = await chromeApi.runtime
          .sendMessage({ type: "get-last", tabId })
          .catch(() => null);
        if (
          row?.payload &&
          (typeof row.payload.text === "string" || Array.isArray(row.payload.cells))
        ) {
          state.tabId = tabId;
          present(row.payload, row.origin || "page", row.via !== "hid", row.via || "activation");
          return;
        }
        // Un focus sur le panneau ne doit pas effacer la ligne déjà reçue.
        if (state.text) return;
        state.tabId = tabId;
        state.cells = [];
        state.text = "";
        state.cursor = null;
        state.cursorCell = null;
        state.offset = 0;
        state.origin = "vide";
        state.sourceLabel = "";
        state.fromHid = false;
        state.lastDetail = null;
        render();
      });
      if (chromeApi.tabs.onUpdated) {
        chromeApi.tabs.onUpdated.addListener((tabId, info) => {
          if (info.status === "complete") void ensurePageScripts(tabId);
        });
      }
      void injectOpenPages();
    },
    saveSettings(settings) {
      chromeApi.storage.local.set({ settings });
      chromeApi.runtime.sendMessage({ type: "settings", settings }).catch(() => {});
    },
    async sendAction(detail) {
      if (state.tabId == null) state.tabId = await activeTabId();
      traceAction(detail);
      // Le service worker choisit l’onglet : le panneau, une fois focalisé,
      // ne voit souvent aucun onglet, et un id deviné envoie dans le vide.
      const reply = await chromeApi.runtime
        .sendMessage({ type: "display-action", detail, tabId: state.tabId })
        .catch(() => null);
      if (!reply?.ok) rememberTrace("→", "vis-à-vis", "non envoyé");
    },
  };
}

function readBootHash() {
  if (!location.hash || location.hash.length < 2) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(location.hash.slice(1)));
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

function publicSettings() {
  return { ...state.settings, bindings: state.bindings };
}

document.body.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || button.closest("[data-plage-ignore]")) return;
  if (button.id === "kbdToggle") {
    setKeyboard(!state.settings.keyboard);
    return;
  }
  const action = button.dataset.action;
  if (!action || action === "dot") return;
  if (action === "space" && chords.held()) return;
  if (action === "routing") perform({ action, cell: Number(button.dataset.cell) }, "button");
  else if (action === "function") perform({ action, name: button.dataset.name }, "button");
  else perform({ action }, "button");
});

for (const button of document.querySelectorAll('[data-action="dot"]')) {
  button.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    try {
      button.setPointerCapture(event.pointerId);
    } catch {
      /* événement non capturable */
    }
    chords.press(`ptr-${event.pointerId}`, Number(button.dataset.dot));
  });
  button.addEventListener("pointerup", (event) => chords.release(`ptr-${event.pointerId}`));
  button.addEventListener("pointercancel", (event) => chords.release(`ptr-${event.pointerId}`));
}

window.addEventListener(
  "keydown",
  (event) => {
    if (takeNumpad(event, true)) return;
    if (event.key === "Escape") {
      handleKey(event, true);
      return;
    }
    const target = event.target;
    if (target instanceof Element && target.closest("[data-plage-ignore]")) return;
    handleKey(event, true);
  },
  true,
);

window.addEventListener(
  "keyup",
  (event) => {
    if (
      state.settings.keyboard &&
      isNumpadCode(event.code) &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (chordDot(event.code) != null) chords.release(event.code);
      return;
    }
  },
  true,
);

window.addEventListener("message", (event) => {
  if (event.source !== parent || !event.data || event.data.source !== "plage-host") return;
  if (event.data.type === "hello") {
    parent.postMessage({ source: "plage-panel", type: "ready", settings: publicSettings() }, "*");
  }
  if (event.data.type === "display-update") {
    present(event.data.payload, event.data.origin || "page", false, event.data.via || "hôte");
  }
  if (event.data.type === "keydown") handleKey(event.data, false);
  if (
    event.data.type === "keyup" &&
    isNumpadCode(event.data.code) &&
    chordDot(event.data.code) != null
  ) {
    chords.release(event.data.code);
  }
});

$("cellCount").addEventListener("change", () => {
  const n = Number($("cellCount").value);
  if (!Number.isInteger(n)) return;
  state.settings.cellCount = Math.max(8, Math.min(80, n));
  clampOffset();
  persist();
  render();
});

document.querySelectorAll("[data-preset]").forEach((button) => {
  button.addEventListener("click", () => {
    state.settings.cellCount = Number(button.dataset.preset);
    clampOffset();
    persist();
    render();
  });
});

$("renderMode").addEventListener("change", () => {
  state.settings.renderMode = $("renderMode").value;
  persist();
  render();
});

$("keymap").addEventListener("change", () => {
  state.settings.keymap = $("keymap").value;
  persist();
  render();
});

$("follow").addEventListener("change", () => {
  state.settings.followFocus = $("follow").checked;
  persist();
});

$("encodeMode").addEventListener("change", () => {
  const next = $("encodeMode").value;
  if (!MODE_IDS.has(next)) return;
  state.settings.encodeMode = next;
  clearUnknown();
  chords.setMode(next);
  persist();
  render();
});

$("tempo").addEventListener("change", () => {
  const ms = Number($("tempo").value);
  if (!TEMPO_MS.has(ms)) return;
  state.settings.tempo = ms;
  chords.setTempo(ms);
  persist();
  renderWriteState();
});

$("encode").addEventListener("click", () => {
  chords.encode();
});

void transport
  .init()
  .then(() => render())
  .catch(() => render());
