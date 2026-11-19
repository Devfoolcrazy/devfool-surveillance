# devfool-surveillance

Vérifie toutes les 15 minutes que les sites listés dans `sites.txt` répondent et que leur
certificat HTTPS est valable encore 14 jours au moins. Une alerte part sur le téléphone
(ntfy) quand un site tombe ou revient, et un bilan chaque lundi matin.

- Ajouter ou retirer un site : modifier `sites.txt`, puis `git commit` et `git push`.
- Lancer une vérification tout de suite : `gh workflow run Surveillance`.
- Essai sur le Mac, sans alerte : `node surveiller.mjs`.
- Le sujet ntfy est un secret du dépôt (`NTFY_SUJET`), jamais écrit ici :
  `gh secret set NTFY_SUJET`.
