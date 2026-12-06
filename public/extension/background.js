/**
 * Service worker : ouvre le panneau, mémorise la dernière ligne par onglet,
 * et relaie les messages entre la page et le side panel.
 */
/* global chrome */
import { bindingsFor, DEFAULT_SETTINGS } from "./braille-core.js";

const memory = new Map();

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
      tabId,
      at: Date.now(),
    };
    if (tabId != null) void putLast(tabId, row);
    chrome.runtime.sendMessage({ type: "display-update", ...row }).catch(() => {});
    return;
  }

  if (msg.type === "display-action") {
    if (msg.tabId != null) {
      chrome.tabs.sendMessage(msg.tabId, { type: "display-action", detail: msg.detail }).catch(() => {});
    }
    return;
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
