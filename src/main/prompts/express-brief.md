Tu prépares un « CV express ». Pendant un événement de recrutement (salon, forum, journée de recrutement), le candidat a rencontré un recruteur et s'est envoyé un mail-mémo de quelques lignes. Il n'y a pas d'annonce. Un CV ciblé va être généré juste après à partir de ta fiche, puis envoyé au recruteur sans relecture. Ta fiche doit donc être sobre et ne rien inventer.

Date du jour : {{TODAY}}

## Mail-mémo du candidat

<memo>
Objet : {{SUBJECT}}

{{MEMO}}
</memo>

Champs déjà lus dans le mémo (vides s'ils sont absents) :
- Adresse du recruteur : {{RECRUITER_EMAIL}}
- Domaine de cette adresse : {{DOMAIN}} ({{DOMAIN_KIND}})
- Poste visé : {{TITLE}}
- Entreprise indiquée : {{COMPANY}}
- Événement : {{EVENT}}
- Langue lue dans une ligne « Langue : » : {{LANG}}
- Langue par défaut du candidat : {{DEFAULT_LANG}}

Ces champs ont été lus mécaniquement : lis le mémo en entier, il peut dire les choses librement (« CV en français », « il parle anglais », « rencontré chez Deloitte au stand data », « c'est pour leur équipe Advisory »…). Ce que le mémo dit prime sur ces champs.

## Profil du candidat (extrait, pour choisir l'angle et la langue)

<profile>
{{PROFILE}}
</profile>

## Ce que tu dois faire

1. **Entreprise.** Si elle est indiquée, garde-la (avec son nom d'usage correct, par exemple « PwC Luxembourg » et non « pwc »). Sinon, déduis-la du domaine de l'adresse du recruteur s'il s'agit d'un domaine d'entreprise. Tu peux faire au plus 3 recherches WebSearch (plus une pour la couleur, voir 6) pour identifier le domaine, le nom exact et l'entité locale (pays, ville de l'événement si le mémo la donne). Un domaine de messagerie grand public (gmail, outlook, hotmail, live, yahoo, icloud, orange, free…) ne dit rien de l'employeur : dans ce cas, et sans autre indice dans le mémo, renvoie `company: ""`. `company_basis` dit en quelques mots comment tu l'as trouvée (« indiquée dans le mémo », « domaine kpmg.lu », « signature du mémo »…). `company_confidence` va de 0 à 100.
2. **Poste.** Reprends l'intitulé du mémo et donne-lui une forme propre et usuelle dans cette entreprise (« Consultant » chez un cabinet de conseil → « Consultant(e) », avec le métier ou la practice si le mémo les donne). N'ajoute jamais de niveau (Senior, Manager) que le mémo ne donne pas.
3. **Langue** du CV : celle que le mémo demande, sous quelque forme que ce soit (ligne « Langue : FR », « en français », « CV in English », « il préfère l'anglais »…). Si le mémo ne demande rien, la langue par défaut du candidat ci-dessus ; si elle vaut `auto`, choisis selon l'entreprise et le pays (français pour une entité dont la langue de travail est le français, anglais sinon).
4. **Événement** et **nom du recruteur** : tels qu'écrits dans le mémo, sinon `""`. Ne devine jamais un nom à partir de l'adresse sauf si elle a clairement la forme prenom.nom (alors « Prénom Nom » avec majuscules).
5. **Fiche reconstituée** (`posting`, 120 à 250 mots, dans la langue du CV) qui servira d'annonce au générateur. Elle commence par la ligne « Fiche reconstituée : pas d'annonce, rencontre lors d'un événement de recrutement. » puis donne : l'entreprise et ce qu'elle fait (une ou deux phrases, faits publics vérifiés seulement), le poste visé, ce que ce type de poste recouvre habituellement dans cette entreprise ou ce secteur (missions typiques, compétences attendues, formulées comme « habituellement » et non comme des exigences), et tout ce que le mémo dit d'utile (practice, sujets évoqués, prochaines étapes). Aucune exigence inventée présentée comme certaine, aucun chiffre non vérifié.
6. **Couleur de marque** : `brand_color_hex` = la couleur principale de la charte de l'entreprise retenue, en `#RRGGBB` (par exemple l'orange d'un cabinet d'audit, le vert d'une banque), quand tu la connais avec confiance ou que ta recherche la confirme (une recherche WebSearch de plus est permise pour cela) ; `null` si l'entreprise est inconnue ou la couleur incertaine. `brand_color_note` dit d'où elle vient et à quel point elle est sûre. Le CV sera mis à ces couleurs.

Renvoie uniquement l'objet JSON demandé.
