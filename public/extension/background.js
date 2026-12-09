/**
 * Service worker : ouvre le panneau, mémorise la dernière ligne par onglet,
 * et relaie les messages entre la page et le side panel.
 */
/* global chrome */
import { bindingsFor, DEFAULT_SETTINGS } from "./braille-core.js";

const memory = new Map();
const pagePorts = new Map();
const visTabs = new Set();
let lastPageTabId = null;
let lastVisTabId = null;

function markVis(tabId, present) {
  if (tabId == null) return;
  if (present) {
    visTabs.add(tabId);
    lastVisTabId = tabId;
  } else {
    visTabs.delete(tabId);
    if (lastVisTabId === tabId) lastVisTabId = [...visTabs].at(-1) ?? null;
  }
}

function rememberPage(tabId) {
  if (tabId == null) return;
  lastPageTabId = tabId;
  chrome.storage.session.set({ focusedTabId: tabId }).catch(() => {});
}

async function rememberedPage() {
  if (lastPageTabId != null) return lastPageTabId;
  try {
    const bag = await chrome.storage.session.get("focusedTabId");
    if (Number.isInteger(bag.focusedTabId)) {
      lastPageTabId = bag.focusedTabId;
      return lastPageTabId;
    }
  } catch {
    /* storage.session indisponible */
  }
  return null;
}

function activeNormalTabId() {
  return new Promise((resolve) => {
    if (!chrome.windows?.getAll) {
      resolve(null);
      return;
    }
    chrome.windows.getAll({ populate: true, windowTypes: ["normal"] }, (windows) => {
      if (chrome.runtime.lastError || !windows) {
        resolve(null);
        return;
      }
      const focused = windows.find((window) => window.focused) || windows[0];
      const tab = focused?.tabs?.find((candidate) => candidate.active);
      resolve(tab?.id ?? null);
    });
  });
}

function deliverAction(tabId, detail) {
  const port = pagePorts.get(tabId);
  if (port) {
    try {
      port.postMessage({ type: "display-action", detail });
      return;
    } catch {
      /* port mort : on retombe sur sendMessage */
    }
  }
  chrome.tabs.sendMessage(tabId, { type: "display-action", detail }).catch(() => {});
}

async function resolveActionTab(requested) {
  // Les accords ne partent que vers un onglet vis-à-vis.
  if (requested != null && visTabs.has(requested)) return requested;
  if (lastVisTabId != null && visTabs.has(lastVisTabId)) return lastVisTabId;
  const active = await activeNormalTabId();
  if (active != null && visTabs.has(active)) return active;
  if (visTabs.size === 1) return visTabs.values().next().value;
  return null;
}

function withBindings(settings) {
  const base = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  return { ...base, bindings: bindingsFor(base.keymap || "azerty") };
}

async function putLast(tabId, data) {
  memory.set(tabId, data);
  try {
    await chrome.storage.session.set({ ["tab:" + tabId]: data });
  } catch {
    /* storage.session indisponible : la mémoire du worker suffit */
  }
}

async function getLast(tabId) {
  try {
    const bag = await chrome.storage.session.get("tab:" + tabId);
    if (bag["tab:" + tabId]) return bag["tab:" + tabId];
  } catch {
    /* ignore */
  }
  return memory.get(tabId) || null;
}

function broadcastSettings(settings) {
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id == null) continue;
      chrome.tabs.sendMessage(tab.id, { type: "settings", settings }).catch(() => {});
    }
  });
}

async function ensureDefaults() {
  const bag = await chrome.storage.local.get("settings");
  if (!bag.settings) {
    await chrome.storage.local.set({ settings: withBindings(DEFAULT_SETTINGS) });
  }
}

function openPanelBehavior() {
  if (!chrome.sidePanel?.setPanelBehavior) return;
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

openPanelBehavior();
chrome.runtime.onInstalled.addListener(() => {
  openPanelBehavior();
  void ensureDefaults();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  markVis(tabId, false);
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "plage-page" || port.sender?.tab?.id == null) return;
  const tabId = port.sender.tab.id;
  pagePorts.set(tabId, port);
  port.onDisconnect.addListener(() => {
    if (pagePorts.get(tabId) === port) pagePorts.delete(tabId);
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "get-last") {
    getLast(msg.tabId).then((row) => sendResponse(row));
    return true;
  }

  if (msg.type === "display-update") {
    const tabId = sender.tab?.id ?? msg.tabId ?? null;
    const row = {
      payload: msg.payload ?? {},
      origin: msg.origin || "page",
      via: typeof msg.via === "string" ? msg.via : "page",
      tabId,
      at: Date.now(),
    };
    if (tabId != null) {
      void putLast(tabId, row);
      rememberPage(tabId);
    }
    chrome.runtime.sendMessage({ type: "display-update", ...row }).catch(() => {});
    return;
  }

  if (msg.type === "vis-a-vis") {
    markVis(sender.tab?.id ?? null, msg.present === true);
    return;
  }

  if (msg.type === "display-action") {
    const requested = Number.isInteger(msg.tabId) ? msg.tabId : null;
    resolveActionTab(requested).then((tabId) => {
      if (tabId != null) deliverAction(tabId, msg.detail);
      sendResponse({ ok: tabId != null });
    });
    return true;
  }

  if (msg.type === "hotkey") {
    const tabId = sender.tab?.id ?? msg.tabId ?? null;
    chrome.runtime.sendMessage({ type: "hotkey", binding: msg.binding, tabId }).catch(() => {});
    return;
  }

  if (msg.type === "chord") {
    const tabId = sender.tab?.id ?? msg.tabId ?? null;
    chrome.runtime.sendMessage({ type: "chord", phase: msg.phase, code: msg.code, tabId }).catch(() => {});
    return;
  }

  if (msg.type === "settings") {
    const settings = withBindings(msg.settings);
    chrome.storage.local.set({ settings });
    broadcastSettings(settings);
    return;
  }

  if (msg.type === "keyboard-off") {
    chrome.storage.local.get("settings", (bag) => {
      const settings = withBindings({ ...(bag.settings || {}), keyboard: false });
      chrome.storage.local.set({ settings });
      broadcastSettings(settings);
      chrome.runtime.sendMessage({ type: "keyboard-off" }).catch(() => {});
    });
  }
});
