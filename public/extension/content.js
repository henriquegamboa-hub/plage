/**
 * Content script isolé.
 * - suit le focus / la sélection quand la page ne pilote pas la plage ;
 * - reçoit les cellules HID (hid-output) et les transmet au panneau ;
 * - renvoie les actions du panneau en instantané de touches (hid-input) ;
 * - applique le pavé numérique pendant que le mapping est activé. Échap le coupe. Les autres touches restent à la page.
 *
 * Une ligne HID suspend le suivi du focus, jusqu'au prochain chargement du document.
 */
/* global chrome */

(function () {
  if (globalThis.__plageContent) {
    globalThis.__plageKick();
    return;
  }
  globalThis.__plageContent = true;

  const TEXT_INPUTS = new Set(["", "text", "search", "email", "url", "tel", "number"]);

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

  function readPinned() {
    const pinned = document.querySelector("[data-plage-pin]");
    if (!(pinned instanceof HTMLTextAreaElement || pinned instanceof HTMLInputElement)) return null;
    if (pinned instanceof HTMLInputElement) {
      const type = (pinned.getAttribute("type") || "text").toLowerCase();
      if (type === "password" || !TEXT_INPUTS.has(type)) return null;
    }
    return {
      text: String(pinned.value || "").slice(0, 8000),
      cursor: pinned.selectionStart || 0,
      origin: "page",
      source: pinned.dataset.plageSource || "clavier",
    };
  }

  function readContext() {
    const pinned = readPinned();
    if (pinned) return pinned;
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
    if (el instanceof Element) {
      const host = el.closest("[data-plage-value]");
      if (host instanceof HTMLElement && host.dataset.plageValue != null) {
        const cursor = Number(host.dataset.plageCursor);
        return {
          text: host.dataset.plageValue.slice(0, 8000),
          cursor: Number.isInteger(cursor) && cursor >= 0 ? cursor : 0,
          origin: "focus",
        };
      }
    }
    const sel = document.getSelection();
    if (sel && !sel.isCollapsed) {
      const text = sel.toString();
      if (text.trim()) return { text: text.slice(0, 8000), cursor: 0, origin: "selection" };
    }
    return null;
  }

  /** Même règle que braille-core.js. Ce script n’est pas un module. */
  const NUMPAD_DOTS = {
    Numpad1: 1,
    Numpad2: 2,
    Numpad3: 3,
    Numpad4: 4,
    Numpad5: 5,
    Numpad6: 6,
    Numpad7: 7,
    Numpad8: 8,
  };

  function isNumpad(event) {
    return typeof event.code === "string" && event.code.startsWith("Numpad");
  }

  function numpadCommand(code) {
    switch (code) {
      case "Numpad0":
        return { key: " ", shift: false, action: "space" };
      case "Numpad9":
        return { key: "Backspace", shift: false, action: "backspace" };
      case "NumpadDecimal":
      case "NumpadComma":
        return { key: "F4", shift: false, action: "function", name: "F4" };
      case "NumpadEnter":
        return { key: "F1", shift: false, action: "function", name: "F1" };
      case "NumpadAdd":
        return { key: "F2", shift: false, action: "function", name: "F2" };
      case "NumpadSubtract":
        return { key: "F3", shift: false, action: "function", name: "F3" };
      case "NumpadMultiply":
        return { key: "ArrowRight", shift: false, action: "pan-right" };
      case "NumpadDivide":
        return { key: "ArrowLeft", shift: false, action: "pan-left" };
      default:
        return null;
    }
  }

  function pageSendsItself() {
    return !!document.querySelector("[data-plage-manual]");
  }

  function scheduleFollow() {
    if (pageOwns || !settings.followFocus || pageSendsItself()) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (pageOwns || !settings.followFocus || pageSendsItself()) return;
      const ctx = readContext();
      if (!ctx) return;
      const key = ctx.origin + "\n" + ctx.cursor + "\n" + ctx.text;
      if (key === lastKey) return;
      lastKey = key;
      console.log("[plage] suivi → extension", ctx.origin, ctx.source || "", ctx.text);
      extSend({
        type: "display-update",
        origin: ctx.origin,
        via: "suivi",
        payload: {
          text: ctx.text,
          cursor: ctx.cursor,
          authoritative: false,
          ...(ctx.source ? { source: ctx.source } : {}),
        },
      });
    }, 60);
  }

  chrome.storage.local.get("settings", (bag) => {
    if (bag.settings) settings = bag.settings;
    postGeometry();
  });

  function isVisAVis() {
    return !!document.querySelector('[data-plage-app="vis-a-vis"]');
  }

  function announceVis() {
    extSend({ type: "vis-a-vis", present: isVisAVis() });
  }

  function postGeometry() {
    const count = Number(settings.cellCount);
    if (!Number.isInteger(count)) return;
    window.postMessage(
      { source: "plage-braille-ext", type: "hid-geometry", cellCount: count },
      "*",
    );
  }

  function postAction(detail) {
    if (!isVisAVis()) return;
    console.log("[plage] extension → vis-à-vis", detail && detail.action, detail || "");
    try {
      window.postMessage({ source: "plage-braille-ext", type: "hid-input", detail }, "*");
    } catch {
      /* détail non clonable */
    }
  }

  function connectPagePort() {
    if (!chrome.runtime?.id) return;
    let port;
    try {
      port = chrome.runtime.connect({ name: "plage-page" });
    } catch {
      window.setTimeout(connectPagePort, 1000);
      return;
    }
    port.onMessage.addListener((msg) => {
      if (!msg || msg.type !== "display-action") return;
      postAction(msg.detail);
    });
    port.onDisconnect.addListener(() => {
      window.setTimeout(connectPagePort, 1000);
    });
  }

  connectPagePort();

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "settings" && msg.settings) {
      settings = msg.settings;
      if (!settings.keyboard) lastKey = "";
      postGeometry();
    }
    if (msg.type === "display-action") {
      const ok = isVisAVis();
      if (ok) postAction(msg.detail);
      sendResponse({ ok });
    }
  });

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.source !== "plage-braille-page") return;
    if (event.data.type !== "hid-output") return;
    const cells = Array.isArray(event.data.cells) ? event.data.cells : [];
    pageOwns = true;
    console.log("[plage] page → extension", cells.length, "cellules");
    extSend({
      type: "display-update",
      origin: "page",
      via: "hid",
      payload: {
        text: "",
        cells: cells.map((mask) => ({
          mask: Number(mask) & 0xff,
          kind: Number(mask) ? "raw" : "space",
        })),
      },
    });
  });

  document.addEventListener("focusin", scheduleFollow, true);
  document.addEventListener("selectionchange", scheduleFollow, true);
  document.addEventListener("input", scheduleFollow, true);

  window.addEventListener(
    "keydown",
    (event) => {
      if (!settings.keyboard) return;
      if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        extSend({ type: "keyboard-off" });
        settings = { ...settings, keyboard: false };
        return;
      }
      if (!isNumpad(event) || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (Object.prototype.hasOwnProperty.call(NUMPAD_DOTS, event.code)) {
        extSend({ type: "chord", phase: "down", code: event.code });
        return;
      }
      const command = numpadCommand(event.code);
      if (command) extSend({ type: "hotkey", binding: command });
    },
    true,
  );

  window.addEventListener(
    "keyup",
    (event) => {
      if (!settings.keyboard) return;
      if (!isNumpad(event) || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (Object.prototype.hasOwnProperty.call(NUMPAD_DOTS, event.code)) {
        extSend({ type: "chord", phase: "up", code: event.code });
      }
    },
    true,
  );

  function kick() {
    console.log("[plage] contenu actif", location.href);
    announceVis();
    postGeometry();
    scheduleFollow();
  }
  globalThis.__plageKick = kick;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", kick, { once: true });
  } else {
    kick();
    window.setTimeout(kick, 400);
  }
})();
