import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import {
  chordDot,
  isNumpadCode,
  numpadCommand,
  rawDots,
  type Binding,
} from "../../public/extension/braille-core.js";
import "../../public/extension/hid-device.js";

function publicAsset(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\//, "")}`;
}

const SNIPPET = `window.BrailleDisplay.update({
  cells: [{ dots: [1, 2], textIndex: 0, kind: "raw" }],
  cursor: 1,
  cursorKind: "cell",
  source: "vis-a-vis",
});

window.addEventListener("braille-display-action", (event) => {
  const { action, dots } = event.detail;
});`;

const BOOT_HASH = encodeURIComponent(
  JSON.stringify({
    cells: [],
    cursor: 0,
    cursorKind: "cell",
    source: "vis-à-vis",
    authoritative: true,
  }),
);

const PANEL_SRC = `${publicAsset("extension/sidepanel.html")}#${BOOT_HASH}`;
const ZIP_HREF = publicAsset("plage-braille.zip");

type RawCell = { dots: number[] };

type ActionDetail = {
  action: string;
  cell?: number | null;
  absoluteCell?: number | null;
  textIndex?: number | null;
  key?: string | null;
  dot?: number | null;
  offset?: number;
  cellCount?: number;
  source?: string;
  label?: string | null;
  unicode?: string | null;
  dots?: number[] | null;
  text?: string | null;
  edge?: boolean;
};

type LogItem = { id: number; summary: string };

function summarize(detail: ActionDetail) {
  const bits = [
    detail.action,
    detail.key || "",
    detail.dot != null ? `point ${detail.dot}` : "",
    detail.cell != null ? `cellule ${detail.cell + 1}` : "",
    detail.textIndex != null ? `index ${detail.textIndex}` : "",
    detail.dots?.length ? `points ${detail.dots.join("-")}` : "",
    detail.source || "",
    detail.edge ? "bord" : "",
  ].filter(Boolean);
  return bits.join(" · ");
}

function codeOf(cell: RawCell) {
  return cell.dots.length ? cell.dots.join("-") : "∅";
}

function payloadOf(cells: RawCell[], cursor: number) {
  return {
    cells: cells.map((cell, index) => ({
      dots: cell.dots,
      textIndex: index,
      kind: cell.dots.length ? "raw" : "space",
    })),
    cursor,
    cursorKind: "cell" as const,
    source: "vis-à-vis",
    authoritative: true as const,
  };
}

function applyCells(cells: RawCell[], cursor: number, detail: ActionDetail) {
  const dots = rawDots(detail.dots ?? []);
  if (detail.action === "insert") {
    if (dots.length === 0) return null;
    const next = cells.slice();
    next.splice(cursor, 0, { dots });
    return { cells: next, cursor: cursor + 1 };
  }
  if (detail.action === "space") {
    const next = cells.slice();
    next.splice(cursor, 0, { dots: [] });
    return { cells: next, cursor: cursor + 1 };
  }
  if (detail.action === "backspace") {
    if (cursor === 0) return null;
    const next = cells.slice();
    next.splice(cursor - 1, 1);
    return { cells: next, cursor: cursor - 1 };
  }
  if (detail.action === "home") return { cells, cursor: 0 };
  if (detail.action === "end") return { cells, cursor: cells.length };
  if (detail.action === "routing") {
    const index =
      typeof detail.absoluteCell === "number" && detail.absoluteCell >= 0
        ? detail.absoluteCell
        : typeof detail.textIndex === "number" && detail.textIndex >= 0
          ? detail.textIndex
          : null;
    if (index == null) return null;
    return { cells, cursor: Math.min(index, cells.length) };
  }
  return null;
}

export function Bench() {
  const [cells, setCells] = useState<RawCell[]>([]);
  const [cursor, setCursor] = useState(0);
  const [frameReady, setFrameReady] = useState(false);
  const [log, setLog] = useState<LogItem[]>([]);
  const [lastRaw, setLastRaw] = useState("En attente d’une touche de la plage.");
  const frameRef = useRef<HTMLIFrameElement>(null);
  const cellsRef = useRef<RawCell[]>([]);
  const cursorRef = useRef(0);
  const seq = useRef(0);
  const live = useRef<{ keyboard: boolean; bindings: Binding[] }>({ keyboard: false, bindings: [] });

  useEffect(() => {
    if (!frameReady) return;
    const payload = payloadOf(cellsRef.current, cursorRef.current);
    frameRef.current?.contentWindow?.postMessage(
      { source: "plage-host", type: "display-update", payload, origin: "page" },
      "*",
    );
    window.dispatchEvent(new CustomEvent("braille-display-update", { detail: payload }));
  }, [cells, cursor, frameReady]);

  useEffect(() => {
    function poke() {
      frameRef.current?.contentWindow?.postMessage({ source: "plage-host", type: "hello" }, "*");
    }
    function onMessage(event: MessageEvent) {
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data;
      if (!data || data.source !== "plage-panel") return;
      if (data.type === "ready" || data.type === "settings") {
        live.current.keyboard = !!data.settings?.keyboard;
        live.current.bindings = Array.isArray(data.settings?.bindings) ? data.settings.bindings : [];
        setFrameReady(true);
      }
      if (data.type === "display-action") apply(data.detail as ActionDetail);
    }
    function postKey(type: "keydown" | "keyup", event: KeyboardEvent) {
      frameRef.current?.contentWindow?.postMessage(
        {
          source: "plage-host",
          type,
          code: event.code,
          key: event.key,
          repeat: event.repeat,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
        },
        "*",
      );
    }
    function onKey(event: KeyboardEvent) {
      if (!live.current.keyboard || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isNumpadCode(event.code)) {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (chordDot(event.code) != null || numpadCommand(event.code)) postKey("keydown", event);
        return;
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      live.current.keyboard = false;
      postKey("keydown", event);
    }
    function onKeyUp(event: KeyboardEvent) {
      if (!live.current.keyboard || event.metaKey || event.ctrlKey || event.altKey) return;
      if (!isNumpadCode(event.code)) return;
      event.preventDefault();
      event.stopPropagation();
      if (chordDot(event.code) != null) postKey("keyup", event);
    }
    function apply(detail: ActionDetail) {
      setLastRaw(JSON.stringify(detail, null, 2));
      setLog((prev) => [{ id: ++seq.current, summary: summarize(detail) }, ...prev].slice(0, 6));
      const next = applyCells(cellsRef.current, cursorRef.current, detail);
      const actionEvent = new CustomEvent("braille-display-action", { detail, cancelable: true });
      if (next) actionEvent.preventDefault();
      window.dispatchEvent(actionEvent);
      window.PlageHID?.emitInput(detail, { typeIntoFocus: !actionEvent.defaultPrevented });
      if (!next) return;
      cellsRef.current = next.cells;
      cursorRef.current = next.cursor;
      setCells(next.cells);
      setCursor(next.cursor);
    }
    window.addEventListener("message", onMessage);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp, true);
    poke();
    const retry = window.setTimeout(poke, 400);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.clearTimeout(retry);
    };
  }, []);

  const shown = cells.map(codeOf);
  shown.splice(cursor, 0, "|");

  return (
    <main className="studio">
      <header className="bar">
        <div>
          <p className="eyebrow">Extension Chrome · panneau latéral</p>
          <h1>Plage</h1>
          <p className="lede">
            Banc d’essai d’une plage braille. Le cadre de droite est l’interface réelle de l’extension,
            branchée sur cette page par les événements <code>braille-display-update</code> et{" "}
            <code>braille-display-action</code>.
          </p>
        </div>
        <a className="btn-amber" href={ZIP_HREF} download>
          <Download size={18} aria-hidden="true" />
          Télécharger l’extension
        </a>
      </header>

      <div className="workspace">
        <section className="sheet">
          <div>
            <p className="kicker">Page sous test</p>
            <h2>vis-à-vis</h2>
          </div>
          <p className="note">
            La page et la plage s’échangent des codes bruts, points 1 à 8. Rien n’est traduit en
            caractère. Espace ajoute une cellule vide, Effacer retire la précédente, le routage, Début
            et Fin déplacent le curseur. Activez le mapping clavier, puis tapez ici : a s d f j k l ;
            (points 7 3 2 1 4 5 6 8, clavier US ANSI) composent l’accord. Échap le coupe.
          </p>
          <p className="editor" aria-label="Codes braille de la page">
            {cells.length === 0 && cursor === 0 ? "|" : shown.join(" ")}
          </p>

          <div className="log" aria-live="polite">
            <h3>Dernière action</h3>
            <pre>{lastRaw}</pre>
            {log.length > 1 ? (
              <ul>
                {log.slice(1).map((item) => (
                  <li key={item.id}>{item.summary}</li>
                ))}
              </ul>
            ) : null}
          </div>

          <details className="fold" data-plage-ignore>
            <summary>Protocole</summary>
            <p>
              Dans la vraie extension, <code>window.BrailleDisplay</code> est injecté dans la page. Ici, les
              mêmes événements sont émis sur cette fenêtre. La plage est aussi un périphérique WebHID
              simulé (<code>navigator.hid</code>, « Plage braille ») : l’octet 1 d’un insert est le masque
              des points.
            </p>
            <pre>{SNIPPET}</pre>
          </details>

          <details className="fold" data-plage-ignore>
            <summary>Installer dans Chrome</summary>
            <ol>
              <li>Téléchargez le zip et décompressez-le.</li>
              <li>Ouvrez chrome://extensions et activez le mode développeur.</li>
              <li>Chargez le dossier <code>extension</code> (celui qui contient manifest.json).</li>
              <li>Cliquez l’icône de l’extension pour ouvrir le panneau latéral.</li>
            </ol>
            <p>Le détail du protocole, du mapping AZERTY et des hooks vis-à-vis est dans le README du zip.</p>
          </details>
        </section>

        <div className="device">
          <iframe
            ref={frameRef}
            title="Panneau latéral de la plage braille"
            src={PANEL_SRC}
            onLoad={() => {
              frameRef.current?.contentWindow?.postMessage({ source: "plage-host", type: "hello" }, "*");
            }}
          />
        </div>
      </div>
    </main>
  );
}
