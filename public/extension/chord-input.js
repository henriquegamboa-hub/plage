/** Quatre modes d’écriture, mêmes règles que la partie braille de vis-à-vis. */

const RELEASE_GRACE_MS = 100;

export const ENCODE_MODES = [
  { id: "release", label: "Encodage quand on relâche les touches" },
  { id: "press", label: "Encodage quand on appuie les touches" },
  { id: "toggle-release", label: "Interrupteurs, encodage au dernier relâchement" },
  { id: "toggle-button", label: "Interrupteurs, encodage au bouton" },
];

export const PRESS_TEMPOS = [
  { ms: 0, label: "Immédiat" },
  { ms: 100, label: "1/10 s" },
  { ms: 500, label: "1/2 s" },
  { ms: 1000, label: "1 s" },
];

/**
 * @param {{
 *   resolve: (dots: number[]) => { char: string, dots: number[] } | null,
 *   onPreview: (dots: number[]) => void,
 *   onProvisional: (hit: { char: string, dots: number[] } | null) => void,
 *   onCommit: (hit: { char: string, dots: number[] }) => void,
 *   onUnknown: () => void,
 *   onLock: () => void,
 * }} hooks
 */
export function createChordInput(hooks) {
  let mode = "release";
  let tempo = 0;
  const held = new Set();
  /** @type {Map<string, number>} */
  const sourceDot = new Map();
  const chord = new Set();
  const toggles = new Set();
  /** @type {Map<number, number>} */
  const grace = new Map();
  /** @type {{ inserted: boolean } | null} */
  let gesture = null;
  let pressCommitted = false;
  /** @type {number | null} */
  let pressTimer = null;
  /** @type {number | null} */
  let releaseTimer = null;

  function sorted(source) {
    return [...source].sort((a, b) => a - b);
  }

  function paint(dots) {
    if (mode !== "toggle-button") {
      hooks.onPreview(dots);
      return;
    }
    const merged = new Set([...toggles, ...dots]);
    hooks.onPreview([...merged].sort((a, b) => a - b));
  }

  function commitChord(dots) {
    const hit = hooks.resolve(dots);
    if (hit) hooks.onCommit(hit);
    else if (dots.length > 0) hooks.onUnknown();
  }

  function clearPressTimer() {
    if (pressTimer !== null) {
      window.clearTimeout(pressTimer);
      pressTimer = null;
    }
  }

  function clearReleaseTimer() {
    if (releaseTimer !== null) {
      window.clearTimeout(releaseTimer);
      releaseTimer = null;
    }
  }

  function flushStaleRelease(now) {
    let latest = 0;
    for (const at of grace.values()) latest = Math.max(latest, at);
    if (latest === 0 || now - latest <= RELEASE_GRACE_MS) return;
    for (const dot of grace.keys()) chord.delete(dot);
    grace.clear();
    clearReleaseTimer();
  }

  function chordAfterGroupedRelease(now) {
    flushStaleRelease(now);
    return sorted(chord);
  }

  function scheduleReleaseGrace() {
    clearReleaseTimer();
    if (grace.size === 0) return;
    releaseTimer = window.setTimeout(() => {
      releaseTimer = null;
      if (mode !== "release") return;
      for (const dot of grace.keys()) {
        if (!dotStillHeld(dot)) chord.delete(dot);
      }
      grace.clear();
      if (chordStillHeld()) paint(sorted(chord));
    }, RELEASE_GRACE_MS);
  }

  function notePartialRelease(dot) {
    const now = Date.now();
    flushStaleRelease(now);
    grace.set(dot, now);
    scheduleReleaseGrace();
  }

  function chordStillHeld() {
    for (const id of held) {
      if (mode === "toggle-button" && id.startsWith("ptr-")) continue;
      return true;
    }
    return false;
  }

  function dotStillHeld(dot) {
    for (const [id, value] of sourceDot) {
      if (value === dot && held.has(id)) return true;
    }
    return false;
  }

  function applyProvisional(hit) {
    if (!gesture) {
      gesture = { inserted: !!hit };
      hooks.onProvisional(hit);
      return;
    }
    if (gesture.inserted && hit) hooks.onProvisional(hit);
    else if (gesture.inserted && !hit) {
      hooks.onProvisional(null);
      gesture.inserted = false;
    } else if (!gesture.inserted && hit) {
      hooks.onProvisional(hit);
      gesture.inserted = true;
    }
  }

  function armPress() {
    if (tempo === 0) {
      applyProvisional(hooks.resolve(sorted(chord)));
      return;
    }
    clearPressTimer();
    pressTimer = window.setTimeout(() => {
      pressTimer = null;
      if (mode !== "press" || pressCommitted) return;
      pressCommitted = true;
      gesture = null;
      commitChord(sorted(chord));
    }, tempo);
  }

  function lock() {
    gesture = null;
    hooks.onLock();
  }

  return {
    get mode() {
      return mode;
    },
    get tempo() {
      return tempo;
    },
    held() {
      return held.size > 0;
    },
    toggleDots() {
      return sorted(toggles);
    },
    /** @param {string} id @param {number} dot */
    press(id, dot) {
      if (held.has(id)) return;
      held.add(id);
      sourceDot.set(id, dot);
      if (mode === "toggle-button") {
        if (toggles.has(dot)) toggles.delete(dot);
        else toggles.add(dot);
        paint([]);
        return;
      }
      if (mode === "toggle-release") {
        if (toggles.has(dot)) toggles.delete(dot);
        else toggles.add(dot);
        hooks.onPreview(sorted(toggles));
        return;
      }
      if (mode === "press" && tempo > 0 && pressCommitted) return;
      grace.delete(dot);
      chord.add(dot);
      paint(sorted(chord));
      if (mode === "release") scheduleReleaseGrace();
      if (mode === "press") armPress();
    },
    /** @param {string} id */
    release(id) {
      if (!held.has(id)) return;
      const dot = sourceDot.get(id);
      held.delete(id);
      sourceDot.delete(id);
      if (mode === "toggle-button") {
        paint([]);
        return;
      }
      if (mode === "toggle-release") {
        if (chordStillHeld()) {
          hooks.onPreview(sorted(toggles));
          return;
        }
        const dots = sorted(toggles);
        toggles.clear();
        hooks.onPreview([]);
        commitChord(dots);
        return;
      }
      if (mode === "press") {
        if (chordStillHeld()) {
          paint(sorted(chord));
          return;
        }
        clearPressTimer();
        const dots = sorted(chord);
        const committed = pressCommitted;
        const pending = gesture;
        pressCommitted = false;
        chord.clear();
        grace.clear();
        hooks.onPreview([]);
        if (tempo === 0) {
          if (pending && !pending.inserted && dots.length > 0) hooks.onUnknown();
        } else if (!committed) commitChord(dots);
        lock();
        return;
      }
      if (chordStillHeld()) {
        if (dot !== undefined && !dotStillHeld(dot)) notePartialRelease(dot);
        paint(sorted(chord));
        return;
      }
      clearReleaseTimer();
      const list = chordAfterGroupedRelease(Date.now());
      chord.clear();
      grace.clear();
      hooks.onPreview([]);
      commitChord(list);
    },
    encode() {
      const dots = sorted(toggles);
      if (dots.length === 0) return;
      const hit = hooks.resolve(dots);
      if (!hit) {
        hooks.onUnknown();
        return;
      }
      toggles.clear();
      hooks.onPreview([]);
      hooks.onCommit(hit);
    },
    /** @param {string} next */
    setMode(next) {
      mode = next;
      this.cancel();
    },
    /** @param {number} ms */
    setTempo(ms) {
      tempo = ms;
    },
    cancel() {
      clearPressTimer();
      clearReleaseTimer();
      held.clear();
      sourceDot.clear();
      grace.clear();
      pressCommitted = false;
      chord.clear();
      toggles.clear();
      hooks.onPreview([]);
      lock();
    },
  };
}
