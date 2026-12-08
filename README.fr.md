# ApplyDesk

*[English version](README.md)*

Application macOS (Electron) qui évalue une offre d'emploi par rapport à la fiche profil Obsidian du candidat, puis génère un CV et une lettre de motivation optimisés ATS avec le skill Claude Code `candidature-ats`.

## Ce qu'elle fait

1. **Annonce** : coller le texte d'une offre (⌘N crée une annonce, et pré-remplit depuis le presse-papiers si celui-ci contient un texte long).
2. **Évaluation** (bouton « Évaluer le poste », 1 à 3 min) : Claude relit la fiche profil *du moment* (`Profil.md`), la note de stratégie et l'annonce, puis renvoie un objet structuré :
   - score de compatibilité (moyenne pondérée de 7 dimensions, calculée par l'app) et chance d'entretien estimée ;
   - exigences de l'annonce couvertes / partielles / manquantes, avec la preuve tirée de la fiche ;
   - mots-clés ATS (vrais pour le profil ou à ne pas revendiquer) ;
   - packages probables par paliers (entrée, +2, +4, +6 ans) avec fiabilité de chaque chiffre ;
   - comparaison avec le poste actuel (critères, trajectoire 2 ans, portes de sortie, avantages, inconvénients, prestige, exposition à l'IA, avis) ;
   - angle de candidature : différenciateurs vrais, manques à assumer, niveau visé, questions à confirmer, recommandation.
   L'évaluation est aussi écrite dans le coffre : `Candidatures/<YYYY-MM Entreprise — Poste>/Évaluation du poste.md`, et la note `🎯 Suivi des Candidatures.md` est régénérée.
3. **Candidature** (bouton « Générer CV + lettre », 3 à 8 min) : Claude Code tourne en mode non interactif avec le skill `candidature-ats` (section « Mode piloté »), écrit la spec, construit les `.docx` et `.pdf`, vérifie les pages et la couverture des mots-clés, et dépose les fichiers dans le coffre **et** dans `Candidatures/`. L'app liste les fichiers (Ouvrir / Finder), les points à vérifier avant envoi et les manques assumés dans la lettre.

4. **Entretien** : « Préparer la trame » (langue FR/EN, ce que tu sais de l'entretien) produit le format probable, une présentation en 30 s et en 2 min, les messages clés, 15 à 25 questions probables avec réponse suggérée à la première personne (preuves, pièges, difficulté), les écarts à assumer, les questions à poser, le cas pratique probable, les positions salaire/logistique, la conclusion et une checklist. Écrit aussi `Préparation entretien.md` dans le dossier du coffre.
5. **Précisions** : les points soulevés (questions de l'évaluation, « à vérifier » du dossier, projets à confirmer) y attendent ta réponse ; tu peux ajouter des précisions libres. Les réponses sont transmises à toute évaluation, génération ou préparation suivante, et les réponses marquées « Dans la fiche » sont écrites, datées, dans la fiche profil Obsidian à chaque enregistrement (section « Précisions apportées via ApplyDesk », une ligne par réponse : réécrite si la réponse change, retirée si elle est décochée ou supprimée). Les annonces suivantes les reçoivent sans que tu les retapes ; une réponse décochée ne vaut que pour son annonce. Boutons « Ré-évaluer avec ces précisions » et « Corriger le dossier ».

Autres options : lectures de la bibliothèque Obsidian (`Bibliothèque/Fiches de lecture`) et projets du coffre (dossiers configurables) proposés à l'évaluation et cochés pour le dossier ; thème aux couleurs de l'entreprise ; mail d'accompagnement FR/EN ; signature manuscrite sous le nom de la lettre (`~/.claude/skills/candidature-ats/assets/signature.png`).

Les statuts (À évaluer, Évalué, Dossier prêt, Envoyée, Entretien, Refus, Abandonné) se changent dans le menu en haut à droite.

## Veille des offres

La vue « Veille » (icône radar dans la barre latérale) surveille des listes d'offres. L'évaluation et la génération automatiques sont activées par défaut, mais encadrées par des garde-fous qui empêchent toute dépense avant une action de ta part :

- **Sites** : flux RSS (sites publics…), sites Workday (API JSON publique, `https://<tenant>.wd<N>.myworkdayjobs.com/<site>?q=…`), ou n'importe quelle page de résultats rendue dans une fenêtre cachée (SuccessFactors, etc.). Chaque site a des notes transmises au tri (statut, conditions).
- **Rythme** : « Vérifier maintenant » (tous les sites) ou « Vérifier » (un site) lance une passe à la main. Les vérifications automatiques (toutes les N heures, 1 à 24, réglable, tant que l'app est ouverte, au plus tôt 3 min après le lancement) **ne démarrent qu'après une première vérification complète lancée à la main** : une app fraîchement installée n'appelle jamais Claude toute seule.
- **Première indexation** : au premier passage sur un site, les offres déjà en ligne sont enregistrées sans tri ni appel à Claude (elles apparaissent dans « Ignorées ») ; seules celles qui apparaissent ensuite comptent comme nouvelles.
- **Tri** : les titres contenant un mot-clé exclu sont écartés sans appel ; le reste est trié par **un appel Sonnet sans outil par lot de 60 nouvelles offres** (quelques centimes). Si Claude est indisponible (crédit, session), une règle de secours par mots-clés classe les offres, mais aucune évaluation n'est lancée tant que le CLI ne répond pas.
- **Évaluation et dossier automatiques** : activés par défaut (cases « Ce que je recherche »). L'app évalue seule les correspondances (≈ 1–2 $ chacune avec la clé API, ou quota de l'abonnement) puis génère le dossier quand le score atteint le seuil (≈ 2–4 $), dans la limite de **N évaluations par jour** (plafond réglable, réinitialisé à minuit heure locale ; un échec ne consomme pas de part). Seules les offres publiées depuis **moins de 30 jours** (ou sans date) sont évaluées automatiquement ; les plus anciennes restent marquées « Correspond » avec la mention « ancienne offre : évaluer à la main ». Décocher la case libère aussi ce qui était déjà en file, et le bouton « Créer l'annonce » d'une offre crée l'annonce sans l'évaluer.
- **Vérification anti-robot** : l'app n'essaie jamais de la contourner. Quand un site ou une page d'offre la demande, le bouton « Ouvrir dans l'app » ouvre le site dans une fenêtre partageant la session de la veille : passe la vérification à la main, puis relance.
- Les offres trouvées, le journal et l'état de la veille sont dans `store.json` ; chaque passe écrit ses prompts de tri dans `runs/watch-<horodatage>/`.

## Courrier des recruteurs (Outlook)

L'onglet « Courrier des recruteurs » lit les boîtes mail surveillées (app Mail du Mac ou Microsoft Graph, **lecture seule** : rien n'est envoyé, déplacé ni supprimé), dans la boîte de réception **et le courrier indésirable**, et met à jour le statut des candidatures quand un recruteur répond.

- **Source « app Mail du Mac » (par défaut)** : les comptes configurés dans Mail (Outlook.com / live / hotmail via « Microsoft Exchange », IMAP, iCloud…) sont lus par Apple Events, sans inscription Microsoft. Dossiers lus : boîte de réception, archive, courrier indésirable. Les PDF sont décodés depuis la source du message (Mail ne télécharge pas les pièces jointes Exchange tant qu'on ne les ouvre pas). macOS demande une fois l'autorisation de contrôler Mail.
- **Connexion directe Microsoft (avancé)** : chaque utilisateur inscrit sa propre application dans Microsoft Entra (une fois) : types de comptes « annuaire organisationnel et comptes Microsoft personnels », plateforme « Client public/natif (mobile et bureau) », URI de redirection `http://localhost`. L'ID d'application (client) se colle dans l'onglet, puis « Connecter un compte » ouvre la page Microsoft dans le navigateur (OAuth 2.0 + PKCE, sans secret). Plusieurs boîtes possibles. Les jetons de rafraîchissement sont chiffrés par le trousseau macOS (`mail-tokens.json` dans les données de l'app).
- **Filtre local** : seuls les messages qui nomment l'entreprise d'une candidature ouverte, emploient une formule de réponse (« votre candidature », « your application », « invitation à un entretien »…) ou viennent d'une plateforme de recrutement (Workday, SuccessFactors, Taleo, Greenhouse…) sont envoyés à Claude. Le reste de la boîte ne quitte pas la machine.
- **Classement** : un appel Sonnet par lot de 12 messages (corps du message et texte des **PDF joints**, fréquents dans les réponses des administrations) renvoie le type de réponse (accusé de réception, refus, entretien, demande d'information, offre), la candidature concernée, une confiance, la date d'entretien proposée et ce qu'il y a à faire.
- **Statuts** : quand la réponse est claire (confiance au-dessus du seuil, 80 % par défaut), le statut avance tout seul (accusé → Envoyée, invitation → Entretien, offre → Offre reçue, refus → Refus), avec une notification macOS et une entrée d'historique marquée « mail ». Un statut ne recule jamais tout seul ; une candidature close ou non identifiée passe par « À confirmer ». Chaque mise à jour automatique peut être annulée.
- **Rythme** : première vérification à la main (elle lit les 60 derniers jours par défaut), puis toutes les 30 minutes tant que l'app est ouverte.

## CV express (événements de recrutement)

Pendant un salon ou une journée de recrutement, le candidat s'envoie un mail-mémo (objet « CV », ou une ligne « Type de poste : ») :

```
Mail du recruteur : prenom.nom@entreprise.com
Type de poste : Consultant
Langue : FR        (facultatif ; langue par défaut réglable, anglais d'origine)
```

Tant que le Mac est éveillé et l'app ouverte, ApplyDesk repère le mémo dans les boîtes de l'app Mail (seulement s'il vient d'une adresse du candidat, et reçu après l'activation), Claude le lit en entier, déduit l'entreprise du domaine de l'adresse si elle n'est pas donnée (recherche web, jamais pour un domaine de messagerie grand public), reconstitue une fiche de poste, puis le skill génère le CV. Le CV part au recruteur par l'app Mail depuis l'adresse choisie, une copie va dans iCloud Drive (`ApplyDesk/CV express`) et le candidat reçoit une confirmation (objet `[ApplyDesk]`) avec le CV. Sans adresse de recruteur, le CV va seulement dans iCloud Drive et dans la confirmation. Un mail d'accompagnement vide ou contenant des passages à compléter n'est jamais envoyé : la demande passe « À vérifier ». Réglages dans la carte « CV express » de l'onglet Courrier des recruteurs (envoi sans relecture, lettre jointe, adresse d'envoi, langue, modèle, plafond par jour).

## Postuler avec Claude

Quand le dossier est prêt, la carte « Postuler avec Claude » de l'onglet Candidature ouvre l'offre (lien de l'onglet Annonce) dans une **fenêtre de navigateur d'ApplyDesk**, et Claude remplit le formulaire du site.

- **Connexion par le candidat** : si le site demande un compte, Claude s'arrête. Tu te connectes (ou crées ton compte) dans la fenêtre, puis tu cliques sur « Je suis connecté, continuer ». La fenêtre a sa propre session persistante, donc les connexions restent d'une candidature à l'autre. L'outil de saisie refuse les champs mot de passe.
- **Remplissage** : identité, parcours, champs libres (tirés de la lettre et du mail d'accompagnement) et dépôt du CV et de la lettre en PDF, même dans un champ fichier caché. Claude n'utilise que les faits du profil, des précisions et du dossier.
- **Questions sans réponse** (prétentions, disponibilité, préavis…) : Claude laisse le champ vide et les liste dans la carte. Tu réponds dans la zone de texte et il reprend.
- **Ce qui reste au candidat** : les cases de consentement (confidentialité, conditions, déclarations) et le bouton d'envoi final. L'outil `click` refuse les boutons du type « Envoyer ma candidature » ou « Submit application ». Ensuite, « J'ai envoyé la candidature » passe le statut à Envoyée.
- **Technique** : `claude -p` en session multi-tours (`--input-format stream-json`). Tous les outils intégrés sont coupés (`--tools ''`). Les seuls outils sont ceux de la fenêtre (`page_snapshot`, `fill`, `type_text`, `select_option`, `set_checked`, `click`, `press_key`, `upload_file`, `navigate`, `wait`, `screenshot`, `page_text`), servis par `resources/scripts/apply-browser-mcp.mjs`. Ce serveur MCP stdio est lancé avec le Node d'Electron et relaie chaque appel à l'app sur la boucle locale, avec un jeton propre à chaque session. Les fichiers sont désignés par une clé (`cv_pdf`, `letter_pdf`…), jamais par un chemin. Le modèle se choisit dans les réglages (Sonnet par défaut). Le prompt et le journal de chaque session sont dans `runs/apply-*`.

## Sources du profil

ApplyDesk a besoin de faits vrais sur toi ; trois sources cumulables, relues à chaque évaluation (menu « Profil ») :

- **Fiche Obsidian** (facultative) : `Profil.md` dans le coffre, chemin réglable.
- **Documents importés** (.docx, .pdf, .txt, .md, .rtf) : convertis **localement** (python-docx, pymupdf ou `textutil`), rien n'est envoyé à la conversion.
- **Questionnaire** : un appel Claude sans outil (Sonnet) pose 8 à 15 questions sur ce qui manque ; les réponses datées deviennent une source (la plus récente prime).

Le composite assemblé à partir de ces sources est écrit dans `~/Library/Application Support/ApplyDesk/profile/` et sert tel quel aux prompts d'évaluation, de génération et d'entretien.

## Prérequis

- Claude Code installé et connecté (`claude` dans le PATH, ou chemin indiqué dans les réglages). L'app lit le PATH et `ANTHROPIC_API_KEY` depuis le shell de connexion (`~/.zprofile`, `~/.zshrc`).
- Python 3 avec `python-docx`, LibreOffice (`soffice`) pour les PDF.
- Le skill `~/.claude/skills/candidature-ats/`.
- Au moins une source de profil (voir ci-dessus) ; la fiche Obsidian n'est plus obligatoire.

Les réglages (⌘,) vérifient chaque prérequis et permettent de changer les chemins, les modèles (Opus par défaut), la recherche web pour les salaires, et les données du poste actuel utilisées pour la comparaison.

## Lancer

Application empaquetée : `release/mac-arm64/ApplyDesk.app` (glisser dans `/Applications` si souhaité). Elle n'est pas signée : au premier lancement, clic droit → Ouvrir si macOS la bloque.

Depuis les sources :

```bash
npm install
npm start
```

Reconstruire l'application empaquetée après une modification :

```bash
npm run dist
```

## Développement

- `npm run dev:renderer` sert l'interface dans un navigateur sur http://localhost:5174 avec une API simulée (données d'exemple) pour travailler le design.
- `APPLYDESK_DEV_URL=http://localhost:5174 npx electron .` charge cette interface dans Electron.
- `node scripts/eval-cli.mjs annonce.txt --model opus --out resultat.json` lance une évaluation hors Electron, avec exactement le prompt de l'app ; `scripts/gen-cli.mjs` fait de même pour la génération.
- `node scripts/offline-eval.mjs evaluation.json annonce.txt --out DIR` valide une évaluation écrite à la main contre le schéma, calcule les scores et écrit la note Obsidian (utile quand aucun accès Claude n'est disponible).
- Les prompts sont dans `src/main/prompts/` (`evaluate.md`, `generate.md`), le schéma de sortie dans `src/shared/schema.ts`.
- Données locales : `~/Library/Application Support/ApplyDesk/store.json` (annonces, évaluations, réglages) et `runs/` (prompt et résultat de chaque exécution).

## Architecture

- `src/main/` : processus principal Electron. `claude.ts` lance `claude -p` en flux JSON avec schéma de sortie ; `pipelines.ts` assemble les prompts et enregistre les résultats ; `vault.ts` écrit les notes Obsidian ; `env.ts` retrouve les binaires via le shell de connexion.
- `src/renderer/` : interface React (sans framework CSS, variables dans `styles/global.css`, thème clair/sombre suivant macOS).
- `src/shared/` : types et schémas JSON partagés.
