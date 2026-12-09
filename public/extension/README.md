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

- **Préc. / Suiv.** envoient panoramique gauche / droite. Sur une ligne HID, la page redécoupe la fenêtre et renvoie les cellules. Sans HID, le panneau décale lui-même.
- **Début / Fin** envoient l’action correspondante. Sur une ligne HID, la page ramène la fenêtre au début ou à la fin.
- **Mode** : les quatre modes de vis-à-vis. **Tempo d’appui** n’apparaît qu’en « encodage quand on appuie » (immédiat, 1/10 s, 1/2 s, 1 s). Le relâchement groupe les touches écartées de moins de 100 ms, sans réglage.
- Les **huit boutons** composent l’accord selon le mode, au pointeur. En **interrupteurs au bouton**, un appui allume ou éteint le point et **Encoder** envoie le code. Dans les trois autres modes, on maintient les points puis on les relâche. Les lettres `a s d f j k l ;` étiquettent ces boutons. Ce ne sont pas des raccourcis.
- Le **pavé numérique**, quand le mapping est actif, envoie les mêmes rapports HID que ces boutons. 1 à 8 composent l’accord, 0 est l’espace, 9 l’effacement, le point (ou la virgule) F4, Entrée F1, Plus F2, Moins F3, l’étoile le panoramique droit, la barre le panoramique gauche. L’accord part au relâchement. **Échap** coupe le mapping. Les autres touches restent à la page. Le pavé est pris même dans un champ de texte.
- La rangée de **boutons de routage** (un sous chaque cellule, ici au-dessus des points) place le curseur. Ce n’est pas le texte reçu.
- **Codes**, sous la ligne, résume les points reçus. **Messages** liste qui envoie quoi : `←` entre dans la plage (`hid` vient d’un `sendReport`, `suivi` du focus), `→` part vers la page. Dans la console de la page, filtre `plage`.
- **F1–F4**, **Espace** et **Effacer** envoient une action, sans effet local autre que le retour visuel.
- **Cellules** : 8 à 80, raccourcis 20 et 40. Défaut : 20.
- **Rendu** : Vis-à-vis (points), Unicode (U+2800–U+28FF, le même masque), ou Points seuls.
- **Suivre le focus** : si la page n’envoie pas de mise à jour, la plage retient le texte du champ focalisé. Ce texte ne devient pas des cellules.
- **WebHID** : la page voit un périphérique « Plage braille » déjà autorisé, au format braille HID (page `0x41`). Elle envoie les cellules avec `sendReport`. Les touches reviennent en `inputreport`. Un `preventDefault` sur `inputreport` laisse la page s’en charger. Sinon, espace, effacement, routage, Début et Fin écrivent dans le focus. Un accord de points n’écrit pas de caractère. Un clic sur « Plage connectée » ou « Plage absente », dans vis-à-vis, peut autoriser un vrai afficheur : le sélecteur Chrome passe avant le simulateur.
- **Mapping clavier** : quand il est actif, une pastille ambre « Clavier actif » s’allume et le pourtour du panneau passe à l’ambre. Il capture le pavé numérique dans la page et dans le panneau. **Échap** coupe le mapping. Les raccourcis du navigateur (Ctrl/Alt/Cmd) ne sont pas interceptés.

### Pavé numérique

Le mapping ne réserve que le pavé. Chaque touche devient le rapport d’entrée HID décrit plus bas, le même qu’un appui sur le bouton correspondant. Les lettres, les flèches et le reste du clavier restent à la page.

| Touche du pavé | Geste                | Usage HID        |
| -------------- | -------------------- | ---------------- |
| 1 à 8          | Points de l’accord   | `0x201`–`0x208`  |
| 0              | Espace               | `0x209`          |
| 9              | Effacement           | clavier `0x2A`   |
| `.` ou `,`     | F4                   | clavier `0x3D`   |
| Entrée         | F1                   | clavier `0x3A`   |
| `+`            | F2                   | clavier `0x3B`   |
| `−`            | F3                   | clavier `0x3C`   |
| `*`            | Panoramique droit    | `0x21B`          |
| `/`            | Panoramique gauche   | `0x21A`          |

Le moment de l’envoi suit le mode d’écriture. Le rapport porte alors tous les points de l’accord, puis un second rapport où tout est relâché. Une commande (espace, effacement, F1–F4, panoramique) part dès l’appui, pas dans l’accord.

## Protocole

La page et la plage ne parlent que WebHID, page d’usage braille `0x41`. Changer le simulateur pour un vrai afficheur ne demande pas d’autre code : `getDevices`, `sendReport`, `inputreport`.

La page envoie la fenêtre visible, pas le document. Elle garde le défilement, le curseur et, dans vis-à-vis, la traduction par table. L’afficheur montre le dernier rapport de sortie.

### La page envoie les cellules

```js
const devices = await navigator.hid.getDevices();
const plage = devices.find((device) =>
  device.collections.some((collection) => collection.usagePage === 0x41),
);
await plage.open();
// bit 0 = point 1 … bit 7 = point 8. Une cellule vide vaut 0.
await plage.sendReport(1, new Uint8Array([0x01, 0x00, 0x03]));
```

Le nombre d’octets est le nombre de cellules du rapport de sortie (usage `0x03`, 8 points, ou `0x04`, 6 points). Pour le simulateur, ce nombre est le réglage **Cellules** du panneau (8 à 80, défaut 20).

### La plage envoie les touches

```js
plage.addEventListener("inputreport", (event) => {
  event.preventDefault();
});
```

Rapport d’entrée, id `1`, bits de poids faible d’abord :

| Bits  | Usage                                                                                  |
| ----- | -------------------------------------------------------------------------------------- |
| 0–7   | Points 1–8, usages `0x201`–`0x208`                                                     |
| 8     | Espace `0x209` (espace gauche `0x20A` et droit `0x20B` aussi)                          |
| 9     | Panoramique gauche `0x21A`                                                             |
| 10    | Panoramique droite `0x21B`                                                             |
| 11–17 | Page clavier `0x07` : effacement `0x2A`, début `0x4A`, fin `0x4D`, F1–F4 `0x3A`–`0x3D` |
| 18…   | Routage `0x100`, un bit par cellule, 0 = cellule de gauche                             |

Un geste fini envoie cet état, puis un rapport où tout est relâché. Les points s’accumulent tant que l’ensemble grandit. L’accord part au relâchement, ou au premier point retiré. Les commandes partent sur le front montant, pas dans l’accord. L’espace n’est pas mêlé aux points.

Le pavé numérique, mapping actif, écrit ces mêmes bits. 1 à 8 sont les points, 0 l’espace, 9 l’effacement `0x2A`, le point ou la virgule F4, Entrée F1, Plus F2, Moins F3, l’étoile le panoramique droit, la barre le panoramique gauche.

`preventDefault` sur `inputreport` empêche l’écriture dans le focus. Sans lui, espace, effacement, routage, Début et Fin touchent le champ `text`, le `textarea` ou le `contenteditable`. Un accord n’écrit pas de caractère. Un mot de passe n’est jamais modifié. Si le clic sur le panneau a quitté la page, le dernier champ éditable est repris.

Le routage porte l’index dans la fenêtre, pas dans le document. Début, fin et panoramique demandent à la page de renvoyer une nouvelle fenêtre.

### Périphérique simulé

Chrome n’ajoute pas un appareil fictif au sélecteur USB. `hid-device.js` (monde de la page) remplace `navigator.hid`. `getDevices()` ajoute la plage aux appareils déjà autorisés. `requestDevice({ filters: [{ usagePage: 0x41 }] })` ouvre d’abord le sélecteur réel. S’il est annulé, la promesse rend quand même le simulateur. Un filtre qui vise un autre vendeur laisse passer le WebHID réel.

Si un vrai afficheur et le simulateur sont tous les deux présents, vis-à-vis prend le vrai.

| Champ       | Valeur                         |
| ----------- | ------------------------------ |
| Nom         | Plage braille                  |
| `vendorId`  | `0x1209`                       |
| `productId` | `0x0001`                       |
| Usage page  | `0x41` (braille), usage `0x01` |
| Rapports    | entrée et sortie, id `1`       |

Les bits sont lus en profondeur d’abord : les items du parent, puis ceux des enfants, pour le même `reportId`. Le simulateur est plat. Un descripteur qui place d’autres items sur le parent après une collection enfant se décale.

Dans vis-à-vis, la plage affiche la fenêtre du champ braille. L’envoi du clavier verrouille cette fenêtre sur le message traduit : les éditions suivantes du champ braille ne la remplacent pas, jusqu’au prochain envoi du clavier. Ce verrou est dans la page. Les accords ne partent que vers un onglet vis-à-vis. En mode **Simulateur** seulement, un accord est traduit avec la table choisie. Un accord inconnu est refusé. Les écritures de la plage ne sont pas renvoyées, donc la ligne affichée ne change pas. Les quatre autres modes gardent la saisie au clavier de l’ordinateur. F1 envoie le champ braille, dans tous les modes.

### Cellule

```js
{
  dots: [1, 2, 5],     // ou mask: 0x13, bit 0 = point 1 … bit 7 = point 8
  kind: "raw"          // char | cap | num | space | break | raw | unknown
}
```

Sur le fil HID, seule la valeur du masque compte. Les points 7 et 8 sont des données : le simulateur n’y grave pas un curseur. Le suivi du focus, pour une page qui n’envoie rien, peut encore montrer un texte sans cellules. Ce texte ne devient pas une ligne braille.

## Adapter le rendu à vis-à-vis

Le mode **Vis-à-vis** est le défaut : matrice 2×4, points 1 à 8.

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

Hors d’une ligne HID, le curseur peut allumer les points 7 et 8 (style NVDA) en plus d’un fond. `showCursorPins` dans les réglages stockés (`chrome.storage.local`, clé `settings`) permet de les couper. Une ligne reçue en HID affiche les octets tels quels : ces points y sont des données.

## Fichiers

| Fichier                           | Rôle                                                            |
| --------------------------------- | --------------------------------------------------------------- |
| `manifest.json`                   | Manifest V3, side panel, scripts de contenu                     |
| `background.js`                   | Service worker, relais, mémoire de la dernière ligne par onglet |
| `sidepanel.html` / `.css` / `.js` | La plage                                                        |
| `braille-core.js`                 | Cellules brutes, raccourcis, normalisation du protocole         |
| `chord-input.js`                  | Quatre modes d’écriture                                         |
| `hid-device.js`                   | Périphérique WebHID braille simulé, écriture dans le focus      |
| `content.js`                      | Focus, mapping clavier, rapports HID, passage des messages      |
| `icons/`                          | Icône de la barre d’outils                                      |

## Permissions

- `sidePanel` — afficher le panneau.
- `storage` — mémoriser cellules, mode d’écriture, rendu, mapping, suivi du focus.
- hôte `<all_urls>` — lire le champ focalisé et renvoyer les actions à la page.

Aucun télémétrie, aucun réseau.
