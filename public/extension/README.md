# Plage braille

Extension Chrome (Manifest V3) : un **panneau latéral** qui simule une plage braille, pour tester une application web — en particulier **vis-à-vis** — sans matériel.

La ligne affiche les cellules de la table d’accords choisie (Igel par défaut), avec le caractère imprimé en regard (mode vis-à-vis). Rien n’est envoyé à un serveur : le texte du champ focalisé reste dans le navigateur.

## Installation

1. Téléchargez ou clonez ce dossier (`extension/`, avec `manifest.json` à la racine).
2. Ouvrez `chrome://extensions`.
3. Activez le **mode développeur**.
4. **Charger l’extension non empaquetée**, et choisissez ce dossier.
5. Cliquez l’icône de l’extension : le panneau s’ouvre à droite.

Le script de contenu est injecté sur toutes les pages `http` et `https`. Les pages `file://` ne sont pas couvertes. Les champs mot de passe ne sont jamais lus.

## Utilisation

- **Préc. / Suiv.** décalent la fenêtre d’une longueur de plage (pan left / pan right).
- **Début / Fin** amènent la fenêtre au début ou à la fin du texte, et envoient l’action correspondante à la page.
- **Mode** : les quatre modes de vis-à-vis. **Tempo d’appui** n’apparaît qu’en « encodage quand on appuie » (immédiat, 1/10 s, 1/2 s, 1 s). Le relâchement groupe les touches écartées de moins de 100 ms, sans réglage.
- Les **huit boutons** à l’écran ne s’utilisent qu’en mode **interrupteurs au bouton**. Un appui allume ou éteint le point ; **Encoder** écrit le caractère de la table (`insert`, champs `text` et `dots`).
- Avec le **mapping clavier**, les codes physiques `KeyA` `KeyS` `KeyD` `KeyF` `KeyJ` `KeyK` `KeyL` `Semicolon` (`a s d f j k l ;` sur un clavier US ANSI) composent l’accord selon le mode, au lieu d’envoyer `dot`.
- La **table** choisie est affichée sous les réglages (lettres, accents, chiffres, signes, et les majuscules présentes). Chaque signe est un bouton : un clic insère le caractère.
- La rangée de **boutons de routage** (un sous chaque cellule, ici au-dessus des points) place le curseur.
- **F1–F4**, **Espace** et **Effacer** envoient une action, sans effet local autre que le retour visuel.
- **Cellules** : 8 à 80, raccourcis 20 et 40. Défaut : 20.
- **Table** : `igel.ttb` au démarrage, `ffg.ttb` à côté. Ce sont les fichiers du dossier `tables/`, les mêmes qu’à la racine du dépôt. Un caractère de la table occupe une cellule.
- **Rendu** : Vis-à-vis (points + caractère), Unicode (U+2800–U+28FF), ou Points seuls.
- **Suivre le focus** : si la page n’envoie pas de mise à jour, la plage affiche le champ focalisé, le contenu éditable, ou la sélection.
- **Texte local** : injecte une ligne sans passer par la page (pratique hors vis-à-vis).
- **Mapping clavier** : quand il est actif, une pastille ambre « Clavier actif » s’allume et le pourtour du panneau passe à l’ambre. **Échap** le coupe. Les raccourcis du navigateur (Ctrl/Alt/Cmd) ne sont pas interceptés.

### Huit boutons (US ANSI)

Ces touches sont fixes : ce sont les codes physiques d’un clavier US ANSI (`KeyA` … `Semicolon`), pas les caractères produits par une disposition AZERTY. Le préréglage AZERTY ou QWERTY ne change que les lettres de routage.

| Touche | Point |
| --- | --- |
| `a` | 7 |
| `s` | 3 |
| `d` | 2 |
| `f` | 1 |
| `j` | 4 |
| `k` | 5 |
| `l` | 6 |
| `;` | 8 |

### Reste du mapping

| Touche | Action |
| --- | --- |
| Flèche gauche / droite | Panoramique |
| Début / Fin | Début / fin de la fenêtre |
| Espace | `space` |
| Retour arrière | `backspace` |
| F1 F2 F3 F4 | `function` (`key`: `"F1"` …) |
| Autres lettres du préréglage | Routage des cellules, dans l’ordre, en sautant `a s d f j k l ;` |
| Maj + la même lettre | Routage de la fenêtre suivante |

Le préréglage **AZERTY** part de `a z e r t y u i o p q s d f g h j k l m`, le préréglage **QWERTY** de `q w e r t y u i o p a s d f g h j k l ;`. Ce sont les caractères produits (`event.key`). Les huit touches des points ne servent jamais au routage. Les lettres de routage restantes s’affichent sur les cellules tant que le mapping est actif.

Le mapping est aussi actif **dans la page** (pas seulement quand le panneau a le focus), pour pouvoir piloter la plage tout en regardant l’application.

## Protocole

Deux événements, dans les deux sens. Le script `page-bridge.js` (monde MAIN) expose aussi `window.BrailleDisplay`.

### La page envoie le texte

```js
window.BrailleDisplay.update({
  text: "Bonjour",
  cursor: 0,              // index UTF-16, comme selectionStart
  source: "vis-a-vis",    // libellé affiché dans la barre d’état
});
```

Équivalents :

```js
window.dispatchEvent(new CustomEvent("braille-display-update", {
  detail: { text: "Bonjour", cursor: 0, source: "vis-a-vis" },
}));

window.postMessage({
  type: "braille-display-update",
  detail: { text: "Bonjour", cursor: 0 },
}, "*");
```

Champs utiles de `detail` :

| Champ | Rôle |
| --- | --- |
| `text` | Texte imprimé. La plage le transcrit avec la table choisie si `cells` et `braille` sont absents. |
| `braille` | Chaîne Unicode U+2800–U+28FF déjà traduite. Prioritaire sur `text`. |
| `labels` | Tableau de libellés, une entrée par cellule de `braille`. |
| `cells` | Tableau riche, prioritaire sur tout le reste. Voir plus bas. |
| `cursor` | Index du curseur. |
| `cursorKind` | `"text"` (défaut) ou `"cell"` (index absolu dans `cells`). |
| `source` | Nom affiché, par ex. `"vis-a-vis"`. |
| `authoritative` | `true` par défaut. Suspend le suivi du focus. Mettre `false` pour laisser le focus continuer à alimenter la ligne. |

Sans `cells` ni `braille`, chaque caractère devient une cellule selon la table choisie. L’espace et le saut de ligne restent des cellules vides. `textIndex` est l’index UTF-16 du caractère.

### La plage envoie une action

```js
const stop = window.BrailleDisplay.onAction((detail) => {
  console.log(detail.action, detail);
});

window.addEventListener("braille-display-action", (event) => {
  const { action, cell, textIndex, key } = event.detail;
});
```

`detail` :

| Champ | Rôle |
| --- | --- |
| `action` | `insert`, `dot`, `pan-left`, `pan-right`, `home`, `end`, `routing`, `space`, `backspace`, `function` |
| `cell` | Index dans la fenêtre visible (0 = cellule de gauche), ou `null` |
| `absoluteCell` | Index dans toute la ligne transcrite |
| `textIndex` | Index UTF-16 dans `text`, ou `null` (cellule vide en fin de ligne) |
| `key` | `"a"` … `";"` pour un point, `"F1"` … `"F4"` pour une fonction, sinon `null` |
| `dot` | Point 1–8 pour l’action `dot`, sinon `null` |
| `text` | Caractère inséré par `insert`, sinon `null` |
| `offset`, `cellCount` | Fenêtre après l’action |
| `source` | `"button"`, `"keyboard"`, `"chord"` ou `"chart"` |
| `label`, `unicode`, `dots` | Cellule concernée, ou points de l’accord pour `insert` (`dots` : `[1, 2]`) |
| `edge` | `true` si le panoramique n’a pas pu avancer |

Le panoramique est appliqué par la plage (elle découpe la ligne). L’événement est quand même émis, pour qu’une application qui gère elle-même sa fenêtre puisse réagir. Un `braille-display-update` suivant remplace le tampon.

### Cellule (`cells[]`)

```js
{
  mask: 0x13,          // bits des points, bit 0 = point 1 … bit 7 = point 8
  unicode: "⠓",
  label: "h",
  textIndex: 0,
  kind: "char"         // char | cap | num | space | break | raw | unknown
}
```

`dots: [1, 2, 5]` est accepté à la place de `mask`.

## Adapter le rendu à vis-à-vis

Le mode **Vis-à-vis** est le défaut : matrice 2×4 (points 1–8, 7 et 8 réservés au curseur) et caractère en dessous.

Dans la console du panneau, ou en haut de `sidepanel.js` :

```js
globalThis.VisAVisRender = {
  labelText(cell) {
    return cell.label;
  },
};
```

Le CSS se pilote sans toucher au balisage. Variables dans `sidepanel.css` :

```css
:root {
  --vv-dot-on: #f3efe4;
  --vv-dot-off: #2a3140;
  --vv-label: #a39886;
  --vv-cell-bg: transparent;
  --vv-cursor: #8fd0b0;
}
```

Sélecteurs stables : `.col[data-kind="char"|"cap"|"num"|"space"|"break"|"raw"|"unknown"]`, `.dot[data-dot="1"]`, `.dot.on`, `.glyph`, `.label`, `.line[data-render="visavis"|"unicode"|"dots"]`.

Le curseur allume les points 7 et 8 (style NVDA) en plus d’un fond. `showCursorPins` dans les réglages stockés (`chrome.storage.local`, clé `settings`) permet de les couper.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `manifest.json` | Manifest V3, side panel, scripts de contenu |
| `background.js` | Service worker, relais, mémoire de la dernière ligne par onglet |
| `sidepanel.html` / `.css` / `.js` | La plage |
| `braille-core.js` | Transcription, tables, raccourcis, normalisation du protocole |
| `chord-input.js` | Quatre modes d’écriture |
| `chord-chart.js` | Grille cliquable de la table choisie |
| `text-table.js` | Lecture des fichiers `.ttb` |
| `tables/` | `igel.ttb`, `ffg.ttb`, et `index.json` |
| `page-bridge.js` | Monde de la page : `BrailleDisplay` et les événements |
| `content.js` | Focus, mapping clavier, accords, passage des messages |
| `icons/` | Icône de la barre d’outils |

## Permissions

- `sidePanel` — afficher le panneau.
- `storage` — mémoriser cellules, table, mode d’écriture, rendu, mapping, suivi du focus.
- hôte `<all_urls>` — lire le champ focalisé et renvoyer les actions à la page.

Aucun télémétrie, aucun réseau.
