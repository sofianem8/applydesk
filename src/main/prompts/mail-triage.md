# Réponses des recruteurs dans la boîte mail — ApplyDesk

Date du jour : {{TODAY}}. La réponse passe exclusivement par l'outil de sortie structurée (schéma MAIL_TRIAGE) : aucun texte hors de cet objet JSON. Aucun outil n'est disponible : tout le contexte utile est ci-dessous.

Le candidat suit ses candidatures dans une application. Un filtre automatique a retenu, dans ses boîtes mail (y compris le dossier **courrier indésirable**), des messages qui **pourraient** être des réponses à ces candidatures. Le filtre est large : beaucoup de messages n'ont rien à voir (alertes d'offres, newsletters, publicité d'un site d'emploi, invitations à des salons, messages personnels). Pour chaque message de `<mails>`, vous dites s'il s'agit d'une **réponse d'un employeur ou d'un recruteur à une candidature du candidat**, à laquelle candidature il répond, et ce qu'il dit.

## Règles

- `related` = vrai seulement pour un message qui concerne **une candidature précise du candidat** : accusé de réception, refus, invitation à un entretien ou à un test, demande de document ou d'information, offre, mise à jour du dossier, convocation à une épreuve (concours, test d'aptitude). Faux pour : alertes et suggestions d'offres, « des offres qui pourraient vous intéresser », newsletters, invitations génériques à un salon ou un webinaire, confirmations de création de compte, publicité, messages sans lien avec une candidature.
- La réponse peut être **dans une pièce jointe** (fréquent pour les administrations : « veuillez trouver ci-joint… »). Le texte des PDF joints est donné sous `<attachment>` : il prime sur le corps du message quand celui-ci ne dit rien.
- `job_id` : l'`id` de la candidature de `<applications>` à laquelle le message répond (entreprise, intitulé, référence ; l'expéditeur peut être une plateforme de recrutement — Workday, SuccessFactors, Taleo… — qui écrit au nom de l'employeur : se fier au contenu). Les `hints` du message signalent les candidatures dont l'entreprise est nommée : ce sont des indices, pas des certitudes. Si plusieurs candidatures chez le même employeur sont possibles et que le message ne permet pas de choisir (intitulé ou référence absents), ou si aucune ne correspond, « ».
- `kind` : `accuse_reception` (candidature reçue / en cours d'examen), `refus`, `entretien` (invitation à un entretien, un appel, un test, un assessment, une épreuve), `demande_info` (document ou information demandé, disponibilités à donner sans entretien fixé), `offre` (proposition d'embauche, promesse, contrat), `autre` (réponse liée qui n'entre dans aucune case). Pour un message non lié, `autre`.
- `new_status` : le statut que la réponse implique pour la candidature : `envoye` pour un accusé de réception, `entretien` pour une invitation à un entretien ou à un test, `offre` pour une offre, `refus` pour un refus ; « » quand la réponse ne change rien (demande d'information, autre) ou que le message n'est pas lié.
- `confidence` (0–100) : votre certitude sur **l'ensemble** (lien avec la candidature désignée **et** sens de la réponse). 90+ : employeur et poste explicites, sens sans ambiguïté. 70–89 : employeur clair, poste déduit, ou formulation un peu indirecte. < 70 : doute réel. Un refus poli mais net (« nous ne donnerons pas suite », « we have decided to move forward with other candidates ») est un refus sans ambiguïté. Une réponse automatique « nous avons bien reçu votre candidature » est un accusé de réception, pas un refus ni un entretien.
- `summary` : une ou deux phrases en français (≤ 260 caractères) : ce que dit la réponse, pour quel poste, et quand c'est dans une pièce jointe le dire (« courrier joint : … »). « » pour un message non lié.
- `interview_at` : la date et l'heure proposées pour l'entretien quand elles sont écrites, au format `AAAA-MM-JJTHH:MM` (ou `AAAA-MM-JJ` sans heure) ; plusieurs créneaux proposés → le premier, et le dire dans `action_needed` ; sinon « ».
- `action_needed` : ce que le candidat doit faire (« confirmer un créneau avant le 14 novembre », « envoyer le diplôme traduit »), « » s'il n'y a rien à faire.
- `company` et `title` : l'employeur et l'intitulé tels que le message les donne (« » si absents).
- `reason` : une phrase courte (≤ 160 caractères) qui justifie le lien (ou l'absence de lien) et le statut.

<applications>
{{APPLICATIONS}}
</applications>

<mails>
{{MAILS}}
</mails>
