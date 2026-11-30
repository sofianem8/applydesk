// Shared contracts between the Electron main process and the renderer.
// Keys are English, UI strings are French.

export type JobStatus =
  | 'nouveau'        // posting pasted, not evaluated yet
  | 'evalue'         // evaluation done
  | 'genere'         // CV + letter generated
  | 'envoye'         // application sent
  | 'entretien'      // interview stage
  | 'offre'          // job offer received
  | 'refus'          // rejected
  | 'abandonne';     // dropped by the user

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  nouveau: 'À évaluer',
  evalue: 'Évalué',
  genere: 'Dossier prêt',
  envoye: 'Envoyée',
  entretien: 'Entretien',
  offre: 'Offre reçue',
  refus: 'Refus',
  abandonne: 'Abandonné',
};

export type ReqStatus = 'covered' | 'partial' | 'missing';
export type ReqKind = 'must' | 'nice';

export interface EvaluationMeta {
  is_job_posting?: boolean;          // false: the text is no job posting (institutional page, news…): never turned into a dossier automatically
  title: string;
  company: string;
  company_type: string;
  sector: string;
  location: string;
  country: string;
  contract: string;
  seniority: string;
  posting_language: 'fr' | 'en' | 'other';
  languages_required: string[];
  remote: string;
  salary_stated: string | null;
  deadline: string | null;
  summary: string;
  plain_summary?: PlainSummary;     // absent on evaluations made before this field existed
  brand_color_hex: string | null;   // employer's main brand colour when known with confidence, e.g. "#86BC25"
  brand_color_note: string;         // where it comes from / how sure
}

/** Very simple read of the job for someone who has not seen the posting. */
export interface PlainSummary {
  in_short: string;        // one or two sentences: what the person does day to day, for whom
  missions: string[];      // 3 to 5 concrete things the job consists of
  client_contact: string;  // "Oui" / "Non" / "Ponctuel" + detail; says when the posting is silent
  team: string;            // size, manager, environment when stated
  watch_outs: string[];    // 0 to 3 practical points of attention (travel, on-call, languages, targets…)
}

export interface ScoreDimension {
  key: string;
  label: string;
  score: number;      // 0..100
  weight: number;     // relative weight, any positive number
  comment: string;
}

export interface Requirement {
  text: string;
  kind: ReqKind;
  status: ReqStatus;
  evidence: string;   // fact from the profile sheet, or what is missing
  weight: number;     // 1..3
}

export interface Keyword {
  keyword: string;
  category: 'hard' | 'tool' | 'soft' | 'domain' | 'certification' | 'language' | 'other';
  in_profile: boolean;
  note: string;
}

export interface PackageRow {
  step: string;            // "Entrée (ce poste)", "+2 ans", "+4 ans", "+6 ans"
  role: string;
  gross_annual_min_keur: number;
  gross_annual_max_keur: number;
  months: number;                       // 12 or 13 (13th month)
  gross_monthly_eur: number;            // mid-point of the range / months
  net_monthly_eur: number;              // after social contributions, before income tax
  net_after_tax_monthly_eur: number;    // after income tax (single)
  net_monthly_estimate: string;         // short text with the assumptions
  reliability: 'faible' | 'moyenne' | 'bonne';
  source: string;
}

export interface PackageBenefit {
  item: string;                         // 13e mois, bonus, voiture de fonction, carte carburant, téléphone, tickets restaurant…
  likelihood: 'mentionne' | 'probable' | 'possible' | 'peu_probable';
  detail: string;                       // what is known or usual for this employer / grade
  value_eur_year: number | null;        // estimated yearly value, null when unknown
}

export interface ComparisonCriterion {
  criterion: string;
  offer: string;
  current: string;
  advantage: 'offer' | 'current' | 'equal';
}

export interface TrajectoryRow {
  horizon: string;         // "Aujourd'hui", "+2 ans", "+4 ans", "+6 ans"
  if_join_role: string;
  if_join_pay_keur: string;
  if_stay_role: string;
  if_stay_pay_keur: string;
}

export interface DecisionCriterion {
  key: 'salaire' | 'progression' | 'contenu_technique';
  label: string;
  offer: string;
  current: string;
  advantage: 'offer' | 'current' | 'equal';
  comment: string;
}

export interface Comparison {
  current_job_label: string;
  /** Critères de décision (salaire, vitesse de progression, contenu technique). Absent des évaluations antérieures au 2026-11-18. */
  decision?: DecisionCriterion[];
  criteria: ComparisonCriterion[];
  trajectory: TrajectoryRow[];
  exits_if_join: string[];
  exits_if_stay: string[];
  pros: string[];
  cons: string[];
  /** Ancien critère, remplacé par `decision` ; présent seulement dans les évaluations antérieures. */
  prestige?: { score: number; comment: string };            // 1..5
  ai_exposure: { status: 'menace' | 'augmente' | 'mixte'; comment: string };
  verdict: string;
}

export interface LibraryBook {
  title: string;
  author: string;
  status: 'lu' | 'en cours' | 'non commencé';
  tags: string[];
  why: string;
  has_notes: boolean;
  note_path: string;
}

/** A project found in the Obsidian vault (one folder or one stand-alone note). */
export interface VaultProject {
  name: string;
  area: string;          // top-level folder it was found in (Projets, Clients…)
  path: string;          // vault-relative path of the folder or note
  hub_note: string;      // vault-relative path of the note used for the summary
  notes_count: number;
  tags: string[];
  status: string;
  created: string | null;
  last_modified: string;
  summary: string;
  headings: string[];
  other_notes: string[];
}

/** A vault project the model judged relevant to the posting. */
export interface ProjectSuggestion {
  name: string;
  path: string;                        // vault-relative path, as given in <projects>
  kind: 'professionnel' | 'personnel' | 'academique';
  relevance: number;                   // 1..5
  why: string;                         // the link with a precise requirement of the posting
  proof_line: string;                  // CV bullet or letter sentence, honest, ready to use
  confidentiality: 'public' | 'anonymiser' | 'interne';   // interne = do not cite client/internal details
  to_verify: string;                   // what must be checked in the note before using it ('' if nothing)
}

/** A book from the Obsidian library that the model judged relevant to the posting. */
export interface ReadingSuggestion {
  title: string;
  author: string;
  status: 'lu' | 'en cours' | 'non commencé';   // as recorded in the library, never embellished
  relevance: number;                             // 1..5
  why: string;                                   // the link with the posting, one sentence
  cv_line: string;                               // CV note: why it fits the posting (+ a precise anecdote, fact or exact quote from the book when there is one), honest status
}

export interface Pitch {
  differentiators: string[];
  gaps_to_state: string[];
  target_level: string;
  questions_for_user: string[];
  recommendation: 'postuler' | 'postuler_sous_conditions' | 'passer';
  recommendation_reason: string;
}

export interface Evaluation {
  meta: EvaluationMeta;
  score: {
    interview_chance: number;   // 0..100
    verdict_line: string;
    dimensions: ScoreDimension[];
  };
  requirements: Requirement[];
  keywords: Keyword[];
  packages: { note: string; rows: PackageRow[]; benefits: PackageBenefit[]; total_package_note: string };
  comparison: Comparison;
  pitch: Pitch;
  reading: ReadingSuggestion[];
  projects: ProjectSuggestion[];
}

// Derived in code, never asked to the model.
export interface EvaluationDerived {
  overall: number;             // weighted mean of dimensions, 0..100
  must_coverage: number;       // 0..100, weighted (covered=1, partial=0.5)
  nice_coverage: number;
  keyword_coverage: number;    // share of keywords in profile
}

export interface EvaluationRun {
  id: string;
  created_at: string;
  model: string;
  web_search: boolean;
  duration_ms: number;
  cost_usd: number | null;
  profile_mtime: string;       // mtime of the profile sheet used
  evaluation: Evaluation;
  derived: EvaluationDerived;
  vault_note_path: string | null;
}

export interface GeneratedFile {
  kind: 'cv' | 'letter' | 'spec' | 'other';
  format: 'docx' | 'pdf' | 'json' | 'md';
  label: string;
  path_vault: string | null;
  path_session: string | null;
}

export interface KeywordCoverage {
  keyword: string;
  in_cv: boolean;
  in_letter: boolean;
  true_for_profile: boolean;
}

export interface CoverEmail {
  lang: 'fr' | 'en';
  subject: string;
  body: string;
  path_vault: string | null;
  path_session: string | null;
}

export interface GenerationResult {
  folder: string;
  lang: 'fr' | 'en';
  cover_email: CoverEmail | null;
  files: GeneratedFile[];
  pages: { cv: number | null; letter: number | null };
  keyword_coverage: KeywordCoverage[];
  to_verify: string[];
  gaps_stated: string[];
  notes: string;
}

export interface GenerateOptions {
  theme?: string | { accent: string; name?: string };
  instructions?: string;
  cover_email?: { wanted: boolean; lang: 'fr' | 'en' };
  model?: string;           // overrides settings.model_gen (CV express)
}

export interface GenerationRun {
  id: string;
  created_at: string;
  lang: 'fr' | 'en';
  model: string;
  duration_ms: number;
  cost_usd: number | null;
  result: GenerationResult | null;
  error: string | null;
  log: string[];
}

export interface InterviewQuestion {
  category: 'presentation' | 'motivation' | 'parcours' | 'technique' | 'comportementale' | 'manques' | 'cas_pratique' | 'culture' | 'logistique';
  question: string;
  why_asked: string;
  suggested_answer: string;      // in the first person, STAR when behavioural, only facts from the sources
  proof_points: string[];
  pitfalls: string;
  difficulty: number;            // 1..3
}

export interface InterviewPrep {
  format_guess: string;          // likely format of the interview (who, how long, stages)
  pitch: {
    elevator_30s: string;
    presentation_2min: string[]; // paragraphs
    key_messages: string[];      // 3..5 messages to land
  };
  questions: InterviewQuestion[];
  gap_handling: Array<{ gap: string; response: string }>;
  questions_to_ask: Array<{ question: string; purpose: string }>;
  case_exercise: { likely: boolean; description: string; approach: string };
  use_cases: Array<{ title: string; likelihood: 'probable' | 'possible'; description: string; what_is_expected: string; how_to_prepare: string }>;
  topics_to_prepare: Array<{ topic: string; why: string; what_to_review: string }>;
  expectations: string[];        // what the panel expects at this grade / for this role
  salary_and_logistics: { expected_questions: string[]; suggested_positions: string[] };
  closing: string;
  checklist: string[];
}

export interface InterviewRun {
  id: string;
  created_at: string;
  lang: 'fr' | 'en';
  model: string;
  duration_ms: number;
  cost_usd: number | null;
  notes: string;                 // what the user told about the interview (names, format, stage)
  prep: InterviewPrep;
  vault_note_path: string | null;
}

/** A precision given by the user on a point raised by the evaluation, the dossier or a selected project. */
export interface Answer {
  id: string;
  source: 'evaluation' | 'generation' | 'projet' | 'libre' | 'exigence' | 'mot_cle';
  question: string;
  answer: string;
  to_profile: boolean;     // keep in the Obsidian profile sheet: written there (or updated / removed) each time the precisions are saved
  created_at: string;
  updated_at: string;
}

/** One message of the « Questions » conversation about a job (the candidate asks, Claude answers with the posting, profile and evaluation in hand). */
export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;              // Markdown for the assistant
  created_at: string;
  model?: string;
  cost_usd?: number | null;
  duration_ms?: number;
  web?: boolean;             // the question allowed a web search
  sources?: string[];        // URLs consulted (web) or the inputs the answer relies on
  followups?: string[];      // follow-up questions Claude suggests
}

export interface Job {
  id: string;
  created_at: string;
  updated_at: string;
  status: JobStatus;
  title: string;          // best-known title (from meta or user)
  company: string;
  source_url: string;
  posting: string;
  notes: string;
  evaluations: EvaluationRun[];
  generations: GenerationRun[];
  reading_selected: string[];   // titles the user confirmed for the CV (read, or started before sending)
  projects_selected: string[];  // vault paths of the projects the user wants used in the dossier
  interviews: InterviewRun[];
  answers: Answer[];
  chat?: ChatMessage[];      // « Questions » tab, oldest first
  origin?: 'express';       // created by « CV express » (memo sent during a recruiting event): shown in its own sidebar section
  /** Every status change, oldest first (used by the dashboard to know when an application was sent, an interview obtained…).
   *  `inferred` marks entries rebuilt from created_at / updated_at for jobs older than this history. */
  status_history?: Array<{ status: JobStatus; at: string; inferred?: boolean; source?: 'mail' | 'express'; mail_id?: string }>;
}

/** Where the facts about the candidate come from. The Obsidian sheet is one source among others; the app works without it. */
export interface ProfileSource {
  id: string;
  kind: 'obsidian' | 'document' | 'questionnaire';
  label: string;
  path: string;            // original file (Obsidian sheet, imported CV / document) or the questionnaire markdown
  text_path: string;       // converted markdown/text used in prompts (same as path for .md/.txt)
  chars: number;
  imported_at: string;
  enabled: boolean;
}

export interface ProfileQuestion {
  id: string;
  topic: 'identite' | 'experience' | 'competences' | 'formation' | 'langues' | 'mobilite' | 'motivation' | 'logistique' | 'autre';
  question: string;
  why: string;
  placeholder: string;
}

export interface ProfileComposite {
  text: string;                 // the concatenated profile text handed to the prompts
  sources: ProfileSource[];     // enabled sources that contributed, in order
  composite_path: string;       // markdown file written with the composite (used as PROFILE_PATH for generation)
  has_obsidian: boolean;
}

export interface Settings {
  vault_path: string;
  profile_path: string;
  strategy_note_path: string;
  session_candidatures_path: string;
  vault_candidatures_path: string;
  skill_path: string;
  claude_path: string;
  model_eval: string;       // e.g. "sonnet", "opus", "fable"
  model_gen: string;
  model_chat?: string;      // model that answers the « Questions » tab (default sonnet)
  model_apply: string;      // model that fills application forms in the « Postuler avec Claude » browser window
  web_search: boolean;
  current_job_label: string;
  current_salary_keur: number;
  current_job_notes: string;
  truth_rules: string;       // candidate-specific veracity rules (skills never to overstate, certifications never to claim), injected in the evaluation prompt
  write_vault_notes: boolean;
  auth_mode: 'auto' | 'subscription' | 'api_key';   // auto: API key if the shell defines one, else Claude login
  signature_image: string;   // PNG/JPG of the handwritten signature inserted at the bottom of each letter ('' = none)
  use_library: boolean;      // look for relevant books in the Obsidian library during evaluation
  use_projects: boolean;     // look for relevant projects in the vault during evaluation
  project_folders: string;   // comma-separated vault folders to scan for projects
  profile_sources: ProfileSource[];   // imported documents and questionnaires (the Obsidian sheet is settings.profile_path)
  /** Phone / watch alert when an evaluation recommends applying (macOS notifications never reach the phone). */
  alert_enabled: boolean;
  alert_min_score: number;           // overall score (0-100) at or above which the alert goes out
  alert_conditional: boolean;        // also alert on « postuler sous conditions »
  alert_channel: 'mail' | 'ntfy';    // mail = Mail app to the address below; ntfy = push through the ntfy app
  alert_mail_to: string;
  alert_ntfy_server: string;         // '' = https://ntfy.sh
  alert_ntfy_topic: string;
  alert_mail_replies: boolean;      // ntfy only: also push recruiter replies found by the mailbox watch
  alert_score_only: boolean;        // alert on the score alone, whatever the recommendation
  trash_folders_on_close: boolean;  // move the application folders to the Trash when a job is deleted, refused or dropped
}

/** Job-board watch: sites, what the user is looking for, what was found. */
export interface WatchSite {
  id: string;
  name: string;
  url: string;                       // listing URL: RSS feed, Workday career site root, or any page
  kind: 'rss' | 'workday' | 'eightfold' | 'generic';
  enabled: boolean;
  last_checked_at: string | null;
  last_error: string | null;
  last_count: number;                // items seen at the last check
  notes: string;                     // e.g. "employé de l'État, ressortissant UE, niveau master"
  link_pattern?: string;             // 'generic' only: regular expression the posting links must match (default: /job/, /offre, /poste…)
  public_sector?: boolean;           // competitions / public employer: the triage extracts deadline, grade and subject
  events?: boolean;                  // recruiting events (job days, fairs, forums, open evenings): findings are events, never evaluated as postings
  aggregator?: boolean;              // job board listing many employers (offers often reposted from career sites): its name is never taken as the employer
  needs_access?: boolean;            // known to need the user once in a visible window (anti-robot check, cookies, sign-in) before the hidden window can read it
}

/** offre = a vacancy, concours = competition / selection procedure (reserve list, exams), evenement = recruiting event (job day, fair, forum). */
export type FindingKind = 'offre' | 'concours' | 'evenement';

export interface WatchCriteria {
  description: string;               // free text: what the user is looking for (roles, level, sectors, constraints)
  keywords_include: string[];
  keywords_exclude: string[];
  locations: string[];
  min_score: number;                 // overall score at or above which the dossier is generated automatically
  auto_evaluate: boolean;            // evaluate matching postings automatically
  precheck_min: number;              // pre-check before an automatic evaluation: estimated score (0–100) under which the posting is left to the user; 0 = no pre-check
  auto_generate: boolean;            // generate CV + letter when score >= min_score
  generate_lang: 'auto' | 'fr' | 'en';
  with_email: boolean;
  schedule_mode: 'times' | 'interval'; // 'times' = check at the fixed hours of schedule_hours; 'interval' = every interval_hours
  schedule_hours: number[];          // hours of the day (0–23, local time) at which sites are checked in 'times' mode
  interval_hours: number;            // how often sites are checked while the app runs ('interval' mode)
  max_auto_per_day: number;          // cap on automatic evaluations per day (cost guard)
  reminder_days: number[];           // notify again this many days before an application deadline (e.g. [7, 2])
}

export interface WatchFinding {
  id: string;
  site_id: string;
  url: string;
  title: string;
  company: string;
  location: string;
  posted_at: string | null;
  first_seen_at: string;
  snippet: string;
  decision: 'match' | 'no_match' | 'unknown';
  decision_reason: string;
  estimate?: number | null;          // 0–100: score estimated by the pre-check from the whole posting (before any full evaluation)
  fit?: number | null;               // 0–100: predicted score of the full evaluation (triage from the title, then the details pass from the whole page; null = not judged)
  fit_from?: 'titre' | 'annonce';    // what the fit was estimated from: the listing line (triage) or the whole posting page (details pass)
  fit_note?: string;                 // details pass: the points that move the prediction (language, years, stack…)
  match_basis?: 'criteres' | 'profil' | 'les_deux' | 'aucun' | null; // why it matched: the search criteria, the profile, or both
  backlog?: boolean;                 // already online when the site was first indexed: triaged, but never evaluated automatically
  key?: string;                      // identity on its site (normalised URL, plus the row title when several rows share one link)
  kind?: FindingKind;
  deadline?: string | null;          // application deadline, ISO date (YYYY-MM-DD); for an event: the registration deadline
  event_date?: string | null;        // events: first day of the event, ISO date (YYYY-MM-DD)
  event_format?: string;             // events: présentiel, en ligne, hybride (with the venue when known)
  grade?: string;                    // grade / career / function group (AD 7, FG IV…)
  contract?: string;                 // contract type (fonctionnaire, employé, agent temporaire, contractuel, CDI…)
  reference?: string;                // reference of the notice (EPSO/AD/…/26, SANTE/COM/2026/2223…)
  summary?: string;                  // what it is about: domain, missions, exams, conditions (one or two sentences)
  conditions?: string;               // eligibility conditions worth knowing (languages, nationality, diploma, experience)
  details_at?: string | null;        // when the posting page was read to fill deadline / summary
  duplicate_of?: string | null;      // id of the finding this one repeats (another site, other language): hidden in the list
  also_on?: Array<{ site_id: string; url: string }>; // other places where the same posting was seen
  notified_at?: string | null;       // the « new match » notification was sent
  reminders_sent?: number[];         // reminder_days values already notified for the deadline
  event_reminders_sent?: number[];   // events: reminder_days values already notified for the event day
  status: 'new' | 'queued' | 'evaluated' | 'generated' | 'ignored' | 'error';
  job_id: string | null;
  score: number | null;
  error: string | null;
}

export interface WatchState {
  sites: WatchSite[];
  criteria: WatchCriteria;
  findings: WatchFinding[];
  last_run_at: string | null;
  running: boolean;                  // a check is in progress (main sets it around runWatch; never persisted as true)
  auto_today: { date: string; count: number };
  log: string[];                     // last run messages (bounded)
}

export interface WatchRunSummary {
  checked: number;
  new_items: number;
  matches: number;
  evaluated: number;
  generated: number;
  errors: string[];
}

/** Mailbox watch: replies from recruiters read in Outlook (Microsoft Graph, read-only) update the applications' status. */
export type MailKind = 'accuse_reception' | 'refus' | 'entretien' | 'demande_info' | 'offre' | 'autre';

export const MAIL_KIND_LABELS: Record<MailKind, string> = {
  accuse_reception: 'Accusé de réception',
  refus: 'Refus',
  entretien: 'Invitation à un entretien',
  demande_info: 'Demande d’information',
  offre: 'Offre',
  autre: 'Autre réponse',
};

export type MailFolder = 'inbox' | 'junkemail';

/** An account configured in the macOS Mail app. */
export interface AppleMailAccount {
  name: string;
  addresses: string[];
  enabled: boolean;
}

export interface MailAccount {
  id: string;                        // Microsoft account object id, or 'applemail:<account name>'
  provider?: 'graph' | 'apple_mail'; // absent = graph (accounts connected before the Mail app source existed)
  apple_account?: string;            // apple_mail: name of the account in Mail
  address: string;
  name: string;
  enabled: boolean;
  connected_at: string;
  last_checked_at: string | null;
  last_error: string | null;
  last_count: number;                // messages read at the last check (both folders)
  watermarks: Partial<Record<MailFolder, string>>;   // receivedDateTime of the newest message already read, per folder
  seen_ids: string[];                // ids of the messages already examined (bounded), so the overlap window never re-sends one to Claude
}

export interface MailAttachment {
  name: string;
  path: string | null;               // saved copy (PDF of a related reply), openable from the app
  text_chars: number;                // characters of text read from it (0 = not read)
}

export interface MailMatch {
  id: string;
  account_id: string;
  account_address: string;
  message_id: string;
  folder: MailFolder;
  from_address: string;
  from_name: string;
  subject: string;
  received_at: string;
  preview: string;
  web_link: string;
  attachments: MailAttachment[];
  job_id: string | null;             // application it answers (null: Claude could not tell which one)
  company: string;                   // as read in the mail
  title: string;
  kind: MailKind;
  confidence: number;                // 0–100
  summary: string;                   // one or two sentences: what the reply says
  interview_at: string | null;       // proposed date/time of an interview, as written (ISO when precise)
  action_needed: string;             // what the candidate must do ('' if nothing)
  proposed_status: JobStatus | null; // status the reply implies, null when it changes nothing
  previous_status: JobStatus | null; // status of the job before the update (applied matches)
  state: 'applied' | 'pending' | 'info' | 'dismissed';  // applied = status changed; pending = to confirm; info = related, no change
  reason: string;                    // why it was applied automatically or left to confirm
  created_at: string;
  applied_at: string | null;
}

export interface MailState {
  client_id: string;                 // Application (client) ID of the user's own Microsoft Entra app registration
  tenant: 'consumers' | 'common';    // consumers = personal accounts (outlook.com, live, hotmail); common = personal + work
  enabled: boolean;                  // automatic checks
  interval_minutes: number;
  lookback_days: number;             // how far back the first check of an account reads
  auto_apply: boolean;               // change the status without asking when the reply is clear
  min_confidence: number;            // confidence needed for auto_apply
  read_pdf: boolean;                 // read the PDF attachments of the replies that look related
  accounts: MailAccount[];
  matches: MailMatch[];
  last_run_at: string | null;
  running: boolean;
  log: string[];
}

export interface MailRunSummary {
  accounts: number;
  scanned: number;                   // messages read
  candidates: number;                // kept by the local filter and sent to Claude
  related: number;
  applied: number;
  pending: number;
  errors: string[];
}

export type MailSettingsPatch = Partial<Pick<MailState, 'client_id' | 'tenant' | 'enabled' | 'interval_minutes' | 'lookback_days' | 'auto_apply' | 'min_confidence' | 'read_pdf'>>;

/** « CV express »: a mail the candidate sends to himself during a recruiting event (recruiter address, role) becomes a CV sent to the recruiter, or dropped in iCloud Drive. */
export interface ExpressRequest {
  id: string;
  received_at: string;
  account_address: string;           // mailbox the request arrived in (the reply and the sending use it)
  from_address: string;              // the candidate's own address that sent the request (gets the confirmation)
  subject: string;
  raw: string;                       // body of the request (trimmed)
  recruiter_email: string;           // '' = none given: the CV goes to iCloud Drive only
  recruiter_name: string;
  company: string;                   // given, or deduced from the recruiter's domain
  company_basis: string;             // how the company was found (« indiquée », « domaine pwc.com »…)
  title: string;
  event: string;
  lang: 'fr' | 'en' | null;
  job_id: string | null;
  state: 'en_attente' | 'en_cours' | 'envoye' | 'icloud' | 'a_verifier' | 'erreur';
  step: string;                      // what is happening now / what happened
  sent_at: string | null;
  icloud_dir: string | null;
  cost_usd: number | null;
  error: string | null;
}

export interface ExpressState {
  enabled: boolean;                  // watch the mailboxes for requests
  enabled_at: string | null;         // only requests received after this are handled (never the old mail)
  interval_minutes: number;
  trigger_senders: string[];         // addresses allowed to send a request ([] = the watched mailboxes' own addresses)
  send_from: string;                 // address the CV is sent from ('' = the mailbox the memo arrived in)
  auto_send: boolean;                // send to the recruiter without review (false = iCloud + confirmation only)
  attach_letter: boolean;            // also attach the cover letter (default: CV only, as after a meeting)
  confirm_to_self: boolean;          // reply to the candidate with the CV and what was done
  icloud_dir: string;                // where the documents are dropped
  lang: 'auto' | 'fr' | 'en';
  model: string;                     // '' = same model as the generation
  max_per_day: number;
  today: { date: string; count: number };
  seen_ids: string[];
  last_check_at: string | null;
  requests: ExpressRequest[];
  running: boolean;
  log: string[];
}

export type ExpressSettingsPatch = Partial<Pick<ExpressState, 'enabled' | 'interval_minutes' | 'trigger_senders' | 'send_from' | 'auto_send' | 'attach_letter' | 'confirm_to_self' | 'icloud_dir' | 'lang' | 'model' | 'max_per_day'>>;

export interface AppState {
  settings: Settings;
  jobs: Job[];
  watch: WatchState;
  mail: MailState;
  express: ExpressState;
}

/** Outcome of writing a job's precisions into the Obsidian sheet. */
export interface ProfileSyncResult {
  profile: ProfileInfo;
  added: number;
  updated: number;
  removed: number;
}

export interface ProfileInfo {
  path: string;
  exists: boolean;
  mtime: string | null;
  size: number;
  content: string;
}

export interface EnvCheck {
  claude: { path: string | null; version: string | null; ok: boolean };
  auth: { mode: Settings['auth_mode']; logged_in: boolean; method: string; detail: string };
  python: { path: string | null; ok: boolean; docx: boolean };
  soffice: { path: string | null; ok: boolean };
  vault: boolean;
  profile: boolean;
  skill: boolean;
  session_folder: boolean;
}

export type ProgressEvent =
  | { type: 'status'; jobId: string; task: TaskKind; message: string }
  | { type: 'log'; jobId: string; task: TaskKind; line: string }
  | { type: 'done'; jobId: string; task: TaskKind }
  | { type: 'error'; jobId: string; task: TaskKind; message: string };

export type TaskKind = 'evaluate' | 'generate' | 'interview' | 'chat' | 'questions' | 'watch' | 'mail' | 'apply';

/** « Postuler avec Claude »: Claude fills the application form of a posting in an ApplyDesk browser window.
 *  The candidate signs in himself, answers what Claude cannot know and clicks the final submit button himself. */
export type ApplyReportState = 'login_required' | 'needs_input' | 'ready_to_submit' | 'blocked';

export interface ApplySession {
  job_id: string;
  phase: 'starting' | 'working' | 'waiting_user' | 'ended' | 'error';
  report: ApplyReportState | null;     // what Claude said at the end of its last turn
  message: string;                     // Claude's message to the candidate (last turn)
  url: string;                         // current page of the browser window
  steps: string[];                     // recent actions, newest last
  filled: Array<{ field: string; value: string }>;
  missing: Array<{ question: string; note: string }>;
  consents: string[];                  // checkboxes left for the candidate (terms, privacy policy…)
  uploaded: string[];                  // labels of the files put in the form
  files: Array<{ key: string; label: string; path: string }>;   // dossier files Claude may upload
  window_open: boolean;
  cost_usd: number | null;
  started_at: string;
  error: string | null;
}

/** Souffleur (live-call copilot) integration. ApplyDesk only reads what Souffleur publishes in its own data folder. */
export type SouffleurAction = 'call' | 'prep' | 'practice';

/** One Souffleur call on a job, from ~/Library/Application Support/Souffleur/reports/index.json (read-only). */
export interface SouffleurCall {
  call_id: string;
  job_id: string | null;
  title: string;
  call_type: string;
  practice: boolean;
  started_at: number;                  // ms
  ended_at: number | null;             // ms
  duration_s: number | null;
  questions: number;
  talk_me_pct: number | null;          // share of speaking time of the candidate, 0–100
  report_path: string | null;          // absolute path of an existing Markdown report (vault note, else Souffleur's local copy), null when none exists
  summary: string;                     // « ## Résumé » section, ≤ 600 characters
  actions: string[];                   // bullets of « ## Actions à faire »
}

export type SouffleurOpenResult = { ok: true } | { ok: false; error: string };

export interface ApplyDeskApi {
  getState(): Promise<AppState>;
  saveSettings(s: Settings): Promise<Settings>;
  testAlert(s: Settings): Promise<void>;
  createJob(input: { posting: string; source_url?: string; title?: string; company?: string }): Promise<Job>;
  /** Reads the posting at `url` (Workday API or rendered page) into the job: text, link, title if empty. */
  importJobUrl(id: string, url: string): Promise<Job>;
  updateJob(id: string, patch: Partial<Pick<Job, 'posting' | 'source_url' | 'title' | 'company' | 'notes' | 'status' | 'reading_selected' | 'projects_selected' | 'answers' | 'chat'>>): Promise<Job>;
  syncProfile(jobId: string): Promise<ProfileSyncResult>;   // writes the job's precisions flagged « Dans la fiche » into the Obsidian sheet
  // profile sources (no-vault mode)
  getProfileComposite(): Promise<ProfileComposite>;
  importProfileDocument(): Promise<ProfileSource | null>;          // opens a file dialog (docx, pdf, txt, md)
  removeProfileSource(id: string): Promise<Settings>;
  toggleProfileSource(id: string, enabled: boolean): Promise<Settings>;
  askProfileQuestions(jobId: string | null): Promise<ProfileQuestion[]>;   // Claude call: questions to fill the gaps
  saveQuestionnaire(answers: Array<{ question: string; answer: string; topic: string }>): Promise<ProfileSource>;
  // watch
  watchSaveSites(sites: WatchSite[]): Promise<WatchState>;
  watchSaveCriteria(criteria: WatchCriteria): Promise<WatchState>;
  watchRunNow(siteId?: string): Promise<WatchRunSummary>;
  watchSetFindingStatus(id: string, status: WatchFinding['status']): Promise<WatchState>;
  watchCreateJob(findingId: string): Promise<Job>;                  // fetch the posting text and create a job (no evaluation)
  watchOpenSite(siteId: string): Promise<void>;                     // opens the site in an app window sharing the watcher's session (to pass a human check once)
  onWatch(cb: (state: WatchState) => void): () => void;
  // mailbox (Outlook)
  mailSaveSettings(patch: MailSettingsPatch): Promise<MailState>;
  mailConnect(): Promise<MailAccount>;                              // opens the Microsoft sign-in page in the browser
  mailListAppleAccounts(): Promise<AppleMailAccount[]>;             // accounts configured in the macOS Mail app
  mailAddAppleAccount(name: string): Promise<MailState>;
  mailDisconnect(accountId: string): Promise<MailState>;
  mailToggleAccount(accountId: string, enabled: boolean): Promise<MailState>;
  mailRunNow(): Promise<MailRunSummary>;
  mailApply(matchId: string, jobId: string, status: JobStatus): Promise<MailState>;   // confirm a pending reply (job and status chosen by the user)
  mailDismiss(matchId: string): Promise<MailState>;
  mailUndo(matchId: string): Promise<MailState>;                    // puts back the status a reply changed automatically
  mailOpen(matchId: string): Promise<void>;                         // opens the message in Outlook on the web
  onMail(cb: (state: MailState) => void): () => void;
  // CV express (recruiting events)
  expressSaveSettings(patch: ExpressSettingsPatch): Promise<ExpressState>;
  expressRunNow(): Promise<ExpressState>;                           // checks the mailboxes for requests now
  expressRetry(requestId: string): Promise<ExpressState>;
  expressSendNow(requestId: string): Promise<ExpressState>;         // a request left « à vérifier »: send it as it is
  expressDismiss(requestId: string): Promise<ExpressState>;
  onExpress(cb: (state: ExpressState) => void): () => void;
  deleteJob(id: string): Promise<void>;
  evaluate(id: string): Promise<Job>;
  generate(id: string, lang: 'fr' | 'en', options?: GenerateOptions): Promise<Job>;
  prepareInterview(id: string, lang: 'fr' | 'en', notes: string): Promise<Job>;
  askJob(id: string, question: string, options: { web: boolean }): Promise<Job>;   // « Questions » tab: one answer, appended to job.chat
  cancelAsk(id: string): Promise<void>;
  cancel(id: string): Promise<void>;
  getProfile(): Promise<ProfileInfo>;
  checkEnv(): Promise<EnvCheck>;
  loginClaude(): Promise<void>;        // opens Terminal.app on `claude auth login` (the user authorises in the browser and pastes the code)
  openPath(p: string): Promise<void>;
  revealPath(p: string): Promise<void>;
  openInObsidian(p: string): Promise<void>;
  pickFolder(current: string): Promise<string | null>;
  pickFile(current: string): Promise<string | null>;
  onProgress(cb: (e: ProgressEvent) => void): () => void;
  onMenu(cb: (command: string) => void): () => void;
  // « Postuler avec Claude »
  applyStart(jobId: string): Promise<ApplySession>;          // opens the browser window on the posting and starts Claude
  applyContinue(jobId: string, message: string): Promise<ApplySession>;   // candidate signed in / answered: Claude resumes
  applyStop(jobId: string): Promise<ApplySession | null>;    // ends Claude's run (the window stays open)
  applyMarkSent(jobId: string): Promise<Job>;                // the candidate submitted: status « Envoyée », run ended
  applyShowWindow(jobId: string): Promise<void>;
  applyGetSessions(): Promise<ApplySession[]>;
  onApply(cb: (sessions: ApplySession[]) => void): () => void;
  // Souffleur
  souffleurAvailable(): Promise<boolean>;                    // an app handles souffleur:// on this Mac
  openSouffleur(action: SouffleurAction, jobId: string): Promise<SouffleurOpenResult>;   // the only way ApplyDesk opens souffleur:
  souffleurCalls(jobId: string): Promise<SouffleurCall[]>;   // calls of this job, most recent first (read-only)
}
