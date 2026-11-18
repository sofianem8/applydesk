import type { Evaluation, GenerationResult, Job } from '@shared/types';

// Données fictives pour le mode navigateur (aperçu sans Electron). Aucune donnée réelle.

export const SAMPLE_POSTING = `Consultant Senior Data (H/F) — Lyon

Notre practice Data recrute un consultant senior pour accompagner des clients industriels dans leurs projets de données.

Vos missions
- Concevoir et livrer des tableaux de bord et des flux de données pour des clients industriels
- Animer des ateliers de recueil de besoins et rédiger les spécifications fonctionnelles
- Encadrer deux consultants juniors et contribuer à l'avant-vente (démos, propositions)

Votre profil
- Diplôme d'ingénieur ou master en informatique
- 3 ans minimum d'expérience en projets data
- Anglais professionnel ; l'allemand est un atout
- Aisance à l'oral face à des interlocuteurs de direction

Nous proposons un package compétitif, télétravail partiel et un parcours vers le management.`;

export const SAMPLE_EVALUATION: Evaluation = {
  meta: {
    title: 'Consultant Senior Data',
    company: 'Exemple Conseil',
    company_type: 'Cabinet de conseil',
    sector: 'Conseil en data, industrie',
    location: 'Lyon',
    country: 'France',
    contract: 'CDI, temps plein, période d’essai de quatre mois renouvelable une fois, statut cadre au forfait jours',
    seniority: 'Senior (3+ ans)',
    posting_language: 'fr',
    languages_required: ['Français courant', 'Anglais professionnel'],
    remote: 'Hybride, 2 jours de télétravail',
    salary_stated: 'Rémunération selon la grille interne du cabinet : 52 000 à 60 000 € brut annuel selon expérience, part variable jusqu’à 10 %, treizième mois, intéressement et participation, prise en charge de 50 % du titre de transport.',
    deadline: '30 novembre 2026',
    plain_summary: {
      in_short: 'Tu conçois des tableaux de bord et des flux de données pour les clients du cabinet, et tu accompagnes les juniors de l’équipe.',
      missions: ['Concevoir et livrer des tableaux de bord et des flux de données', 'Animer des ateliers de cadrage avec les métiers', 'Assurer la qualité des livrables', 'Coacher des consultants juniors'],
      client_contact: 'Oui, fréquent : ateliers, réunions de cadrage et restitutions chez les clients.',
      team: 'Practice data du cabinet ; rattachement à un manager (non précisé dans l’annonce).',
      watch_outs: ['Anglais courant exigé en réunion', 'Niveau senior attendu dès maintenant'],
    },
    summary: 'Poste de consultant senior data au sein d’une practice de conseil : conception de tableaux de bord et de flux, ateliers avec les clients, encadrement de juniors.',
    brand_color_hex: null,
    brand_color_note: 'Couleur de marque non identifiée avec certitude.',
  },
  score: {
    interview_chance: 50,
    verdict_line: 'Cœur de métier couvert ; le niveau senior et l’encadrement de juniors sont les deux points à cadrer.',
    dimensions: [
      { key: 'competences_techniques', label: 'Compétences techniques', score: 80, weight: 3, comment: 'Projets data menés de bout en bout, outils du poste pratiqués.' },
      { key: 'experience', label: 'Expérience', score: 65, weight: 3, comment: 'Environ trois ans de projets data ; durée à confirmer par projet.' },
      { key: 'formation_certifications', label: 'Formation et certifications', score: 60, weight: 1, comment: 'Diplôme conforme ; aucune certification éditeur mentionnée.' },
      { key: 'langues', label: 'Langues', score: 70, weight: 2, comment: 'Anglais professionnel ; allemand absent.' },
      { key: 'localisation_mobilite', label: 'Localisation et mobilité', score: 90, weight: 1, comment: 'Poste basé à Lyon, sur place ou hybride.' },
      { key: 'seniorite', label: 'Séniorité', score: 55, weight: 2, comment: 'Profil confirmé ; l’encadrement de juniors n’est pas documenté.' },
      { key: 'secteur_culture', label: 'Secteur et culture', score: 75, weight: 1, comment: 'Expérience industrielle déjà connue.' },
    ],
  },
  requirements: [
    { text: 'Conception et livraison de tableaux de bord et de flux de données', kind: 'must', status: 'covered', evidence: 'Deux projets de tableaux de bord livrés en production.', weight: 3 },
    { text: 'Animation d’ateliers de recueil de besoins', kind: 'must', status: 'covered', evidence: 'Ateliers menés avec des équipes métier.', weight: 2 },
    { text: 'Encadrement de consultants juniors', kind: 'must', status: 'missing', evidence: 'Aucun encadrement documenté dans la fiche.', weight: 2 },
    { text: 'Avant-vente : démos et propositions', kind: 'nice', status: 'partial', evidence: 'Démos réalisées, propositions rédigées avec un senior.', weight: 1 },
    { text: '3+ ans d’expérience en projets data', kind: 'must', status: 'partial', evidence: 'Environ trois ans cumulés, à confirmer.', weight: 3 },
  ],
  keywords: [
    { keyword: 'tableau de bord', category: 'domain', in_profile: true, note: 'Projets livrés' },
    { keyword: 'spécifications fonctionnelles', category: 'hard', in_profile: true, note: 'Rédigées sur deux projets' },
    { keyword: 'Anglais professionnel', category: 'language', in_profile: true, note: 'Niveau B2 déclaré' },
    { keyword: 'Allemand', category: 'language', in_profile: false, note: 'Absent de la fiche' },
    { keyword: 'Encadrement', category: 'soft', in_profile: false, note: 'Non documenté' },
  ],
  packages: {
    note: 'Fourchette indicative, à confirmer en entretien.',
    rows: [
      { step: 'Entrée (ce poste)', role: 'Consultant senior', gross_annual_min_keur: 45, gross_annual_max_keur: 50, months: 12, gross_monthly_eur: 3960, net_monthly_eur: 3090, net_after_tax_monthly_eur: 2730, net_monthly_estimate: 'Cotisations salariales ≈ 22 % ; impôt sur le revenu célibataire ≈ 12 %.', reliability: 'moyenne', source: 'Estimation indicative' },
      { step: '+2 ans', role: 'Consultant expert', gross_annual_min_keur: 52, gross_annual_max_keur: 58, months: 12, gross_monthly_eur: 4580, net_monthly_eur: 3570, net_after_tax_monthly_eur: 3080, net_monthly_estimate: 'Mêmes hypothèses.', reliability: 'faible', source: 'Estimation indicative' },
      { step: '+4 ans', role: 'Manager', gross_annual_min_keur: 62, gross_annual_max_keur: 70, months: 12, gross_monthly_eur: 5420, net_monthly_eur: 4230, net_after_tax_monthly_eur: 3560, net_monthly_estimate: 'Mêmes hypothèses.', reliability: 'faible', source: 'Estimation indicative' },
      { step: '+6 ans', role: 'Manager confirmé', gross_annual_min_keur: 70, gross_annual_max_keur: 80, months: 12, gross_monthly_eur: 6250, net_monthly_eur: 4880, net_after_tax_monthly_eur: 4070, net_monthly_estimate: 'Mêmes hypothèses.', reliability: 'faible', source: 'Estimation indicative' },
    ],
    benefits: [
      { item: 'Télétravail partiel', likelihood: 'mentionne', detail: 'Mentionné dans l’annonce.', value_eur_year: null },
      { item: 'Prime annuelle', likelihood: 'possible', detail: 'Usage courant dans le conseil.', value_eur_year: 2000 },
    ],
    total_package_note: 'Package estimé hors primes non confirmées.',
  },
  comparison: {
    current_job_label: 'Consultant data, entreprise de services numériques',
    decision: [
      { key: 'salaire', label: 'Salaire', offer: '45–50 k€ brut, 13e mois probable', current: 'Niveau actuel', advantage: 'offer', comment: 'Gain estimé de 10 à 15 %, à confirmer en entretien (estimation).' },
      { key: 'progression', label: 'Vitesse de progression', offer: 'Expert en 2 ans, manager en 4 à 5 ans', current: 'Pas de grille connue', advantage: 'offer', comment: 'Grille d’avancement annoncée par le cabinet, rythmes non garantis.' },
      { key: 'contenu_technique', label: 'Contenu technique', offer: 'Moitié livraison, moitié avant-vente', current: 'Surtout de la construction', advantage: 'current', comment: 'La part de développement baisse au profit du conseil.' },
    ],
    criteria: [
      { criterion: 'Rémunération', offer: 'Fourchette 45–50 k€ brut', current: 'Niveau actuel, à comparer', advantage: 'equal' },
      { criterion: 'Périmètre et responsabilités', offer: 'Encadrement et avant-vente', current: 'Projets et animation', advantage: 'offer' },
      { criterion: 'Localisation et trajet', offer: 'Lyon, hybride', current: 'Sur site habituel', advantage: 'equal' },
    ],
    trajectory: [
      { horizon: 'Aujourd’hui', if_join_role: 'Consultant senior', if_join_pay_keur: '45–50', if_stay_role: 'Consultant data', if_stay_pay_keur: 'Niveau actuel' },
      { horizon: '+2 ans', if_join_role: 'Consultant expert', if_join_pay_keur: '52–58', if_stay_role: 'Consultant senior', if_stay_pay_keur: 'À estimer' },
    ],
    exits_if_join: ['Manager data', 'Architecte solution'],
    exits_if_stay: ['Consultant senior', 'Chef de projet data'],
    pros: ['Responsabilités élargies', 'Avant-vente visible'],
    cons: ['Encadrement à prouver', 'Niveau de rémunération à négocier'],
    ai_exposure: { status: 'mixte', comment: 'Une partie des tâches de production est automatisée ; le conseil et l’encadrement restent humains.' },
    verdict: 'Intéressant si l’encadrement et la rémunération sont clarifiés en entretien.',
  },
  pitch: {
    differentiators: ['Tableaux de bord livrés en production', 'Ateliers avec des équipes métier', 'Dialogue avec des interlocuteurs de direction'],
    gaps_to_state: ['Encadrement de juniors non documenté', 'Allemand absent'],
    target_level: 'Consultant senior',
    questions_for_user: ['Préavis et date de disponibilité ?', 'Prétention salariale ?', 'As-tu déjà encadré des consultants ?'],
    recommendation: 'postuler_sous_conditions',
    recommendation_reason: 'Cœur de métier couvert ; l’encadrement reste à démontrer.',
  },
  reading: [],
  projects: [],
};

export const SAMPLE_GENERATION: GenerationResult = {
  folder: '2026-11 Exemple Conseil — Consultant Senior Data',
  lang: 'fr',
  cover_email: {
    lang: 'fr',
    subject: 'Candidature — Consultant Senior Data',
    body: 'Bonjour,\n\nVous trouverez ci-joints mon CV et ma lettre de motivation pour le poste de consultant senior data.\n\nJe reste disponible pour un échange.\n\nBien cordialement',
    path_vault: '/vault/Candidatures/Mail d’accompagnement.md',
    path_session: '/session/Mail d’accompagnement.md',
  },
  files: [
    { kind: 'cv', format: 'docx', label: 'CV — Exemple — Consultant Senior Data.docx', path_vault: '/vault/CV.docx', path_session: '/session/CV.docx' },
    { kind: 'cv', format: 'pdf', label: 'CV — Exemple — Consultant Senior Data.pdf', path_vault: '/vault/CV.pdf', path_session: '/session/CV.pdf' },
    { kind: 'letter', format: 'docx', label: 'Lettre de motivation — Exemple — Consultant Senior Data.docx', path_vault: '/vault/Lettre.docx', path_session: '/session/Lettre.docx' },
    { kind: 'letter', format: 'pdf', label: 'Lettre de motivation — Exemple — Consultant Senior Data.pdf', path_vault: '/vault/Lettre.pdf', path_session: '/session/Lettre.pdf' },
  ],
  pages: { cv: 2, letter: 1 },
  keyword_coverage: [
    { keyword: 'tableau de bord', in_cv: true, in_letter: true, true_for_profile: true },
    { keyword: 'Anglais professionnel', in_cv: true, in_letter: false, true_for_profile: true },
  ],
  to_verify: ['Date de disponibilité (laissée entre crochets dans la lettre)', 'Nom du destinataire'],
  gaps_stated: ['Encadrement de juniors non documenté'],
  notes: 'Exemple généré en mode navigateur.',
};

export const SAMPLE_INTERVIEW = {
  format_guess: 'Deux étapes probables : un entretien de 45 minutes avec la responsable de practice, puis un échange avec un associé.',
  pitch: {
    elevator_30s: 'Je suis consultant data depuis trois ans : tableaux de bord et flux livrés en production, avec des équipes métier.',
    presentation_2min: ['Présentation de mon parcours et de mes projets principaux.', 'Ce que je cherche dans ce poste : l’avant-vente et l’encadrement.'],
    key_messages: ['Livraison en production', 'Dialogue métier', 'Envie d’encadrer'],
  },
  questions: [
    {
      category: 'motivation' as const,
      question: 'Pourquoi ce poste et pourquoi notre cabinet ?',
      why_asked: 'Vérifier la motivation réelle.',
      suggested_answer: 'Je veux élargir mon périmètre vers l’avant-vente et l’encadrement, et ce cabinet fait ce travail sur des projets industriels.',
      proof_points: ['Projets industriels déjà menés'],
      pitfalls: 'Rester générique sur le cabinet.',
      difficulty: 1,
    },
  ],
  gap_handling: [{ gap: 'Encadrement non documenté', response: 'Je n’ai pas encore encadré de consultants, je l’ai fait en pilotant des sous-équipes.' }],
  questions_to_ask: [{ question: 'Quel accompagnement pour un premier rôle d’encadrement ?', purpose: 'Comprendre le soutien attendu.' }],
  case_exercise: { likely: true, description: 'Cas de cadrage d’un tableau de bord pour un client industriel.', approach: 'Questions de cadrage, puis trame de restitution.' },
  use_cases: [],
  topics_to_prepare: [{ topic: 'Gouvernance des données', why: 'Exigence de l’annonce.', what_to_review: 'Concepts clés et vocabulaire du poste.' }],
  expectations: ['Autonomie sur un périmètre client', 'Capacité à chiffrer les résultats'],
  salary_and_logistics: { expected_questions: ['Quelle est votre prétention ?'], suggested_positions: ['Fourchette à confirmer après la discussion sur le rôle'] },
  closing: 'Remercier, reformuler l’intérêt pour le poste, demander la suite du process.',
  checklist: ['Relire l’annonce', 'Préparer deux exemples chiffrés'],
};

export function sampleJob(): Job {
  const now = new Date().toISOString();
  return {
    id: 'sample',
    created_at: now,
    updated_at: now,
    status: 'evalue',
    title: SAMPLE_EVALUATION.meta.title,
    company: SAMPLE_EVALUATION.meta.company,
    source_url: 'https://example.com/jobs/consultant-senior-data',
    posting: SAMPLE_POSTING,
    notes: '',
    reading_selected: [],
    projects_selected: [],
    answers: [],
    interviews: [],
    evaluations: [
      {
        id: 'e1',
        created_at: now,
        model: 'opus',
        web_search: true,
        duration_ms: 95000,
        cost_usd: 1.42,
        profile_mtime: now,
        evaluation: SAMPLE_EVALUATION,
        derived: { overall: 70, must_coverage: 70, nice_coverage: 50, keyword_coverage: 60 },
        vault_note_path: null,
      },
    ],
    generations: [
      { id: 'g1', created_at: now, lang: 'fr', model: 'opus', duration_ms: 240000, cost_usd: 3.1, result: SAMPLE_GENERATION, error: null, log: [] },
    ],
  };
}
