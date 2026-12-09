/**
 * Périphérique WebHID simulé « Plage braille ».
 *
 * Le navigateur ne peut pas inscrire un faux appareil dans le sélecteur USB.
 * Ce script, dans le monde de la page, remplace navigator.hid. getDevices
 * ajoute la plage aux appareils déjà autorisés. requestDevice ouvre d’abord
 * le sélecteur réel : un afficheur braille choisi là est celui que la page
 * utilise. Sinon, la promesse rend la plage simulée.
 *
 * Le rapport est celui du braille HID (page 0x41), plat sur la collection
 * racine. Sortie, id 1 : une cellule par octet, bit 0 = point 1 … bit 7 =
 * point 8. Entrée, id 1, bit de poids faible d’abord :
 *   8 bits  points 0x201–0x208
 *   1 bit   espace 0x209
 *   1 bit   panoramique gauche 0x21A, droite 0x21B
 *   7 bits  page clavier 0x07 : effacement 0x2A, début 0x4A, fin 0x4D, F1–F4
 *   N bits  routage 0x100, un par cellule
 * Un geste fini envoie l’état appuyé, puis un rapport tout relâché.
 * Sauf preventDefault, espace, effacement, début, fin et routage écrivent
 * dans le focus. Un accord de points n’insère pas de caractère.
 */
(function () {
  if (globalThis.PlageHID) return;

  const VENDOR_ID = 0x1209;
  const PRODUCT_ID = 0x0001;
  const USAGE_PAGE = 0x41;
  const USAGE = 0x01;
  const REPORT_ID = 1;
  const KEYBOARD_PAGE = 0x07;

  const TEXT_TYPES = new Set(["", "text", "search", "email", "url", "tel"]);

  const native = navigator.hid;
  let granted = true;
  let cellCount = 20;
  let lastEditable = null;
  let savedRange = null;

  function pack(page, id) {
    return ((page & 0xffff) << 16) | (id & 0xffff);
  }

  function buildCollections(count) {
    const braille = (id) => pack(USAGE_PAGE, id);
    const key = (id) => pack(KEYBOARD_PAGE, id);
    const button = (usages, range) => ({
      isAbsolute: true,
      isArray: false,
      isRange: range,
      reportSize: 1,
      reportCount: usages.length,
      usages: range ? [] : usages,
      usageMinimum: range ? usages[0] : 0,
      usageMaximum: range ? usages[usages.length - 1] : 0,
      logicalMinimum: 0,
      logicalMaximum: 1,
    });
    const dots = [];
    for (let dot = 0x201; dot <= 0x208; dot += 1) dots.push(braille(dot));
    return [
      {
        usagePage: USAGE_PAGE,
        usage: USAGE,
        type: 1,
        children: [],
        inputReports: [
          {
            reportId: REPORT_ID,
            items: [
              button(dots, true),
              button([braille(0x209)], false),
              button([braille(0x21a), braille(0x21b)], false),
              button(
                [key(0x2a), key(0x4a), key(0x4d), key(0x3a), key(0x3b), key(0x3c), key(0x3d)],
                false,
              ),
              button(
                Array.from({ length: count }, () => braille(0x100)),
                false,
              ),
            ],
          },
        ],
        outputReports: [
          {
            reportId: REPORT_ID,
            items: [
              {
                isAbsolute: true,
                isArray: false,
                isRange: false,
                reportSize: 8,
                reportCount: count,
                usages: [braille(0x03)],
                usageMinimum: 0,
                usageMaximum: 0,
                logicalMinimum: 0,
                logicalMaximum: 255,
              },
            ],
          },
        ],
        featureReports: [],
      },
    ];
  }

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

  function bytesOf(data) {
    if (data instanceof DataView)
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data))
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return new Uint8Array();
  }

  class PlageDevice extends EventTarget {
    constructor() {
      super();
      this.opened = true;
      this.vendorId = VENDOR_ID;
      this.productId = PRODUCT_ID;
      this.productName = "Plage braille";
      this.collections = buildCollections(cellCount);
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

    sendReport(_reportId, data) {
      const raw = bytesOf(data);
      const cells = [];
      for (let index = 0; index < cellCount; index += 1) {
        cells.push(index < raw.length ? raw[index] & 0xff : 0);
      }
      try {
        window.postMessage({ source: "plage-braille-page", type: "hid-output", cells }, "*");
      } catch {
        /* cellules non clonables */
      }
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
      if (!filtersWantUs(filters)) {
        if (native && native.requestDevice) return native.requestDevice(options);
        return Promise.resolve([]);
      }
      if (native && native.requestDevice) {
        return native.requestDevice(options).then(
          (list) => (list && list.length ? list : granted ? [device] : []),
          (error) => {
            const name = error && error.name;
            if ((name === "NotFoundError" || name === "AbortError") && granted) return [device];
            throw error;
          },
        );
      }
      granted = true;
      device.opened = true;
      return Promise.resolve([device]);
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

  function emptyButtons() {
    return {
      dots: 0,
      space: false,
      panLeft: false,
      panRight: false,
      backspace: false,
      home: false,
      end: false,
      fn: 0,
      router: -1,
    };
  }

  function dotMask(values) {
    let mask = 0;
    if (!Array.isArray(values)) return 0;
    for (const dot of values) {
      if (Number.isInteger(dot) && dot >= 1 && dot <= 8) mask |= 1 << (dot - 1);
    }
    return mask & 0xff;
  }

  function buttonsFromDetail(detail) {
    const action = detail && detail.action;
    if (!action || action === "dot") return null;
    const buttons = emptyButtons();
    if (action === "insert") {
      buttons.dots = dotMask(detail.dots);
      return buttons;
    }
    if (action === "space") {
      buttons.space = true;
      return buttons;
    }
    if (action === "backspace") {
      buttons.backspace = true;
      return buttons;
    }
    if (action === "home") {
      buttons.home = true;
      return buttons;
    }
    if (action === "end") {
      buttons.end = true;
      return buttons;
    }
    if (action === "pan-left") {
      buttons.panLeft = true;
      return buttons;
    }
    if (action === "pan-right") {
      buttons.panRight = true;
      return buttons;
    }
    if (action === "routing") {
      if (!Number.isInteger(detail.cell) || detail.cell < 0 || detail.cell >= cellCount)
        return null;
      buttons.router = detail.cell;
      return buttons;
    }
    if (action === "function") {
      const n = Number(String(detail.key || "").replace(/^F/i, ""));
      if (n < 1 || n > 4) return null;
      buttons.fn = n;
      return buttons;
    }
    return null;
  }

  function setBit(bytes, index) {
    bytes[index >> 3] |= 1 << (index & 7);
  }

  function encodeButtons(buttons) {
    const bytes = new Uint8Array(Math.ceil((18 + cellCount) / 8));
    for (let index = 0; index < 8; index += 1) {
      if (buttons.dots & (1 << index)) setBit(bytes, index);
    }
    if (buttons.space) setBit(bytes, 8);
    if (buttons.panLeft) setBit(bytes, 9);
    if (buttons.panRight) setBit(bytes, 10);
    if (buttons.backspace) setBit(bytes, 11);
    if (buttons.home) setBit(bytes, 12);
    if (buttons.end) setBit(bytes, 13);
    if (buttons.fn >= 1 && buttons.fn <= 4) setBit(bytes, 13 + buttons.fn);
    if (buttons.router >= 0 && buttons.router < cellCount) setBit(bytes, 18 + buttons.router);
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
    if (left && lastEditable && lastEditable.isConnected && isEditable(lastEditable))
      return lastEditable;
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

  function caretIndex(detail) {
    if (!detail) return null;
    if (Number.isInteger(detail.textIndex) && detail.textIndex >= 0) return detail.textIndex;
    if (Number.isInteger(detail.absoluteCell) && detail.absoluteCell >= 0)
      return detail.absoluteCell;
    if (Number.isInteger(detail.cell) && detail.cell >= 0) return detail.cell;
    return null;
  }

  function typeFromDetail(detail) {
    const action = detail && detail.action;
    const el = targetField();
    if (!el || !action) return;
    focusField(el);
    if (action === "space") insertText(el, " ");
    else if (action === "backspace") backspace(el);
    else if (action === "home") moveCaret(el, 0);
    else if (action === "end") moveCaret(el, isTextControl(el) ? el.value.length : 1e9);
    else if (action === "routing") {
      const index = caretIndex(detail);
      if (index == null) return;
      moveCaret(el, index);
    }
  }

  function dispatchReport(buttons) {
    const bytes = encodeButtons(buttons);
    const view = new DataView(bytes.buffer);
    const event = new Event("inputreport", { cancelable: true });
    Object.defineProperties(event, {
      device: { value: device },
      reportId: { value: REPORT_ID },
      data: { value: view },
    });
    device.dispatchEvent(event);
    return event;
  }

  function emitInput(detail, options) {
    const buttons = buttonsFromDetail(detail || {});
    if (!buttons) return;
    const press = dispatchReport(buttons);
    const allow = (!options || options.typeIntoFocus !== false) && !press.defaultPrevented;
    if (allow) typeFromDetail(detail || {});
    dispatchReport(emptyButtons());
  }

  function setCellCount(count) {
    const next = Math.max(8, Math.min(80, count | 0));
    if (next === cellCount) return;
    cellCount = next;
    device.collections = buildCollections(cellCount);
    dispatchReport(emptyButtons());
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

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || typeof event.data !== "object") return;
    if (event.data.source !== "plage-braille-ext") return;
    if (event.data.type === "hid-input") emitInput(event.data.detail);
    else if (event.data.type === "hid-geometry") setCellCount(event.data.cellCount);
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
    setCellCount,
  };
})();
