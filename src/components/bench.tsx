import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { BRAILLE_TABLES, DEFAULT_BRAILLE_TABLE_ID } from "@/lib/braille";
import {
  chordDot,
  dots,
  matchBinding,
  unicodeFromMask,
  type Binding,
} from "../../public/extension/braille-core.js";

function publicAsset(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\//, "")}`;
}

const SAMPLE =
  "Bonjour vis-à-vis.\n\nCette ligne sert à tester la plage : les accents (café, être, Noël), les guillemets « oui », et le nombre 42. Elle est assez longue pour dépasser vingt cellules — utilisez Précédent et Suivant.";

const SNIPPET = `window.BrailleDisplay.update({
  text: "Bonjour",
  cursor: 0,
  source: "vis-a-vis",
});

window.addEventListener("braille-display-action", (event) => {
  const { action, cell, textIndex, key } = event.detail;
});`;

const BOOT_HASH = encodeURIComponent(
  JSON.stringify({ text: SAMPLE, cursor: 0, source: "vis-à-vis", authoritative: true }),
);

const PANEL_SRC = `${publicAsset("extension/sidepanel.html")}#${BOOT_HASH}`;
const ZIP_HREF = publicAsset("plage-braille.zip");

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
    detail.label ? `«${detail.label}»` : "",
    detail.text ? `texte ${detail.text}` : "",
    detail.dots?.length ? `points ${detail.dots.join("-")}` : "",
    detail.source || "",
    detail.edge ? "bord" : "",
  ].filter(Boolean);
  return bits.join(" · ");
}

function cellsFor(text: string, tableId: string) {
  const table = BRAILLE_TABLES.find((entry) => entry.id === tableId) ?? BRAILLE_TABLES[0];
  const src = text.slice(0, 8000);
  const cells: { mask: number; unicode: string; label: string; textIndex: number; kind: string }[] = [];
  for (let i = 0; i < src.length; ) {
    const cp = src.codePointAt(i);
    if (cp == null) break;
    const ch = String.fromCodePoint(cp);
    const push = (mask: number, label: string, kind: string) => {
      cells.push({ mask, unicode: unicodeFromMask(mask), label, textIndex: i, kind });
    };
    if (ch === "\r") {
      i += ch.length;
      continue;
    }
    if (ch === "\n") push(0, "↵", "break");
    else if (ch === " " || ch === "\t") push(0, "␣", "space");
    else if (cp >= 0x2800 && cp <= 0x28ff) push(cp - 0x2800, "", "raw");
    else {
      const found = table.dotsForChar(ch);
      if (found) push(dots(...found), ch, "char");
      else push(0, ch, "unknown");
    }
    i += ch.length;
  }
  return cells;
}

function payloadOf(text: string, cursor: number, rich: boolean, tableId: string) {
  const base = { text, cursor, source: "vis-à-vis", authoritative: true as const };
  if (!rich) return base;
  const cells = cellsFor(text, tableId);
  return { ...base, cells, braille: cells.map((cell) => cell.unicode).join("") };
}

export function Bench() {
  const [text, setText] = useState(SAMPLE);
  const [cursor, setCursor] = useState(0);
  const [rich, setRich] = useState(false);
  const [tableId, setTableId] = useState(DEFAULT_BRAILLE_TABLE_ID);
  const [frameReady, setFrameReady] = useState(false);
  const [log, setLog] = useState<LogItem[]>([]);
  const [lastRaw, setLastRaw] = useState("En attente d’une touche de la plage.");
  const frameRef = useRef<HTMLIFrameElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef(SAMPLE);
  const cursorRef = useRef(0);
  const seq = useRef(0);
  const live = useRef<{ keyboard: boolean; bindings: Binding[] }>({ keyboard: false, bindings: [] });

  useEffect(() => {
    const el = taRef.current;
    if (!el || document.activeElement !== el) return;
    if (el.selectionStart !== cursor) el.setSelectionRange(cursor, cursor);
  }, [text, cursor]);

  useEffect(() => {
    if (!frameReady) return;
    const payload = payloadOf(textRef.current, cursorRef.current, rich, tableId);
    frameRef.current?.contentWindow?.postMessage(
      { source: "plage-host", type: "display-update", payload, origin: "page" },
      "*",
    );
    window.dispatchEvent(new CustomEvent("braille-display-update", { detail: payload }));
  }, [text, cursor, rich, tableId, frameReady]);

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
        if (typeof data.settings?.table === "string") setTableId(data.settings.table);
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
    function isChord(event: KeyboardEvent) {
      return chordDot(event.code) != null && !event.metaKey && !event.ctrlKey && !event.altKey;
    }
    function onKey(event: KeyboardEvent) {
      const target = event.target;
      const ignored = target instanceof Element && !!target.closest("[data-plage-ignore]");
      if (!ignored && live.current.keyboard && isChord(event)) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) postKey("keydown", event);
        return;
      }
      if (ignored) return;
      if (!live.current.keyboard) return;
      if (event.key === "Escape") {
        event.preventDefault();
        live.current.keyboard = false;
        postKey("keydown", event);
        return;
      }
      if (!matchBinding(event, live.current.bindings)) return;
      event.preventDefault();
      event.stopPropagation();
      postKey("keydown", event);
    }
    function onKeyUp(event: KeyboardEvent) {
      if (!live.current.keyboard || !isChord(event)) return;
      event.preventDefault();
      event.stopPropagation();
      postKey("keyup", event);
    }
    function apply(detail: ActionDetail) {
      const current = textRef.current;
      let next = current;
      let caret = cursorRef.current;
      if (detail.action === "routing" && detail.textIndex != null && detail.textIndex >= 0) {
        caret = Math.min(detail.textIndex, current.length);
      } else if (detail.action === "space") {
        next = current.slice(0, caret) + " " + current.slice(caret);
        caret += 1;
      } else if (detail.action === "backspace") {
        if (caret > 0) {
          next = current.slice(0, caret - 1) + current.slice(caret);
          caret -= 1;
        }
      } else if (detail.action === "insert" && detail.text) {
        next = current.slice(0, caret) + detail.text + current.slice(caret);
        caret += detail.text.length;
      } else if (detail.action === "home") caret = 0;
      else if (detail.action === "end") caret = next.length;

      textRef.current = next;
      cursorRef.current = caret;
      setText(next);
      setCursor(caret);
      setLastRaw(JSON.stringify(detail, null, 2));
      setLog((prev) => [{ id: ++seq.current, summary: summarize(detail) }, ...prev].slice(0, 6));
      window.dispatchEvent(new CustomEvent("braille-display-action", { detail }));

      if (detail.action === "pan-left" || detail.action === "pan-right" || detail.action === "function") return;
      window.setTimeout(() => {
        const el = taRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(cursorRef.current, cursorRef.current);
      }, 0);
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

  function commit(next: string, caret: number) {
    textRef.current = next;
    cursorRef.current = caret;
    setText(next);
    setCursor(caret);
  }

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
            Le texte part vers la plage. Un routage y replace le curseur ; Espace, Effacer et un caractère
            encodé modifient la ligne ; Début et Fin déplacent le caret. Les quatre modes sont ceux de
            vis-à-vis : le tempo n’apparaît qu’à l’appui, le bouton Encoder qu’en mode interrupteurs. La
            table choisie s’affiche en dessous, et chaque signe s’insère d’un clic. Activez le mapping
            clavier, puis tapez ici : a s d f j k l ; (points 7 3 2 1 4 5 6 8, clavier US ANSI) composent
            l’accord. Échap le coupe.
          </p>
          <textarea
            ref={taRef}
            className="editor"
            spellCheck={false}
            aria-label="Texte de la page vis-à-vis"
            value={text}
            onChange={(event) => commit(event.target.value, event.target.selectionStart ?? 0)}
            onSelect={(event) => {
              const caret = event.currentTarget.selectionStart ?? 0;
              if (caret !== cursorRef.current) {
                cursorRef.current = caret;
                setCursor(caret);
              }
            }}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={rich}
              onChange={(event) => setRich(event.target.checked)}
            />
            Envoyer les cellules déjà traduites (chemin que vis-à-vis peut utiliser)
          </label>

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
              mêmes événements sont émis sur cette fenêtre.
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
