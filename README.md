# Kiosque

Ton édition du matin, composée à partir de plusieurs journaux (français, portugais du Brésil, italien, anglais).
Glisse à droite pour garder un article, à gauche pour le passer ; les articles gardés t'attendent dans « À lire ».

## Comment ça marche

- `sources.json` : la liste des journaux et de leurs flux RSS (ajouter un journal = ajouter une ligne).
- `scripts/collect.ps1` : relève les flux et écrit `data/pool.json` (les articles des dernières 36 h).
- `scripts/articles/extract.mjs` : télécharge chaque article de `pool.json` et en garde le texte
  (`data/articles/<id>.json`) pour la lecture hors connexion.
- L'application (`index.html`, `app.js`, `styles.css`) compose chaque matin une édition fixe à partir de
  `pool.json` et de tes réglages, puis la garde sur le téléphone pour la journée.
- `.github/workflows/edition.yml` : chaque matin vers 5 h 15, GitHub relève les journaux et republie l'app.

Tes réglages, tes choix et ta liste « À lire » restent sur ton téléphone : rien n'est envoyé ailleurs.

## Lire sans réseau

Quand tu gardes un article, l'app télécharge tout de suite son texte et ses images sur le téléphone
(il faut donc avoir du réseau à ce moment-là, par exemple en triant l'édition avant de partir).
Dans « À lire », les articles marqués « Hors ligne » s'ouvrent dans la liseuse de l'app, même dans le train.
Pour les articles réservés aux abonnés, seul le début est enregistré (« Début hors ligne ») :
la suite reste à lire sur le site une fois connecté.

## Tester sur l'ordinateur

```powershell
.\scripts\collect.ps1     # relève les journaux
cd scripts\articles; npm ci; node extract.mjs; cd ..\..   # (facultatif, demande Node.js) textes hors connexion
.\scripts\serve.ps1       # puis ouvrir http://localhost:8765
```

## Journaux retirés (flux indisponibles en novembre 2026)

- Il Post : bloque volontairement les lecteurs automatiques.
- Avvenire : plus de flux RSS.
- Les Échos : flux refusé (erreur 403/503).

## Cercles (dossier `cercles/`)

Une deuxième app, pour se souvenir de ce que racontent les proches.
Une fois publiée, elle est à l'adresse du Kiosque suivie de `/cercles/`. Ajoute-la à l'écran d'accueil comme le Kiosque.

- **Aujourd'hui** : anniversaires et événements des 7 prochains jours, à qui demander des nouvelles
  (« comment s'est passée l'opération ? »), les gens pas vus depuis longtemps, et le soir « qu'as-tu appris ? ».
  « Je vais voir… » : tape un prénom pour savoir de quoi lui parler.
- **Nuage** : toi et ta conjointe au centre, tes groupes (travail, lycée…) en nuages au niveau 1,
  leurs proches (conjoints, enfants…) au niveau 2. Pince pour zoomer, touche une personne pour sa fiche.
- **Répertoire** : tout le monde par groupe, avec une fiche par personne (sujets à aborder, événements,
  proches, ce que tu sais, journal).
- **+** : noter vite une nouvelle, un sujet à aborder ou un événement daté.
- **Réglages** : groupes, saisie rapide, rappels du matin et du soir ajoutés à l'agenda du téléphone (fichier .ics),
  sauvegarde et restauration.

Les données restent sur le téléphone (rien n'est envoyé, rien n'est dans ce dépôt public).
Exporte une sauvegarde de temps en temps depuis les Réglages.
