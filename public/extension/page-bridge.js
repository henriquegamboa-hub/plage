/**
 * Monde MAIN (la page). Expose window.BrailleDisplay et fait le pont
 * entre CustomEvent / postMessage et le content script isolé.
 *
 * Page → plage :
 *   window.BrailleDisplay.update({ text, cursor, source })
 *   ou  dispatchEvent(new CustomEvent("braille-display-update", { detail }))
 *   ou  postMessage({ type: "braille-display-update", detail }, "*")
 *
 * Plage → page :
 *   window.addEventListener("braille-display-action", (e) => e.detail)
 *   ou  BrailleDisplay.onAction((detail) => {})
 */
(function () {
  if (window.__plageBrailleBridge) return;
  window.__plageBrailleBridge = true;

  function forward(detail) {
    try {
      window.postMessage(
        { source: "plage-braille-page", type: "braille-display-update", detail: detail ?? {} },
        "*",
      );
    } catch {
      /* détail non clonable */
    }
  }

  window.BrailleDisplay = {
    update(detail) {
      window.dispatchEvent(new CustomEvent("braille-display-update", { detail: detail ?? {} }));
    },
    onAction(handler) {
      const fn = (event) => handler(event.detail, event);
      window.addEventListener("braille-display-action", fn);
      return () => window.removeEventListener("braille-display-action", fn);
    },
  };

  window.addEventListener("braille-display-update", (event) => {
    forward(event.detail);
  });

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || typeof event.data !== "object") return;
    const data = event.data;

    if (data.source === "plage-braille-ext" && data.type === "braille-display-action") {
      window.dispatchEvent(new CustomEvent("braille-display-action", { detail: data.detail }));
      return;
    }

    if (
      data.type === "braille-display-update" &&
      data.source !== "plage-braille-page" &&
      data.source !== "plage-braille-ext"
    ) {
      const detail = data.detail && typeof data.detail === "object" ? data.detail : data;
      forward(detail);
    }
  });
})();
