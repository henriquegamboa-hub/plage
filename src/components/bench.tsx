import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import {
  createHidHost,
  encodeOutput,
  maskFromDots,
  pickBraille,
  readLayout,
  webHid,
  type HidDevice,
  type HidInputReportEvent,
} from "@/lib/hid-braille";
import {
  chordDot,
  isNumpadCode,
  numpadCommand,
  rawDots,
} from "../../public/extension/braille-core.js";
import "../../public/extension/hid-device.js";

function publicAsset(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\//, "")}`;
}

const SNIPPET = `const [device] = await navigator.hid.getDevices();
await device.open();
await device.sendReport(1, new Uint8Array([0x01, 0x00]));

device.addEventListener("inputreport", (event) => {
  event.preventDefault();
});`;

const BOOT_HASH = encodeURIComponent(
  JSON.stringify({
    cells: [],
    cursor: 0,
    cursorKind: "cell",
    source: "vis-à-vis",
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
  return null;
}

function windowMasks(cells: RawCell[], offset: number, count: number): number[] {
  const masks: number[] = [];
  for (let index = 0; index < count; index += 1)
    masks.push(maskFromDots(cells[offset + index]?.dots));
  return masks;
}

export function Bench() {
  const [cells, setCells] = useState<RawCell[]>([]);
  const [cursor, setCursor] = useState(0);
  const [log, setLog] = useState<LogItem[]>([]);
  const [lastRaw, setLastRaw] = useState("En attente d’une touche de la plage.");
  const frameRef = useRef<HTMLIFrameElement>(null);
  const cellsRef = useRef<RawCell[]>([]);
  const cursorRef = useRef(0);
  const offsetRef = useRef(0);
  const countRef = useRef(20);
  const deviceRef = useRef<HidDevice | null>(null);
  const seq = useRef(0);
  const live = useRef({ keyboard: false });

  useEffect(() => {
    let alive = true;
    let device: HidDevice | null = null;
    let listener: EventListener | null = null;

    function reveal(caret: number) {
      const count = Math.max(1, countRef.current);
      const length = cellsRef.current.length;
      const max = Math.max(0, length - count);
      let offset = Math.max(0, Math.min(offsetRef.current, max));
      if (caret < offset || caret >= offset + count) {
        const anchor = Math.min(Math.max(caret, 0), Math.max(0, length - 1));
        offset = Math.min(max, Math.floor(anchor / count) * count);
      }
      offsetRef.current = offset;
    }

    async function flush() {
      const current = deviceRef.current;
      if (!current) return;
      const layout = readLayout(current);
      if (!layout || layout.cellCount <= 0) return;
      countRef.current = layout.cellCount;
      const max = Math.max(0, cellsRef.current.length - layout.cellCount);
      offsetRef.current = Math.max(0, Math.min(offsetRef.current, max));
      try {
        if (!current.opened) await current.open();
        await current.sendReport(
          layout.outputReportId,
          encodeOutput(layout, windowMasks(cellsRef.current, offsetRef.current, layout.cellCount)),
        );
      } catch {
        console.warn("[plage] envoi impossible");
      }
    }

    function commit(next: { cells: RawCell[]; cursor: number } | null, moveWindow: boolean) {
      if (!next) return;
      cellsRef.current = next.cells;
      cursorRef.current = next.cursor;
      if (moveWindow) reveal(next.cursor);
      setCells(next.cells);
      setCursor(next.cursor);
      void flush();
    }

    const session = createHidHost({
      chord(dots) {
        commit(applyCells(cellsRef.current, cursorRef.current, { action: "insert", dots }), true);
      },
      space() {
        commit(applyCells(cellsRef.current, cursorRef.current, { action: "space" }), true);
      },
      backspace() {
        commit(applyCells(cellsRef.current, cursorRef.current, { action: "backspace" }), true);
      },
      home() {
        offsetRef.current = 0;
        commit({ cells: cellsRef.current, cursor: 0 }, false);
      },
      end() {
        const count = Math.max(1, countRef.current);
        offsetRef.current = Math.max(0, cellsRef.current.length - count);
        commit({ cells: cellsRef.current, cursor: cellsRef.current.length }, false);
      },
      pan(direction) {
        const count = Math.max(1, countRef.current);
        const max = Math.max(0, cellsRef.current.length - count);
        offsetRef.current = Math.max(0, Math.min(max, offsetRef.current + direction * count));
        void flush();
      },
      route(cell) {
        const index = Math.max(0, Math.min(offsetRef.current + cell, cellsRef.current.length));
        commit({ cells: cellsRef.current, cursor: index }, false);
      },
      fn() {},
      resize(cellCount) {
        countRef.current = cellCount;
        void flush();
      },
    });

    async function connect() {
      const hid = webHid();
      if (!hid?.getDevices) return;
      const list = await hid.getDevices();
      if (!alive) return;
      const next = pickBraille(list);
      if (!next) return;
      if (device === next && listener) {
        session.sync(next);
        return;
      }
      if (device && listener) device.removeEventListener("inputreport", listener);
      device = next;
      deviceRef.current = next;
      listener = (event: Event) => {
        const report = event as HidInputReportEvent;
        report.preventDefault();
        session.report(next, report.reportId, report.data);
      };
      next.addEventListener("inputreport", listener);
      try {
        if (!next.opened) await next.open();
      } catch {
        console.warn("[plage] ouverture impossible");
        return;
      }
      if (!alive) return;
      const count = session.sync(next);
      if (count > 0) countRef.current = count;
      await flush();
    }

    function poke() {
      frameRef.current?.contentWindow?.postMessage({ source: "plage-host", type: "hello" }, "*");
    }

    function forwardOutput(event: MessageEvent) {
      if (event.source !== window || !event.data || typeof event.data !== "object") return;
      const data = event.data as { source?: string; type?: string; cells?: unknown[] };
      if (data.source !== "plage-braille-page" || data.type !== "hid-output") return;
      const received = Array.isArray(data.cells) ? data.cells : [];
      frameRef.current?.contentWindow?.postMessage(
        {
          source: "plage-host",
          type: "display-update",
          origin: "page",
          via: "hid",
          payload: {
            text: "",
            cells: received.map((mask) => ({
              mask: Number(mask) & 255,
              kind: Number(mask) ? "raw" : "space",
            })),
          },
        },
        "*",
      );
    }

    function onMessage(event: MessageEvent) {
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data;
      if (!data || data.source !== "plage-panel") return;
      if (data.type === "ready" || data.type === "settings") {
        live.current.keyboard = !!data.settings?.keyboard;
        const count = Number(data.settings?.cellCount);
        if (Number.isInteger(count)) window.PlageHID?.setCellCount(count);
        void connect();
      }
      if (data.type === "display-action") {
        const detail = data.detail as ActionDetail;
        setLastRaw(JSON.stringify(detail, null, 2));
        setLog((prev) => [{ id: ++seq.current, summary: summarize(detail) }, ...prev].slice(0, 6));
        window.PlageHID?.emitInput(detail);
      }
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

    window.addEventListener("message", forwardOutput);
    window.addEventListener("message", onMessage);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp, true);
    poke();
    const retry = window.setTimeout(poke, 400);
    return () => {
      alive = false;
      if (device && listener) device.removeEventListener("inputreport", listener);
      deviceRef.current = null;
      window.removeEventListener("message", forwardOutput);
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
            Banc d’essai d’une plage braille. Le cadre de droite est l’interface réelle de
            l’extension, branchée sur cette page par WebHID, les mêmes rapports qu’un afficheur
            braille.
          </p>
        </div>
        <a
          className="btn-amber"
          href={ZIP_HREF}
          download
          title="Télécharger le zip de l’extension, à charger dans Chrome."
        >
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
            caractère. Espace ajoute une cellule vide, Effacer retire la précédente, le routage,
            Début et Fin déplacent le curseur. Activez le mapping clavier, puis tapez sur le pavé
            numérique : 1 à 8 composent l’accord, 0 est une cellule vide, 9 efface, étoile et barre
            font défiler. Entrée envoie F1. Échap coupe le mapping. Les autres touches restent ici.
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
            <summary title="Voir le format des rapports entre la page et la plage.">
              Protocole
            </summary>
            <p>
              La plage est un périphérique WebHID (<code>navigator.hid</code>, « Plage braille »,
              page d’usage <code>0x41</code>). La page envoie les cellules avec{" "}
              <code>sendReport</code> : un octet par cellule, bit 0 = point 1. Les touches arrivent
              en <code>inputreport</code>. <code>preventDefault</code> laisse la page s’en charger.
            </p>
            <pre>{SNIPPET}</pre>
          </details>

          <details className="fold" data-plage-ignore>
            <summary title="Charger l’extension non empaquetée dans Chrome.">
              Installer dans Chrome
            </summary>
            <ol>
              <li>Téléchargez le zip et décompressez-le.</li>
              <li>Ouvrez chrome://extensions et activez le mode développeur.</li>
              <li>
                Chargez le dossier <code>extension</code> (celui qui contient manifest.json).
              </li>
              <li>Cliquez l’icône de l’extension pour ouvrir le panneau latéral.</li>
            </ol>
            <p>Le détail du protocole et du pavé numérique est dans le README du zip.</p>
          </details>

          <details className="fold" data-plage-ignore>
            <summary title="Voir la version de Plage et le commit déployé.">À propos</summary>
            <p>
              v{__APP_VERSION__} ({__GIT_COMMIT__}) · {__BUILD_DATE__}
            </p>
            <p>
              Plage est un banc d’essai d’une plage braille simulée, pour tester vis-à-vis sans
              matériel.
            </p>
          </details>
        </section>

        <div className="device">
          <iframe
            ref={frameRef}
            title="Panneau latéral de la plage braille"
            src={PANEL_SRC}
            onLoad={() => {
              frameRef.current?.contentWindow?.postMessage(
                { source: "plage-host", type: "hello" },
                "*",
              );
            }}
          />
        </div>
      </div>
    </main>
  );
}
