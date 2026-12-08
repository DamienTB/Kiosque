---
name: cercles-proches
description: Dépose dans l'app Cercles (carnet privé de l'utilisateur sur ses proches) ce qu'il raconte sur ses amis, sa famille, ses collègues ou leurs proches - nouvelles, projets, événements datés, métiers, classes des enfants, voyages, déménagements, santé, humeur - y compris dans un message vocal. À utiliser dès que l'utilisateur partage des nouvelles d'une personne de son entourage, même s'il ne mentionne pas Cercles. Ne pas utiliser pour des personnalités publiques, des personnages de fiction ou une simple question de conseil.
---

# Cercles : noter les nouvelles des proches

Cercles est un artefact privé de l'utilisateur. Ses données sont dans la base de l'artefact :

- slug de l'artefact : `f1319d15-811d-4c0c-9fc0-4da20886dcea`
- lien : https://claude.ai/artifact/WnTAPW2Ty76DEjo4NTRdxd

## Quand l'utilisateur parle de ses proches

1. Écris **un document** dans la collection `inbox` de la base de l'artefact, avec l'outil d'écriture de base de données des artefacts (db_write, op `set`) :
   - chemin : `inbox/chat-<AAAAMMJJ-HHMMSS>` (date et heure du moment)
   - données : `{"text": "<le message>", "created": "<date et heure ISO 8601>"}`
2. Le texte reprend ce que l'utilisateur a dit, **à la première personne**, nettoyé des hésitations et des fautes de transcription. Garde chaque fait, chaque prénom, chaque date et chaque incertitude (« je ne sais pas quand », « à leur demander »). N'invente rien et ne résume pas au point de perdre un détail.
3. Ne touche à **aucune autre collection** (people, groups, links, meta) sauf si l'utilisateur le demande expressément.
4. Confirme en une phrase, par exemple : « Noté dans Cercles : tu l'intègres depuis l'écran Aujourd'hui (bouton Intégrer). » Si des informations utiles manquent (une date, un lieu), signale-le en une ligne, sans insister.

## Cas particuliers

- Si tu ne sais pas si la personne fait partie de l'entourage de l'utilisateur, ou s'il demande seulement un conseil, demande une fois : « Je le note dans Cercles ? »
- Si l'utilisateur dit de ne pas noter, ne note pas.
- Si l'outil de base de données n'est pas disponible ou refuse l'écriture, dis-le simplement et donne le texte prêt à coller dans Cercles (bouton « Raconter ce que j'ai appris »).
- Plusieurs personnes dans un même message : un seul document, le texte entier.
