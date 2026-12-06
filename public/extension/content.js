/**
 * Content script isolé.
 * - suit le focus / la sélection quand la page ne pilote pas la plage ;
 * - reçoit les mises à jour explicites (braille-display-update) ;
 * - injecte les actions de la plage dans la page ;
 * - applique le mapping clavier pendant que la page a le focus.
 *
 * Une mise à jour explicite est prioritaire (`authoritative` vaut true par défaut)
 * et suspend le suivi du focus, jusqu'au prochain chargement du document.
 */
/* global chrome */

const TEXT_INPUTS = new Set(["", "text", "search", "email", "url", "tel", "number"]);

/** Mêmes codes physiques que braille-core.js. Ce script n’est pas un module. */
const CHORD_CODES = {
  KeyA: 7,
  KeyS: 3,
  KeyD: 2,
  KeyF: 1,
  KeyJ: 4,
  KeyK: 5,
  KeyL: 6,
  Semicolon: 8,
};

function isChordCode(code) {
  return Object.prototype.hasOwnProperty.call(CHORD_CODES, code);
}

let settings = {
  keyboard: false,
  followFocus: true,
  bindings: [],
};
let pageOwns = false;
let lastKey = "";
let timer = 0;

function extSend(message) {
  try {
    chrome.runtime.sendMessage(message).catch(() => {});
  } catch {
    /* contexte d'extension invalidé après un rechargement */
  }
}

function matchBinding(event, bindings) {
  if (!bindings || event.metaKey || event.ctrlKey || event.altKey) return null;
  const raw = event.key;
  if (!raw) return null;
  const key = raw.length === 1 ? raw.toLowerCase() : raw;
  const shift = !!event.shiftKey;
  for (const binding of bindings) {
    if (binding.key === key && !!binding.shift === shift) return binding;
  }
  return null;
}

function readContext() {
  const el = document.activeElement;
  if (el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT")) {
    if (el.tagName === "INPUT") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      if (type === "password" || !TEXT_INPUTS.has(type)) return null;
    }
    return {
      text: String(el.value || "").slice(0, 8000),
      cursor: el.selectionStart || 0,
      origin: "focus",
    };
  }
  if (el && el.isContentEditable) {
    return {
      text: String(el.innerText || "").slice(0, 8000),
      cursor: 0,
      origin: "focus",
    };
  }
  const sel = document.getSelection();
  if (sel && !sel.isCollapsed) {
    const text = sel.toString();
    if (text.trim()) return { text: text.slice(0, 8000), cursor: 0, origin: "selection" };
  }
  return null;
}

function scheduleFollow() {
  if (pageOwns || !settings.followFocus) return;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (pageOwns || !settings.followFocus) return;
    const ctx = readContext();
    if (!ctx) return;
    const key = ctx.origin + "\n" + ctx.cursor + "\n" + ctx.text;
    if (key === lastKey) return;
    lastKey = key;
    extSend({
      type: "display-update",
      origin: ctx.origin,
      payload: { text: ctx.text, cursor: ctx.cursor, authoritative: false },
    });
  }, 60);
}

chrome.storage.local.get("settings", (bag) => {
  if (bag.settings) settings = bag.settings;
});

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "settings" && msg.settings) {
    settings = msg.settings;
    if (!settings.keyboard) lastKey = "";
  }
  if (msg.type === "display-action") {
    window.postMessage(
      { source: "plage-braille-ext", type: "braille-display-action", detail: msg.detail },
      "*",
    );
  }
});

window.addEventListener("message", (event) => {
  if (event.source !== window || !event.data) return;
  if (event.data.source !== "plage-braille-page") return;
  if (event.data.type !== "braille-display-update") return;
  const detail = event.data.detail ?? {};
  if (detail.authoritative !== false) pageOwns = true;
  extSend({ type: "display-update", origin: "page", payload: detail });
});

document.addEventListener("focusin", scheduleFollow, true);
document.addEventListener("selectionchange", scheduleFollow, true);
document.addEventListener("input", scheduleFollow, true);

window.addEventListener(
  "keydown",
  (event) => {
    if (!settings.keyboard) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      extSend({ type: "keyboard-off" });
      settings = { ...settings, keyboard: false };
      return;
    }
    if (isChordCode(event.code) && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) extSend({ type: "chord", phase: "down", code: event.code });
      return;
    }
    const binding = matchBinding(event, settings.bindings || []);
    if (!binding) return;
    if (binding.action === "dot" && event.repeat) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    extSend({ type: "hotkey", binding });
  },
  true,
);

window.addEventListener(
  "keyup",
  (event) => {
    if (!settings.keyboard) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (!isChordCode(event.code)) return;
    event.preventDefault();
    event.stopPropagation();
    extSend({ type: "chord", phase: "up", code: event.code });
  },
  true,
);
