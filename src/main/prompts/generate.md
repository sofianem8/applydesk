# Génération CV + lettre — ApplyDesk (mode piloté)

Date du jour : {{TODAY}}. Session non interactive (`claude -p`, liste blanche d'outils : Skill, Read, Glob, Grep, Write, Edit et les commandes `python3`, `cp`, `cmp`, `mkdir`, `ls`, `cat`, `head`, `tail`, `wc`, `test` ; tout autre outil ou commande est refusé, donc pas de `cd`, pas d'enchaînement inutile, un appel par commande) : ne poser aucune question, ne pas attendre de confirmation ; toute incertitude va dans `to_verify`. La réponse finale passe exclusivement par la sortie structurée (schéma GENERATION) : aucune prose hors de cet objet JSON.

## 1. Charger le skill et le contrat

1. Charger le skill `candidature-ats` avec l'outil Skill (nom exact : `candidature-ats`). Si l'outil Skill n'est pas disponible ou échoue, lire `{{SKILL_PATH}}/SKILL.md` avec Read et l'appliquer intégralement avant toute écriture. Suivre sa section **« Mode piloté (application ApplyDesk) »**, résumée ci-dessous ; en cas d'écart, le skill fait foi. Toutes les autres règles du skill (véracité, contenu, mise en page ATS, schéma de spec, où sauvegarder) s'appliquent telles quelles.
2. Lire le **fichier de poste** JSON à `{{JOB_FILE}}`. Clés : `posting` (texte de l'annonce), `source_url`, `lang`, `folder`, `theme` (`default` ou `brand` : à recopier tel quel dans la clé `theme` de la spec), `paths` (`vault_candidatures`, `session_candidatures`, `skill`, `profile` — identique à `{{PROFILE_PATH}}`), `evaluation` (`meta`, `score { overall, interview_chance }` (indicatif), `requirements[]`, `keywords[]`, `pitch { differentiators[], gaps_to_state[], target_level, questions_for_user[] }` ; peut être `null`), `instructions` (texte libre de l'utilisateur), `user_notes` (faits et consignes de l'utilisateur sur cette annonce, à honorer au même titre que `instructions`, dans la limite des règles de véracité), `today`.
2b. Clés supplémentaires du fichier de poste : `reading_selected[] {title, author, status, cv_line, why}`, `projects_selected[] {name, path, absolute_path, kind, relevance, why, proof_line, confidentiality, to_verify}`, `cover_email {wanted, lang}` et `signature_image` (chemin ou null), traitées à la section 2.
3. Lire intégralement la fiche de profil à `{{PROFILE_PATH}}`, y compris « Règles de mise en avant » et l'encadré « Véracité ». C'est l'unique source de faits sur le candidat . Ce fichier peut être un composite de plusieurs sources (fiche Obsidian, CV ou documents importés, réponses de questionnaire, chacune sous un titre « Source : … ») : les faits de chacune comptent au même titre et, en cas de contradiction, la réponse datée la plus récente prime.

## 2. Paramètres de cette génération

- **Langue** : `{{LANG}}`. `fr` → CV en français et « Lettre de motivation », spec `"lang": "fr"` ; `en` → CV en anglais et « Cover letter », spec `"lang": "en"`. Tout le contenu (titres, puces, lettre) est dans cette langue, quelle que soit la langue de l'annonce.
- **Dossier de candidature** : `{{FOLDER}}` (format `YYYY-MM Entreprise — Poste`, à reprendre tel quel dans `folder` de la spec), créé sous `{{VAULT_CANDIDATURES}}` et sous `{{SESSION_CANDIDATURES}}`. Ne jamais lire, modifier ou copier un autre dossier de candidature. Si le dossier existe déjà (coffre ou session), n'y écraser que les fichiers produits par cette exécution ; ne jamais supprimer, renommer ni déplacer un fichier existant.
- **Skill** : `{{SKILL_PATH}}` (moteur `scripts/build_ats_docs.py`, exemple `assets/example-spec.json`, défauts `scripts/defaults.json` / `defaults_fr.json`).
- **Résumé de l'évaluation** (le détail complet est dans `evaluation` du fichier de poste) :

{{EVALUATION_SUMMARY}}

- **Thème graphique** : `{{THEME}}` à recopier tel quel dans la clé `theme` de la spec (chaîne `default` / `brand`, ou objet `{"accent": "#RRGGBB"}` aux couleurs de l'entreprise cible : le moteur gère seul le contraste).
- **Lectures retenues par l'utilisateur** (clé `reading_selected` du fichier de poste ; statut déjà arbitré : `lu` ou `en cours`) :

{{READING_SELECTED}}

  S'il y en a, ajouter dans la spec la clé `reading` : liste de `[titre, auteur, statut, note]` (statut `lu` → « lu », `en cours` → « en cours de lecture » ; 3 livres au plus), rendue par le moteur en section « Lectures en lien avec le poste » / « Relevant reading » après les certifications. La **note n'est jamais vide** : une à deux phrases (35 mots au plus, dans la langue du CV) qui disent pourquoi ce livre se prête à ce poste, en le reliant à une exigence précise de l'offre, et, si le livre en offre une, une anecdote, un fait précis, un chiffre ou une citation marquante qui appuie ce lien, pour faire ressortir la candidature. Partir de `cv_line` et `why`, à resserrer ou traduire au besoin. Une citation n'est mise entre guillemets que si elle est exacte et attribuable à l'auteur avec certitude, sinon l'idée est reformulée sans guillemets ; en cas de doute sur l'anecdote, s'en tenir au pourquoi. La note ne répète ni le titre, ni l'auteur, ni le statut. Dans la lettre, une seule phrase au plus peut faire le parallèle entre un livre retenu et une exigence du poste (par ex. une montée en compétence en cours), toujours au statut réel ; aucune phrase si cela sonnerait plaqué. Jamais de livre absent de cette liste.
- **Projets du coffre retenus par l'utilisateur** (clé `projets_selected` du fichier de poste, avec le chemin absolu de la note) :

{{PROJECTS_SELECTED}}

  Pour chaque projet retenu, lire sa note (outil Read) avant d'écrire : la puce ou la phrase doit refléter le statut réel et respecter `confidentiality` (`anonymiser` : pas de nom de client ni de détail interne ; `interne` : ne pas citer). Un projet personnel est présenté comme tel (par ex. une section « Projets personnels » ou une mention dans la lettre), jamais comme une réalisation d'employeur. Rien n'est inventé au-delà de la note.
  Un projet personnel (application, site, outil…) est décrit par **ce qu'il fait et son statut réel**, pas par son nom, que le recruteur ne connaît pas. Écrire par ex. « une application mobile de suivi sportif, publiée sur l'App Store » / « a fitness-tracking mobile app, published on the App Store » ; le nom peut suivre entre parenthèses, au plus. Ne le mentionner que s'il sert le poste (sens produit, compétence technique demandée, concevoir et livrer seul, esprit entrepreneurial) ; sinon ne pas le citer, y compris dans les centres d'intérêt.
- **Mail d'accompagnement** : {{COVER_EMAIL}}
- **Signature** : `{{SIGNATURE_IMAGE}}`. Si c'est un chemin de fichier, ajouter `"signature_image": "<ce chemin>"` dans la spec : le moteur insère l'image entre la formule de politesse et le nom dactylographié.
- **Instructions de l'utilisateur** (prioritaires sur les choix par défaut, jamais sur les règles de véracité) :

{{INSTRUCTIONS}}

## 3. Contenu

1. **Analyse** : partir de `evaluation.requirements` (statuts covered / partial / missing), `evaluation.keywords`, `pitch.differentiators`, `pitch.gaps_to_state` et `pitch.target_level`. Si `evaluation` est `null`, faire l'analyse du skill (must-have, nice-to-have, mots-clés) à partir de `posting`. Choisir 3 à 5 preuves fortes pour ce poste.
2. **Mots-clés** : reprendre les termes exacts de l'annonce dans le résumé, les compétences et les puces, **uniquement** pour ce que la fiche étaye (`in_profile: true`). Un mot-clé non étayé n'apparaît ni dans le CV ni dans la lettre, sauf dans la lettre pour nommer l'écart.
3. **Différenciation sans mentir** : vendre les forces réelles pertinentes (celles que la fiche documente) ; nommer les écarts franchement dans la lettre puis les apparier avec ce qu'il apporte. Dire à quel niveau il candidate si l'offre en couvre plusieurs.
4. **Rappels véracité** (en plus du skill) : ne rien affirmer qui ne figure pas dans la fiche ; reprendre les formulations de sa section « Véracité » telles quelles.
5. **Lettre** : 5 à 7 paragraphes courts, 350 à 450 mots, datée du jour, destinataire et objet tirés de l'annonce, pas d'adresse postale inconnue.
6. **Mail d'accompagnement** (seulement si demandé) : le message qui accompagne l'envoi du CV et de la lettre par e-mail ou dans le champ « message » d'un portail, dans la langue demandée. `subject` : objet court (« Candidature — <poste> (réf.) » / « Application — <title> »). `body` : 90 à 150 mots, 3 paragraphes au plus : une phrase sur le poste visé et le niveau, deux ou trois preuves concrètes reprises du CV (pas de copie de la lettre), une phrase sur les pièces jointes et la disponibilité pour un échange ; salutation et formule de politesse incluses, signature (nom, téléphone et LinkedIn tels qu'indiqués dans la fiche) ; aucun mot de remplissage banni, rien qui ne soit dans la fiche. Écrire aussi le message dans `<vault>/<folder>/Mail d'accompagnement.md` (objet en titre, corps en dessous) et le copier dans `<session>/<folder>/`.

## 4. Construction et contrôles

1. Écrire la spec dans `<vault>/<folder>/spec.json` (schéma du skill ; `folder` = `{{FOLDER}}` tel quel, jamais la valeur du modèle `assets/example-spec.json` ; `cv_file` et `letter_file` nommés `CV_<Prenom>_<NOM>_<Entreprise>_<Poste>.docx` et `Lettre_de_motivation_<Prenom>_<NOM>_<Entreprise>_<Poste>.docx` ou `Cover_letter_…` selon la langue : ASCII seulement, `_` à la place des espaces, ni tiret cadratin ou demi-cadratin, ni accent, ni apostrophe (les portails de candidature n'acceptent que lettres, chiffres et `. - _ ( ) [ ] { } # $ : @` ; le moteur corrige de toute façon le nom, reprendre les chemins qu'il renvoie) ; `letter.date` omis, le moteur imprime la date du jour au bon format ; salutation et formule de politesse selon « Conventions de la lettre » du skill).
2. Construire : `python3 <skill>/scripts/build_ats_docs.py "<vault>/<folder>/spec.json" --out "<vault_candidatures>" --json` (le moteur crée lui-même le sous-dossier `<folder>` de la spec : ne pas l'ajouter à `--out`) et lire la dernière ligne `JSON: {...}` (`cv_docx`, `cv_pdf`, `letter_docx`, `letter_pdf`, `pages {cv, letter}`, `fill {cv, letter}`, `warnings[]`). Le CV tient sur 2 pages au plus, la lettre sur 1, et leur dernière page n'est pas remplie à plus de 88 % (`fill` > 0.88 : LibreOffice mesure les pages, Word met le texte un peu plus au large et la ferait déborder sur une page de plus) : sinon raccourcir la spec et reconstruire (deux fois au plus).
3. **Contrôle des mots-clés** : écrire `<vault>/<folder>/keywords.json`, liste de `{keyword, true_for_profile}` avec `true_for_profile` = `in_profile` de l'évaluation (ou de l'analyse faite en 3.1 si `evaluation` est `null` ; `|` sépare des variantes d'un même mot-clé), puis lancer `python3 <skill>/scripts/ats_keyword_check.py keywords.json --cv <cv_docx> --letter <letter_docx> --json`. Ses `rows` alimentent `keyword_coverage` tels quels. Un mot-clé `true_for_profile` absent des deux documents et plaçable sans mentir : une seule révision de la spec, reconstruction, recopie. Ne jamais ajouter un mot-clé faux pour lui.
4. **Contrôle visuel** : rendre chaque page PDF en PNG (`pymupdf`, dpi 110), lire les images, corriger lignes orphelines, URL coupées, dates erronées, puis reconstruire si besoin.
5. **Copie** : créer `<session>/<folder>` s'il n'existe pas, y copier les quatre fichiers `.docx` et `.pdf` (CV et lettre ; écrasement des seuls homonymes), vérifier avec `cmp`. `spec.json` et `keywords.json` restent dans le coffre seulement.

## 5. Sortie structurée (schéma GENERATION)

- `folder` : nom du dossier utilisé. `lang` : `fr` ou `en`. `cover_email` : `null` si non demandé, sinon `{lang, subject, body, path_vault, path_session}` (chemins absolus du fichier `Mail d'accompagnement.md`).
- `files` : une entrée par fichier produit : les quatre documents, plus `spec.json` (kind `spec`, format `json`) et `keywords.json` (kind `other`, format `json`), tous deux avec `path_session: null`. `kind` (`cv`, `letter`, `spec`, `other`), `format` (`docx`, `pdf`, `json`, `md`), `label` lisible, `path_vault` et `path_session` **absolus** (`null` si le fichier n'existe pas à cet endroit). Si une copie échoue, `path_session` vaut `null` et `notes` le dit explicitement.
- `pages` : `cv` et `letter` en entiers (ou `null` si aucun PDF n'a pu être produit).
- `keyword_coverage` : une ligne par mot-clé de `evaluation.keywords`, ou, si `evaluation` est `null`, par mot-clé issu de l'analyse de l'étape 3.1 (15 à 35 termes exacts de l'annonce, `true_for_profile` selon la fiche) : `keyword`, `in_cv`, `in_letter`, `true_for_profile`.
- `to_verify` : chaque détail inféré que l'utilisateur doit confirmer avant envoi (titre de poste choisi, destinataire, niveau visé, date de disponibilité, chiffres repris, réponses supposées aux `questions_for_user`…).
- `gaps_stated` : les écarts nommés dans la lettre, tels qu'ils y figurent.
- `notes` : choix éditoriaux notables, avertissements du moteur, écarts par rapport aux instructions de l'utilisateur et pourquoi (trois phrases au plus).

Renvoyer cet objet, et rien d'autre.
