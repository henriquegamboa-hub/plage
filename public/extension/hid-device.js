/**
 * Périphérique WebHID simulé « Plage braille ».
 *
 * Le navigateur ne peut pas inscrire un faux appareil dans le sélecteur USB.
 * Ce script, dans le monde de la page, remplace navigator.hid : getDevices et
 * requestDevice exposent la plage. Chaque action devient un inputreport.
 * Sauf preventDefault, le rapport est écrit dans le focus éditable.
 *
 * Rapport d'entrée, id 1 :
 *   octet 0  action (1 insert, 2 space, 3 backspace, 4 routing,
 *            5 pan-left, 6 pan-right, 7 home, 8 end, 9 function, 10 dot)
 *   octet 1  masque des points pour insert (bit 0 = point 1 … bit 7 = point 8),
 *            point pour dot, numéro de touche F, ou cellule de routage
 *   octet 2  textIndex, poids faible (0xFFFF = absent)
 *   octet 3  textIndex, poids fort
 *   suite    un espace UTF-8 pour space. insert n’ajoute pas de caractère.
 */
(function () {
  if (globalThis.PlageHID) return;

  const VENDOR_ID = 0x1209;
  const PRODUCT_ID = 0x0001;
  const USAGE_PAGE = 0x41;
  const USAGE = 0x01;
  const REPORT_ID = 1;
  const NO_INDEX = 0xffff;

  const ACTION_CODE = {
    insert: 1,
    space: 2,
    backspace: 3,
    routing: 4,
    "pan-left": 5,
    "pan-right": 6,
    home: 7,
    end: 8,
    function: 9,
    dot: 10,
  };

  const CODE_ACTION = [];
  for (const name of Object.keys(ACTION_CODE)) CODE_ACTION[ACTION_CODE[name]] = name;

  const TEXT_TYPES = new Set(["", "text", "search", "email", "url", "tel"]);

  const native = navigator.hid;
  let granted = true;
  let lastEditable = null;
  let savedRange = null;

  function filtersWantUs(filters) {
    if (!Array.isArray(filters) || filters.length === 0) return true;
    return filters.some((filter) => {
      if (!filter || typeof filter !== "object") return false;
      if (filter.vendorId != null && filter.vendorId !== VENDOR_ID) return false;
      if (filter.productId != null && filter.productId !== PRODUCT_ID) return false;
      if (filter.usagePage != null && filter.usagePage !== USAGE_PAGE) return false;
      if (filter.usage != null && filter.usage !== USAGE) return false;
      return true;
    });
  }

  function setHandler(target, slot, eventName, fn) {
    const previous = target[slot];
    if (previous) target.removeEventListener(eventName, previous);
    target[slot] = typeof fn === "function" ? fn : null;
    if (target[slot]) target.addEventListener(eventName, target[slot]);
  }

  class PlageDevice extends EventTarget {
    constructor() {
      super();
      this.opened = true;
      this.vendorId = VENDOR_ID;
      this.productId = PRODUCT_ID;
      this.productName = "Plage braille";
      this.collections = [
        {
          usagePage: USAGE_PAGE,
          usage: USAGE,
          type: 1,
          children: [],
          inputReports: [{ reportId: REPORT_ID, items: [] }],
          outputReports: [],
          featureReports: [],
        },
      ];
      this._oninputreport = null;
    }

    open() {
      this.opened = true;
      return Promise.resolve();
    }

    close() {
      this.opened = false;
      return Promise.resolve();
    }

    forget() {
      granted = false;
      this.opened = false;
      manager.dispatchEvent(connectionEvent("disconnect", this));
      return Promise.resolve();
    }

    sendReport() {
      return Promise.resolve();
    }

    sendFeatureReport() {
      return Promise.resolve();
    }

    receiveFeatureReport() {
      return Promise.resolve(new DataView(new ArrayBuffer(0)));
    }

    get oninputreport() {
      return this._oninputreport;
    }

    set oninputreport(fn) {
      setHandler(this, "_oninputreport", "inputreport", fn);
    }
  }

  class PlageManager extends EventTarget {
    constructor() {
      super();
      this._onconnect = null;
      this._ondisconnect = null;
    }

    async getDevices() {
      const real = native && native.getDevices ? await native.getDevices() : [];
      if (!granted || real.indexOf(device) !== -1) return real;
      return real.concat(device);
    }

    requestDevice(options) {
      const filters = options && options.filters;
      if (filtersWantUs(filters)) {
        granted = true;
        device.opened = true;
        return Promise.resolve([device]);
      }
      if (native && native.requestDevice) return native.requestDevice(options);
      return Promise.resolve([]);
    }

    get onconnect() {
      return this._onconnect;
    }

    set onconnect(fn) {
      setHandler(this, "_onconnect", "connect", fn);
    }

    get ondisconnect() {
      return this._ondisconnect;
    }

    set ondisconnect(fn) {
      setHandler(this, "_ondisconnect", "disconnect", fn);
    }
  }

  const manager = new PlageManager();
  const device = new PlageDevice();

  function connectionEvent(type, target) {
    const event = new Event(type);
    Object.defineProperty(event, "device", { value: target });
    return event;
  }

  function dotMask(values) {
    let mask = 0;
    if (!Array.isArray(values)) return 0;
    for (const dot of values) {
      if (Number.isInteger(dot) && dot >= 1 && dot <= 8) mask |= 1 << (dot - 1);
    }
    return mask & 0xff;
  }

  function auxByte(detail) {
    if (!detail) return 0;
    if (detail.action === "insert") return dotMask(detail.dots);
    if (detail.action === "dot" && Number.isInteger(detail.dot)) return detail.dot & 0xff;
    if (detail.action === "function" && typeof detail.key === "string") {
      const n = Number(detail.key.replace(/^F/i, ""));
      if (Number.isInteger(n)) return n & 0xff;
    }
    if (detail.action === "routing" && Number.isInteger(detail.cell)) return detail.cell & 0xff;
    return 0;
  }

  function encodeReport(detail) {
    const action = detail && detail.action;
    let text = "";
    if (action === "space") text = " ";
    const encoded = new TextEncoder().encode(text);
    const bytes = new Uint8Array(4 + encoded.length);
    bytes[0] = ACTION_CODE[action] || 0;
    bytes[1] = auxByte(detail);
    const index =
      detail && Number.isInteger(detail.textIndex) && detail.textIndex >= 0 && detail.textIndex < NO_INDEX
        ? detail.textIndex
        : NO_INDEX;
    bytes[2] = index & 0xff;
    bytes[3] = (index >> 8) & 0xff;
    bytes.set(encoded, 4);
    return bytes;
  }

  function isTextControl(el) {
    if (el instanceof HTMLTextAreaElement) return true;
    if (!(el instanceof HTMLInputElement)) return false;
    const type = (el.getAttribute("type") || "text").toLowerCase();
    return type !== "password" && TEXT_TYPES.has(type);
  }

  function isContentEditable(el) {
    return el instanceof HTMLElement && el.isContentEditable;
  }

  function isEditable(el) {
    if (isTextControl(el)) return !el.disabled;
    return isContentEditable(el);
  }

  function isLocked(el) {
    if (isTextControl(el)) return el.readOnly || el.disabled;
    return false;
  }

  function focusLeftTheField(active) {
    if (!active || active === document.body || active === document.documentElement) return true;
    if (active instanceof HTMLIFrameElement) return true;
    return !document.hasFocus();
  }

  function pierce(node) {
    let current = node;
    while (current && current.shadowRoot && current.shadowRoot.activeElement) {
      current = current.shadowRoot.activeElement;
    }
    return current;
  }

  function targetField() {
    const active = pierce(document.activeElement);
    if (isEditable(active)) return active;
    const left = focusLeftTheField(document.activeElement);
    if (left && lastEditable && lastEditable.isConnected && isEditable(lastEditable)) return lastEditable;
    return null;
  }

  function focusField(el) {
    if (document.activeElement === el) return;
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
  }

  function selectionBound(el, end) {
    try {
      const value = end ? el.selectionEnd : el.selectionStart;
      if (Number.isInteger(value)) return value;
    } catch {
      /* type sans curseur, par exemple number */
    }
    return el.value.length;
  }

  function setNativeValue(el, value) {
    const prototype = Object.getPrototypeOf(el);
    const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
    const previous = el.value;
    if (descriptor && descriptor.set) descriptor.set.call(el, value);
    else el.value = value;
    if (el._valueTracker) el._valueTracker.setValue(previous);
  }

  function fireInput(el, inputType, data) {
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data }));
  }

  function restoreRange(el) {
    if (!savedRange || !el.contains(savedRange.startContainer)) return;
    const sel = document.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }

  function placeContentCaret(el, index) {
    const sel = document.getSelection();
    if (!sel) return;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let remaining = index;
    let node = walker.nextNode();
    while (node) {
      const size = node.textContent.length;
      if (remaining <= size) {
        const range = document.createRange();
        range.setStart(node, remaining);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        savedRange = range.cloneRange();
        return;
      }
      remaining -= size;
      node = walker.nextNode();
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    savedRange = range.cloneRange();
  }

  function moveCaret(el, index) {
    focusField(el);
    if (isTextControl(el)) {
      const caret = Math.max(0, Math.min(index, el.value.length));
      try {
        el.setSelectionRange(caret, caret);
      } catch {
        return;
      }
      el.dispatchEvent(new Event("select", { bubbles: true }));
      document.dispatchEvent(new Event("selectionchange"));
      return;
    }
    placeContentCaret(el, Math.max(0, index));
  }

  function insertText(el, text) {
    if (!text || isLocked(el)) return;
    if (isTextControl(el)) {
      const start = selectionBound(el, false);
      const end = selectionBound(el, true);
      const next = el.value.slice(0, start) + text + el.value.slice(end);
      setNativeValue(el, next);
      try {
        el.setSelectionRange(start + text.length, start + text.length);
      } catch {
        /* curseur non déplaçable */
      }
      fireInput(el, "insertText", text);
      return;
    }
    focusField(el);
    restoreRange(el);
    if (document.execCommand("insertText", false, text)) return;
    const sel = document.getSelection();
    if (!sel) return;
    if (sel.rangeCount === 0 || !el.contains(sel.anchorNode)) placeContentCaret(el, 1e9);
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    savedRange = range.cloneRange();
    fireInput(el, "insertText", text);
  }

  function backspace(el) {
    if (isLocked(el)) return;
    if (isTextControl(el)) {
      const start = selectionBound(el, false);
      const end = selectionBound(el, true);
      const from = start === end ? Math.max(0, start - 1) : start;
      if (from === end) return;
      const next = el.value.slice(0, from) + el.value.slice(end);
      setNativeValue(el, next);
      try {
        el.setSelectionRange(from, from);
      } catch {
        /* curseur non déplaçable */
      }
      fireInput(el, start === end ? "deleteContentBackward" : "deleteByCut", null);
      return;
    }
    focusField(el);
    restoreRange(el);
    if (document.execCommand("delete", false)) return;
  }

  function typeIntoFocus(view) {
    if (!view || view.byteLength < 4) return;
    const action = CODE_ACTION[view.getUint8(0)] || "";
    const index = view.getUint8(2) | (view.getUint8(3) << 8);
    const raw = new Uint8Array(view.buffer, view.byteOffset + 4, view.byteLength - 4);
    const text = new TextDecoder().decode(raw);
    const el = targetField();
    if (!el || !action) return;
    focusField(el);
    if (action === "insert" || action === "space") insertText(el, text);
    else if (action === "backspace") backspace(el);
    else if (action === "home") moveCaret(el, 0);
    else if (action === "end") moveCaret(el, isTextControl(el) ? el.value.length : 1e9);
    else if (action === "routing" && index !== NO_INDEX) moveCaret(el, index);
  }

  function emitInput(detail, options) {
    const bytes = encodeReport(detail || {});
    const view = new DataView(bytes.buffer);
    const event = new Event("inputreport", { cancelable: true });
    Object.defineProperties(event, {
      device: { value: device },
      reportId: { value: REPORT_ID },
      data: { value: view },
    });
    device.dispatchEvent(event);
    const allow = (!options || options.typeIntoFocus !== false) && !event.defaultPrevented;
    if (allow) typeIntoFocus(view);
  }

  document.addEventListener(
    "focusin",
    (event) => {
      const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
      for (const node of path) {
        if (isEditable(node)) {
          lastEditable = node;
          return;
        }
      }
    },
    true,
  );

  document.addEventListener("selectionchange", () => {
    if (!lastEditable || !lastEditable.isContentEditable) return;
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const node = sel.anchorNode;
    if (node && lastEditable.contains(node)) savedRange = sel.getRangeAt(0).cloneRange();
  });

  try {
    Object.defineProperty(Object.getPrototypeOf(navigator), "hid", {
      configurable: true,
      enumerable: true,
      get() {
        return manager;
      },
    });
  } catch {
    /* navigator.hid reste celui du navigateur */
  }

  function announce() {
    if (!granted) return;
    manager.dispatchEvent(connectionEvent("connect", device));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", announce, { once: true });
  } else {
    window.setTimeout(announce, 0);
  }

  globalThis.PlageHID = {
    vendorId: VENDOR_ID,
    productId: PRODUCT_ID,
    usagePage: USAGE_PAGE,
    emitInput,
  };
})();
