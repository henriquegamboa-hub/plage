# Plage braille

Extension Chrome (Manifest V3) : un **panneau latéral** qui simule une plage braille, pour tester une application web — en particulier **vis-à-vis** — sans matériel.

La ligne affiche des cellules brutes : chaque cellule est un ensemble de points de 1 à 8. Plage ne traduit pas ces codes en caractères, ni l’inverse. Rien n’est envoyé à un serveur : le texte du champ focalisé reste dans le navigateur.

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
- Les **huit boutons** composent l’accord selon le mode. En **interrupteurs au bouton**, un appui allume ou éteint le point et **Encoder** envoie le code. Dans les trois autres modes, on maintient les points puis on les relâche, comme au clavier.
- Dans le panneau, les codes physiques `KeyA` `KeyS` `KeyD` `KeyF` `KeyJ` `KeyK` `KeyL` `Semicolon` (`a s d f j k l ;` sur un clavier US ANSI) composent l’accord selon le mode. Le **mapping clavier** étend ces touches à la page, quand le panneau n’a pas le focus et que le focus n’est pas dans un champ de texte. **Échap** coupe ce mapping.
- La rangée de **boutons de routage** (un sous chaque cellule, ici au-dessus des points) place le curseur. Quand le mapping est actif, ces boutons portent les raccourcis (`qwertyuiopgh`, puis `QWERTYUIOPGH` en QWERTY). Ce n’est pas le texte reçu.
- **Codes**, sous la ligne, résume les points reçus. **Messages** liste qui envoie quoi : `←` entre dans la plage (`page` vient de `BrailleDisplay.update`, `suivi` du focus), `→` part vers la page. Dans la console de la page, filtre `plage`.
- **F1–F4**, **Espace** et **Effacer** envoient une action, sans effet local autre que le retour visuel.
- **Cellules** : 8 à 80, raccourcis 20 et 40. Défaut : 20.
- **Rendu** : Vis-à-vis (points), Unicode (U+2800–U+28FF, le même masque), ou Points seuls.
- **Suivre le focus** : si la page n’envoie pas de mise à jour, la plage retient le texte du champ focalisé. Ce texte ne devient pas des cellules.
- **WebHID** : la page voit un périphérique « Plage braille » déjà autorisé. L’espace, l’effacement, le routage, Début et Fin peuvent écrire dans le focus. Un insert ne porte que le masque des points, dans l’octet 1. Un `preventDefault` sur l’action ou sur `inputreport` laisse la page s’en charger.
- **Mapping clavier** : quand il est actif, une pastille ambre « Clavier actif » s’allume et le pourtour du panneau passe à l’ambre. Il sert quand le focus est dans la page, hors d’un champ de texte. Dans le panneau, les accords au clavier marchent sans cette pastille. **Échap** coupe le mapping. Les raccourcis du navigateur (Ctrl/Alt/Cmd) ne sont pas interceptés.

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

Le mapping est aussi actif **dans la page** (pas seulement quand le panneau a le focus), pour pouvoir piloter la plage tout en regardant l’application. Il ne prend pas les touches d’un champ de texte, d’une zone de saisie ou d’un contenu éditable.

## Protocole

Deux événements, dans les deux sens. Le script `page-bridge.js` (monde MAIN) expose aussi `window.BrailleDisplay`.

### La page envoie les cellules

```js
window.BrailleDisplay.update({
  cells: [{ dots: [1, 2], textIndex: 0 }],
  cursor: 1,
  cursorKind: "cell",
  source: "vis-a-vis",
});
```

Équivalents :

```js
window.dispatchEvent(new CustomEvent("braille-display-update", {
  detail: { cells: [{ dots: [1, 2] }], cursor: 1, cursorKind: "cell", source: "vis-a-vis" },
}));

window.postMessage({
  type: "braille-display-update",
  detail: { cells: [{ dots: [1, 2] }], cursor: 1, cursorKind: "cell" },
}, "*");
```

Champs utiles de `detail` :

| Champ | Rôle |
| --- | --- |
| `cells` | Cellules brutes. Prioritaire. Un tableau vide efface la ligne. |
| `braille` | Chaîne Unicode U+2800–U+28FF. Chaque caractère est déjà un masque de points. Utilisé seulement si `cells` est absent. |
| `text` | Texte imprimé, affiché sous la ligne. Il ne devient jamais des cellules. |
| `cursor` | Index du curseur. |
| `cursorKind` | `"text"` (défaut) ou `"cell"` (index absolu dans `cells`). |
| `source` | Nom affiché, par ex. `"vis-a-vis"`. |
| `authoritative` | `true` par défaut. Suspend le suivi du focus. Mettre `false` pour laisser le focus continuer à signaler son texte. |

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
| `absoluteCell` | Index dans toute la ligne |
| `textIndex` | Index UTF-16 dans `text`, ou `null` (cellule vide en fin de ligne) |
| `key` | `"a"` … `";"` pour un point, `"F1"` … `"F4"` pour une fonction, sinon `null` |
| `dot` | Point 1–8 pour l’action `dot`, sinon `null` |
| `text` | Toujours `null`. Plage n’envoie pas de caractère. |
| `offset`, `cellCount` | Fenêtre après l’action |
| `source` | `"button"`, `"keyboard"` ou `"chord"` |
| `dots` | Points 1–8 de l’accord pour `insert` (`[1, 2]`), ou de la cellule routée |
| `edge` | `true` si le panoramique n’a pas pu avancer |

Le panoramique est appliqué par la plage (elle découpe la ligne). L’événement est quand même émis, pour qu’une application qui gère elle-même sa fenêtre puisse réagir. Un `braille-display-update` suivant remplace le tampon.

`braille-display-action` est annulable. `preventDefault()` empêche l’écriture dans le focus : la page applique alors l’action elle-même.

### Périphérique WebHID simulé

Chrome n’ajoute pas un appareil fictif au sélecteur USB. Le script `hid-device.js` (monde de la page, avant les scripts du site) remplace `navigator.hid`. `getDevices()` et `requestDevice()` renvoient la plage quand le filtre correspond, ou quand aucun filtre n’est donné. Un filtre qui vise un autre vendeur laisse passer le WebHID réel.

| Champ | Valeur |
| --- | --- |
| Nom | Plage braille |
| `vendorId` | `0x1209` |
| `productId` | `0x0001` |
| Usage page | `0x41` (braille), usage `0x01` |
| Rapport | entrée, id `1` |

```js
const devices = await navigator.hid.getDevices();
const plage = devices.find((device) => device.productName === "Plage braille");
plage.addEventListener("inputreport", (event) => {
  const action = event.data.getUint8(0);
  const text = new TextDecoder().decode(
    new Uint8Array(event.data.buffer, event.data.byteOffset + 4, event.data.byteLength - 4),
  );
  event.preventDefault(); // la page agit elle-même ; sinon espace et effacement touchent le focus
});
```

Octets du rapport : `0` action (`1` insert, `2` space, `3` backspace, `4` routing, `5` pan-left, `6` pan-right, `7` home, `8` end, `9` function, `10` dot), `1` masque des points pour `insert` (bit 0 = point 1), ou point, numéro de fonction ou cellule, `2-3` `textIndex` UTF-16 (poids faible d’abord, `0xFFFF` si absent), puis un espace UTF-8 pour `space` seulement.

Sans `preventDefault`, espace, effacement, routage, Début et Fin touchent le focus : champ `text`, `textarea`, ou `contenteditable`. Un insert ne écrit pas de caractère. Un mot de passe n’est jamais modifié. Si le clic sur le panneau a quitté la page, le dernier champ éditable est repris. Les points, le panoramique et F1–F4 restent des rapports, sans changer le texte.

Dans vis-à-vis, la plage affiche les points du champ **braille**. Elle ne transcrit pas le champ clavier. Les accords et les autres actions de la plage ne partent que vers un onglet vis-à-vis, jamais vers une autre page. En mode **Simulateur** seulement, un accord entre dans le champ braille comme liste de points (`1-2-4`), sans passer par une table. `insert`, `space`, `backspace`, le routage, Début et Fin appellent `preventDefault`, donc ils ne s’écrivent pas dans le champ clavier. Les quatre autres modes gardent la saisie braille au clavier de l’ordinateur et ignorent la plage.

### Cellule (`cells[]`)

```js
{
  dots: [1, 2, 5],     // ou mask: 0x13, bit 0 = point 1 … bit 7 = point 8
  textIndex: 0,
  kind: "raw"          // char | cap | num | space | break | raw | unknown
}
```

Un libellé de caractère, s’il est envoyé, est ignoré. Le mode Unicode affiche U+2800 plus le masque : c’est le même code, pas une traduction.

## Adapter le rendu à vis-à-vis

Le mode **Vis-à-vis** est le défaut : matrice 2×4 (points 1–8, 7 et 8 réservés au curseur).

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
| `braille-core.js` | Cellules brutes, raccourcis, normalisation du protocole |
| `chord-input.js` | Quatre modes d’écriture |
| `hid-device.js` | Périphérique WebHID simulé, écriture dans le focus |
| `page-bridge.js` | Monde de la page : `BrailleDisplay` et les événements |
| `content.js` | Focus, mapping clavier, accords, passage des messages |
| `icons/` | Icône de la barre d’outils |

## Permissions

- `sidePanel` — afficher le panneau.
- `storage` — mémoriser cellules, mode d’écriture, rendu, mapping, suivi du focus.
- hôte `<all_urls>` — lire le champ focalisé et renvoyer les actions à la page.

Aucun télémétrie, aucun réseau.
