/**
 * Interface du side panel. Le même fichier tourne dans Chrome
 * et, sans `chrome.runtime`, dans le banc d'essai (iframe).
 */
import {
  DEFAULT_SETTINGS,
  DEFAULT_TABLE_ID,
  bindingsFor,
  cellsFromPayload,
  dotsFromMask,
  helpText,
  hintForCell,
  listTables,
  loadTables,
  matchBinding,
  setActiveTable,
} from "./braille-core.js";

const chromeApi = globalThis.chrome;
const EXTENSION = Boolean(chromeApi?.runtime?.id);

const $ = (id) => document.getElementById(id);
const DOT_ORDER = [1, 4, 2, 5, 3, 6, 7, 8];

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
  tabId: null,
  lastDetail: null,
};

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

function present(detail, origin, reveal) {
  state.lastDetail = detail && typeof detail === "object" ? detail : null;
  applyNormalized(cellsFromPayload(detail), origin, reveal);
}

function retranslate() {
  const detail = state.lastDetail;
  if (!detail || typeof detail.text !== "string") return;
  const next = { ...detail };
  delete next.cells;
  delete next.braille;
  delete next.labels;
  delete next.textIndexes;
  applyNormalized(cellsFromPayload(next), state.origin, false);
}

function fillTableSelect() {
  const select = $("table");
  select.replaceChildren();
  for (const table of listTables()) {
    const option = document.createElement("option");
    option.value = table.id;
    option.textContent = table.label;
    select.append(option);
  }
}

function activateTableSetting() {
  if (setActiveTable(state.settings.table)) return;
  const fallback = listTables().some((table) => table.id === DEFAULT_TABLE_ID)
    ? DEFAULT_TABLE_ID
    : listTables()[0]?.id;
  if (!fallback) return;
  state.settings.table = fallback;
  setActiveTable(fallback);
}

async function prepareTables() {
  await loadTables();
  fillTableSelect();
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
    dots: shown ? dotsFromMask(shown.mask) : null,
    edge: !!edge,
  };
}

function flash(button) {
  if (!button) return;
  button.classList.add("is-down");
  window.setTimeout(() => button.classList.remove("is-down"), 140);
}

function perform(partial, source) {
  let edge = false;
  if (partial.action === "pan-left" || partial.action === "pan-right") {
    const before = state.offset;
    const step = state.settings.cellCount;
    if (partial.action === "pan-left") state.offset = Math.max(0, state.offset - step);
    else state.offset = Math.min(maxOffset(), state.offset + step);
    edge = state.offset === before;
  } else if (partial.action === "home") {
    edge = state.offset === 0;
    state.offset = 0;
  } else if (partial.action === "end") {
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
  state.settings.keyboard = on;
  persist();
  renderChrome();
}

function handleKey(event, prevent) {
  if (event.key === "Escape" && state.settings.keyboard) {
    if (prevent) {
      event.preventDefault();
      event.stopPropagation();
    }
    setKeyboard(false);
    return true;
  }
  if (!state.settings.keyboard) return false;
  const binding = matchBinding(event, state.bindings);
  if (binding?.action === "dot" && event.repeat) {
    if (prevent) {
      event.preventDefault();
      event.stopPropagation();
    }
    return true;
  }
  if (!binding) return false;
  if (prevent) {
    event.preventDefault();
    event.stopPropagation();
  }
  runBinding(binding, "keyboard");
  return true;
}

function renderChrome() {
  const on = state.settings.keyboard;
  document.documentElement.dataset.keyboard = on ? "on" : "off";
  $("led").classList.toggle("on", on);
  $("kbdToggle").querySelector(".led").classList.toggle("on", on);
  $("kbdToggle").setAttribute("aria-pressed", on ? "true" : "false");
  $("kbdFlag").hidden = !on;
  const help = $("keymapHelp");
  help.hidden = !on;
  help.textContent = helpText(state.settings.keymap);
  $("cellCount").value = String(state.settings.cellCount);
  $("renderMode").value = state.settings.renderMode;
  $("keymap").value = state.settings.keymap;
  if ([...$("table").options].some((option) => option.value === state.settings.table)) {
    $("table").value = state.settings.table;
  }
  $("follow").checked = !!state.settings.followFocus;
  $("status").textContent = statusText();
  $("line").dataset.render = state.settings.renderMode;
}

function renderLine() {
  const line = $("line");
  line.replaceChildren();
  const count = state.settings.cellCount;
  const showPins = state.settings.showCursorPins !== false;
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
    const hint = state.settings.keyboard ? hintForCell(i, state.settings.keymap) : "";
    route.textContent = hint || "•";
    const dots = dotsFromMask(shown.mask);
    const name = labelOf(shown);
    route.setAttribute(
      "aria-label",
      `Routage ${i + 1}${name ? ", " + name : ""}${hint ? ", touche " + hint : ""}`,
    );
    route.title = [name, shown.unicode, dots.length ? "points " + dots.join("-") : "vide"]
      .filter(Boolean)
      .join(" · ");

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

    col.append(route, cellBox, label);
    line.append(col);
  }
}

function render() {
  renderChrome();
  renderLine();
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
        await prepareTables();
        try {
          const raw = localStorage.getItem("plage-settings");
          if (raw) state.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
        } catch {
          /* réglages illisibles : on garde le défaut */
        }
        activateTableSetting();
        state.bindings = bindingsFor(state.settings.keymap);
        const boot = readBootHash();
        if (boot) present(boot, "page", true);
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
        parent.postMessage({ source: "plage-panel", type: "display-action", detail }, "*");
      },
    };
  }

  return {
    async init() {
      await prepareTables();
      const bag = await chromeApi.storage.local.get("settings");
      if (bag.settings) state.settings = { ...DEFAULT_SETTINGS, ...bag.settings };
      activateTableSetting();
      state.bindings = bindingsFor(state.settings.keymap);
      persist();
      const [tab] = await chromeApi.tabs.query({ active: true, currentWindow: true });
      state.tabId = tab?.id ?? null;
      if (state.tabId != null) {
        const row = await chromeApi.runtime.sendMessage({ type: "get-last", tabId: state.tabId }).catch(() => null);
        if (row?.payload) present(row.payload, row.origin || "page", true);
      }
      chromeApi.runtime.onMessage.addListener((msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "display-update") {
          if (state.tabId != null && msg.tabId != null && msg.tabId !== state.tabId) return;
          if (document.activeElement === $("manual")) return;
          present(msg.payload, msg.origin || "page", false);
        }
        if (msg.type === "hotkey") {
          if (state.tabId != null && msg.tabId != null && msg.tabId !== state.tabId) return;
          runBinding(msg.binding, "keyboard");
        }
        if (msg.type === "keyboard-off") {
          state.settings.keyboard = false;
          renderChrome();
        }
      });
      chromeApi.tabs.onActivated.addListener(async ({ tabId }) => {
        state.tabId = tabId;
        const row = await chromeApi.runtime.sendMessage({ type: "get-last", tabId }).catch(() => null);
        if (row?.payload) present(row.payload, row.origin || "page", true);
        else {
          state.cells = [];
          state.text = "";
          state.cursor = null;
          state.cursorCell = null;
          state.offset = 0;
          state.origin = "vide";
          state.sourceLabel = "";
          state.lastDetail = null;
          render();
        }
      });
    },
    saveSettings(settings) {
      chromeApi.storage.local.set({ settings });
      chromeApi.runtime.sendMessage({ type: "settings", settings }).catch(() => {});
    },
    async sendAction(detail) {
      if (state.tabId == null) {
        const [tab] = await chromeApi.tabs.query({ active: true, currentWindow: true });
        state.tabId = tab?.id ?? null;
      }
      if (state.tabId == null) return;
      chromeApi.runtime.sendMessage({ type: "display-action", tabId: state.tabId, detail }).catch(() => {});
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

function onManualInput() {
  const manual = $("manual");
  present(
    {
      text: manual.value,
      cursor: manual.selectionStart || 0,
      source: "manuel",
    },
    "manuel",
    false,
  );
}

document.body.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || button.closest("[data-plage-ignore]")) return;
  if (button.id === "kbdToggle") {
    setKeyboard(!state.settings.keyboard);
    return;
  }
  const action = button.dataset.action;
  if (!action) return;
  if (action === "routing") perform({ action, cell: Number(button.dataset.cell) }, "button");
  else if (action === "function") perform({ action, name: button.dataset.name }, "button");
  else if (action === "dot") perform({ action, dot: Number(button.dataset.dot), name: button.dataset.key }, "button");
  else perform({ action }, "button");
});

window.addEventListener(
  "keydown",
  (event) => {
    const target = event.target;
    if (target instanceof Element && target.closest("[data-plage-ignore]")) return;
    handleKey(event, true);
  },
  true,
);

window.addEventListener("message", (event) => {
  if (event.source !== parent || !event.data || event.data.source !== "plage-host") return;
  if (event.data.type === "hello") {
    parent.postMessage({ source: "plage-panel", type: "ready", settings: publicSettings() }, "*");
  }
  if (event.data.type === "display-update") {
    if (document.activeElement === $("manual")) return;
    present(event.data.payload, event.data.origin || "page", false);
  }
  if (event.data.type === "keydown") {
    handleKey(event.data, false);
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

$("table").addEventListener("change", () => {
  if (!setActiveTable($("table").value)) return;
  state.settings.table = $("table").value;
  retranslate();
  persist();
  render();
});

$("follow").addEventListener("change", () => {
  state.settings.followFocus = $("follow").checked;
  persist();
});

$("manual").addEventListener("input", onManualInput);
$("manual").addEventListener("keyup", onManualInput);
$("manual").addEventListener("click", onManualInput);

void transport.init().then(() => render()).catch(() => render());
