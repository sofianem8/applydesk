import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { BookOpen, ClipboardList, Keyboard, LifeBuoy, MonitorSmartphone, Radio, ShieldCheck } from 'lucide-react';
import { Modal } from './Modals';

/**
 * User guide of Souffleur (the live call copilot launched from ApplyDesk).
 * Static content, kept in sync with Souffleur's README and default shortcuts (src/shared/shortcuts.ts in Souffleur).
 */
type GuideSection = 'start' | 'prep' | 'live' | 'keys' | 'after' | 'discretion' | 'help';

const SECTIONS: Array<{ id: GuideSection; label: string; icon: React.ReactNode; title: string; lead: string; md: string }> = [
  {
    id: 'start',
    label: 'Prise en main',
    icon: <BookOpen size={15} />,
    title: 'Souffleur en bref',
    lead: 'Le copilote d’appel en direct pour Teams, relié à tes candidatures.',
    md: `Souffleur écoute l’**interlocuteur** (le son de Teams) et **toi** (le micro) sur deux canaux séparés, transcrit en local, en anglais ou en français, repère les questions et affiche une réponse de Claude, mot à mot, dans une petite fenêtre flottante.

Tout passe par Claude Code sur ton abonnement : **aucune clé API**. Aucun son n’est enregistré, seule la transcription est gardée sur le Mac.

### Depuis ApplyDesk

Dans la fiche d’une candidature, le groupe **Souffleur** propose trois boutons :

| Bouton | Ce qu’il fait |
|---|---|
| **Lancer l’appel** | ouvre Souffleur sur ce poste et démarre l’écoute tout de suite |
| **Préparer** | ouvre l’écran de préparation sur ce poste (documents, type d’appel, test) |
| **S’entraîner** | entretien simulé : Claude pose une question, tu réponds au micro, il te note |

Souffleur lit la candidature en **lecture seule** : annonce, évaluation, précisions, préparation d’entretien, CV et lettre envoyés, fiche profil. Rien n’est modifié dans ApplyDesk.

### Le déroulé type

1. **La veille** : *S’entraîner* une ou deux fois sur le poste.
2. **Dix minutes avant** : *Préparer* → vérifier l’antisèche, ajouter les documents, cliquer sur **Tester**.
3. **À l’heure** : *Lancer l’appel*, puis rejoindre la réunion Teams.
4. **Après** : le compte rendu se génère tout seul ; il apparaît dans la section **Appels** de la fiche.`,
  },
  {
    id: 'prep',
    label: 'Préparer l’appel',
    icon: <ClipboardList size={15} />,
    title: 'Préparer l’appel',
    lead: 'Tout est mémorisé avec la candidature : tu ne le fais qu’une fois par poste.',
    md: `### Antisèche

En tête de la carte *Candidature*, Souffleur affiche ce que la préparation d’entretien d’ApplyDesk contient d’utile en direct : **pitch de 30 secondes**, messages clés, questions à poser, points faibles avec la réponse à donner, positions sur le salaire, ce qu’il ne faut **pas** revendiquer, mots-clés du poste et phrase de conclusion.

Pour l’enrichir, lance d’abord la **préparation d’entretien** dans l’onglet *Entretien* d’ApplyDesk.

### Réglages de l’appel

- **Type d’appel** : plusieurs choix possibles (ex. manager + business case + RH). Le type oriente les réponses : STAR pour les questions comportementales, calculs détaillés pour un cas pratique.
- **Interlocuteurs** : nom et fonction ; ils servent aussi pour le mail de remerciement.
- **Langue** : *Auto* répond dans la langue de l’interlocuteur.
- **Déclenchement** : *Auto* répond dès qu’une question est détectée ; *Manuel* attend le raccourci ⌃⌥Espace (consomme moins de quota).
- **Consignes libres** : ex. « insister sur Power Platform, rester prudent sur le salaire ».

### Documents

Glisse des PDF, DOCX, XLSX, PPTX, CSV, MD, images ou un dossier Obsidian entier, avant ou pendant l’appel : ils comptent dès la question suivante. Le bouton **Analyser** d’un document lance une lecture approfondie (Opus) d’un business case.

### Appels précédents

Pour un 2e ou 3e tour sur le même poste, Souffleur donne à Claude les comptes rendus des appels précédents : les réponses restent cohérentes avec ce que tu as déjà dit.

### Tester

Le bouton **Tester** vérifie les autorisations macOS, l’arrivée du son de Teams, la connexion de Claude, la latence réelle et l’invisibilité de la fenêtre dans une capture d’écran. À faire avant chaque appel important.`,
  },
  {
    id: 'live',
    label: 'Pendant l’appel',
    icon: <Radio size={15} />,
    title: 'Pendant l’appel',
    lead: 'La fenêtre flottante se lit d’un coup d’œil et se pilote sans quitter Teams.',
    md: `Au démarrage, l’icône du Dock disparaît (un point reste dans la barre de menus) et la fenêtre flottante s’ouvre, sur l’**écran secondaire** s’il y en a un. Teams garde le focus : tout se pilote au clavier.

### Lire une réponse

- Une **phrase d’amorce** arrive en une seconde environ, pour commencer à parler.
- Puis la réponse complète : une **ligne en gras** à dire en premier, puis des puces. STAR pour les questions comportementales.
- **Calculs** : le résultat, recalculé par l’application, s’affiche en grand avec la mention *vérifié par exécution*, puis le cheminement étape par étape pour le justifier à voix haute. Un écart avec le chiffre de Claude est signalé.
- **« Avez-vous des questions ? »** : tes questions préparées s’affichent immédiatement, sans attendre Claude.

### Trois tailles (⌃⌥Z)

- **Barre** : une ligne, juste l’essentiel.
- **Réponse** : la réponse, la transcription en direct et les actions.
- **Panneau complet** : en plus, les onglets *Antisèche*, *Questions*, *Transcription*, *Documents*, *Écran*, et un champ pour poser une question à Claude.

### Repères dans l’en-tête

- **Minuteur** de l’appel et **ta part de parole** (« moi 58 % »).
- **Conclus** (orange) : tu parles depuis trop longtemps sans que l’interlocuteur intervienne (90 s par défaut, réglable).
- **3/9** : messages clés et mots-clés de l’antisèche déjà placés ; ils passent au vert quand tu les as dits.
- **Micro seul** (icône de micro barré) : le son de Teams n’arrive pas, les questions sont cherchées dans ce qu’entend le micro.
- **Partage** (icône d’écran) : l’interlocuteur partage son écran ; chaque diapositive est gardée et lue par Claude.

### Agir sur une réponse

*Développe*, *Plus court*, *Opus* (approfondir), **Épingler** (garde un calcul visible pendant que les questions s’enchaînent), **Copier**. Les réponses précédentes restent accessibles avec ⌃⌥← / ⌃⌥→ ou la liste des questions.

### Terminer

**Terminer l’appel** depuis la barre de menus, l’écran de préparation ou le panneau (deux clics pour éviter une fausse manœuvre).`,
  },
  {
    id: 'keys',
    label: 'Raccourcis',
    icon: <Keyboard size={15} />,
    title: 'Raccourcis clavier',
    lead: 'Actifs partout pendant l’appel. Tous modifiables dans Souffleur › Fenêtre & raccourcis.',
    md: `| Raccourci | Action |
|---|---|
| \`⌃⌥ Espace\` | Réponds maintenant (mode manuel, ou forcer une réponse) |
| \`⌃⌥ S\` | Que dois-je dire ? |
| \`⌃⌥ P\` | Afficher / masquer l’antisèche |
| \`⌃⌥ K\` | Épingler / désépingler la réponse |
| \`⌃⌥ H\` | Afficher / masquer la fenêtre |
| \`⌃⌥ Z\` | Taille : barre → réponse → panneau complet |
| \`⌃⌥ ↑\` / \`⌃⌥ ↓\` | Faire défiler la réponse |
| \`⌃⌥ ←\` / \`⌃⌥ →\` | Réponse précédente / suivante |
| \`⌃⌥ D\` / \`⌃⌥ R\` | Développe / Plus court |
| \`⌃⌥ O\` | Approfondir avec Opus |
| \`⌃⌥ L\` | Langue : auto → anglais → français |
| \`⌃⌥ A\` | Déclenchement auto / manuel |
| \`⌃⌥ C\` | Capturer et analyser l’écran partagé |
| \`⌃⌥⇧\` + flèches | Déplacer la fenêtre |

**En entraînement** : \`⌃⌥ Espace\` = « j’ai fini ma réponse », \`⌃⌥ →\` = question suivante.

Pour changer un raccourci : clique dessus, puis tape la nouvelle combinaison (Échap annule). Les doublons et les raccourcis système (⌘C, ⌘Q…) sont refusés.`,
  },
  {
    id: 'after',
    label: 'Après l’appel',
    icon: <MonitorSmartphone size={15} />,
    title: 'Après l’appel',
    lead: 'Le débrief se prépare pendant que tu raccroches.',
    md: `À la fin de l’appel, l’écran de préparation de Souffleur s’ouvre sur l’**Historique** et suit la génération du compte rendu. Il contient :

- **Résumé** et informations apprises (noms, chiffres, prochaines étapes) ;
- points forts et points faibles, avec les messages clés non placés ;
- **Actions à faire** et **Relances** (quoi envoyer, à qui, quand) ;
- un **mail de remerciement** prêt à envoyer, dans la langue de l’interlocuteur : bouton **Copier le mail**.

### Dans ApplyDesk

La section **Appels** de la fiche liste les appels du poste : date, type, durée, nombre de questions, part de parole, résumé et actions. **Ouvrir le compte rendu** ouvre le fichier Markdown.

### Dans Obsidian

Si l’option *Écrire le compte rendu dans Obsidian* est cochée, le compte rendu est aussi écrit dans le dossier de la candidature. C’est la **seule** écriture de Souffleur dans le coffre, et jamais pour un entraînement.

Un appel trop court ou sans échange ne produit pas de compte rendu. Un compte rendu peut être régénéré ou exporté depuis l’Historique.`,
  },
  {
    id: 'discretion',
    label: 'Discrétion',
    icon: <ShieldCheck size={15} />,
    title: 'Discrétion et partage d’écran',
    lead: 'Pour que l’interlocuteur ne voie jamais Souffleur.',
    md: `- La fenêtre flottante est **exclue des captures** : elle n’apparaît pas dans le partage d’écran de Teams. Le bouton **Tester** le revérifie sur ton Mac.
- **Avec deux écrans (recommandé)** : réglage *Écran d’affichage : Auto* → Souffleur s’ouvre sur l’écran secondaire. Dans Teams, partage **l’écran principal** ou **une seule fenêtre**, jamais l’écran où se trouve Souffleur.
- Le **casque** est conseillé : sans casque, le micro entend aussi l’interlocuteur (l’annulation d’écho limite les erreurs, sans les supprimer).
- Lis la ligne en gras, puis reformule avec tes mots : les réponses sont un appui, pas un texte à réciter.

### Confidentialité

Aucun son enregistré. Transcription, réponses, documents et captures restent dans \`~/Library/Application Support/Souffleur\`. Rien ne quitte le Mac à part les échanges avec Claude.`,
  },
  {
    id: 'help',
    label: 'Dépannage',
    icon: <LifeBuoy size={15} />,
    title: 'Dépannage',
    lead: 'Les problèmes les plus courants et leur solution.',
    md: `| Symptôme | Que faire |
|---|---|
| Boutons Souffleur grisés dans ApplyDesk | Souffleur n’est pas installé : copie **Souffleur.app** dans le dossier Applications. |
| Indicateur **Micro seul** | Réglages Système › Confidentialité et sécurité › *Enregistrement de l’écran et de l’audio système* : active **Souffleur**, puis relance l’app. |
| Ma voix n’est pas transcrite | Même chemin, rubrique *Micro*. |
| La jauge « Interlocuteur » ne bouge pas | Vérifie que le son de Teams sort bien (haut-parleurs ou casque) ; lance **Tester**. |
| Pas de réponse de Claude | Dans un terminal : \`claude\` puis \`/login\`. Puis **Tester** dans Souffleur. |
| Réponses dans la mauvaise langue | \`⌃⌥ L\` pour forcer l’anglais ou le français. |
| Trop de réponses inutiles | Passe en déclenchement **Manuel** (\`⌃⌥ A\`) et réponds avec \`⌃⌥ Espace\`. |
| « Candidature introuvable » | La fiche vient d’être créée : rouvre-la depuis ApplyDesk, ou choisis-la dans la liste de Souffleur. |
| Section **Appels** vide | Elle se remplit après le premier appel terminé avec Souffleur. |`,
  },
];

export function SouffleurGuide({ onClose, initial = 'start' }: { onClose: () => void; initial?: GuideSection }) {
  const [section, setSection] = useState<GuideSection>(initial);
  const cur = SECTIONS.find((x) => x.id === section) ?? SECTIONS[0];
  const idx = SECTIONS.indexOf(cur);
  return (
    <Modal
      title="Guide de Souffleur"
      onClose={onClose}
      wide
      className="guide-modal"
      nav={SECTIONS.map((x) => (
        <button key={x.id} className={`nav-item ${section === x.id ? 'active' : ''}`} onClick={() => setSection(x.id)}>
          {x.icon}
          <span>{x.label}</span>
        </button>
      ))}
      footer={
        <>
          <button className="btn" disabled={idx <= 0} onClick={() => setSection(SECTIONS[idx - 1].id)}>
            Précédent
          </button>
          <span className="guide-step">
            {idx + 1} / {SECTIONS.length}
          </span>
          {idx < SECTIONS.length - 1 ? (
            <button className="btn primary" onClick={() => setSection(SECTIONS[idx + 1].id)}>
              Suivant : {SECTIONS[idx + 1].label}
            </button>
          ) : (
            <button className="btn primary" onClick={onClose}>
              Fermer
            </button>
          )}
        </>
      }
    >
      <h3>{cur.title}</h3>
      <div className="section-lead">{cur.lead}</div>
      <div className="md guide-body" key={cur.id}>
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{cur.md}</ReactMarkdown>
      </div>
    </Modal>
  );
}
