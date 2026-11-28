import type { AppState, ApplyDeskApi, ApplySession, ExpressState, Job, MailState, ProfileSource, ProgressEvent, Settings, WatchFinding, WatchSite, WatchState } from '@shared/types';
import { SAMPLE_EVALUATION, SAMPLE_GENERATION, SAMPLE_INTERVIEW, sampleJob } from './fixture';

/** Browser-only stand-in for the Electron bridge, used to design the UI outside Electron. */
export function createMockApi(): ApplyDeskApi {
  const listeners = new Set<(e: ProgressEvent) => void>();
  const settings: Settings = {
    vault_path: '/Users/exemple/Documents/Obsidian',
    profile_path: '/Users/exemple/Documents/Obsidian/Profil.md',
    strategy_note_path: '/Users/exemple/Documents/Obsidian/Où postuler.md',
    vault_candidatures_path: '/Users/exemple/Documents/Obsidian/Candidatures',
    session_candidatures_path: '/Users/exemple/Documents/Candidatures',
    skill_path: '/Users/exemple/.claude/skills/candidature-ats',
    claude_path: '',
    model_eval: 'opus',
    model_gen: 'opus',
    model_chat: 'sonnet',
    model_apply: 'sonnet',
    web_search: true,
    current_job_label: 'Entreprise — Intitulé du poste, Ville',
    current_salary_keur: 38,
    current_job_notes: '',
    truth_rules: '',
    write_vault_notes: true,
    auth_mode: 'subscription',
    signature_image: '/Users/exemple/.claude/skills/candidature-ats/assets/signature.png',
    use_library: true,
    use_projects: true,
    project_folders: 'Projets',
    alert_enabled: true, alert_min_score: 65, alert_conditional: false, alert_channel: 'mail', alert_mail_to: 'candidat@exemple.fr', alert_ntfy_server: '', alert_ntfy_topic: '', alert_mail_replies: false, alert_score_only: true, trash_folders_on_close: true,
    profile_sources: [
      { id: 'doc1', kind: 'document', label: 'CV.pdf', path: '/Users/exemple/Documents/CV.pdf', text_path: '/profile/cv.md', chars: 6200, imported_at: new Date().toISOString(), enabled: true },
    ],
  };
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  const site = (id: string, name: string, kind: WatchSite['kind']): WatchSite => ({ id, name, url: `https://exemple.test/${id}`, kind, enabled: true, last_checked_at: day(0), last_error: null, last_count: 4, notes: '' });
  const finding = (id: string, site_id: string, title: string, company: string, extra: Partial<WatchFinding> = {}): WatchFinding => ({
    id, site_id, url: `https://exemple.test/${site_id}/${id}`, title, company, location: 'Ville A', posted_at: day(-2), first_seen_at: day(-1), snippet: 'Offre fictive pour la maquette.',
    decision: 'match', decision_reason: 'Correspond à la recherche', fit: 70, match_basis: 'les_deux', status: 'new', job_id: null, score: null, error: null, ...extra,
  });
  const watch: WatchState = {
    sites: [site('site-a', 'Site A', 'rss'), site('site-b', 'Site B', 'generic'), site('site-c', 'Portail public C', 'generic'), { ...site('site-d', 'Agenda emploi D', 'generic'), events: true }],
    criteria: { description: '', keywords_include: [], keywords_exclude: [], locations: [], min_score: 65, auto_evaluate: false, precheck_min: 60, auto_generate: false, generate_lang: 'auto', with_email: false, schedule_mode: 'times', schedule_hours: [8, 10, 12, 14, 16, 18, 20], interval_hours: 6, max_auto_per_day: 5, reminder_days: [7, 2] },
    findings: [
      finding('f1', 'site-a', 'Consultant(e) automatisation', 'Exemple Conseil', { fit: 82 }),
      finding('f2', 'site-a', 'Chef de projet data', 'Fabrikam', { fit: 64, status: 'evaluated', score: 71, job_id: 'sample' }),
      finding('f3', 'site-b', 'Analyste fonctionnel', 'Contoso', { decision: 'no_match', fit: 35, decision_reason: 'Hors cible' }),
      finding('f4', 'site-c', 'Concours administrateur (AD 5)', 'Institution C', { kind: 'concours', deadline: day(5).slice(0, 10), grade: 'AD 5', fit: 68 }),
      finding('f5', 'site-c', 'Chargé(e) de mission numérique', 'Administration C', { kind: 'offre', deadline: day(20).slice(0, 10), decision: 'unknown', fit: null }),
      finding('f7', 'site-d', 'Journée de recrutement conseil & tech', 'Exemple Conseil', { kind: 'evenement', event_date: day(12).slice(0, 10), deadline: day(4).slice(0, 10), event_format: 'présentiel, centre des congrès', summary: 'Entretiens sur place avec une dizaine de cabinets de conseil ; profils juniors et confirmés ; inscription et CV à envoyer à l’avance.', fit: 74 }),
      finding('f6', 'site-b', 'Product Owner', 'Litware', { status: 'ignored', fit: 55, score: 48 }),
    ],
    last_run_at: new Date().toISOString(),
    running: false,
    auto_today: { date: new Date().toISOString().slice(0, 10), count: 1 },
    log: ['Site B : vérification anti-robot, à ouvrir manuellement'],
  };
  const watchListeners = new Set<(s: WatchState) => void>();
  const jobs: Job[] = [sampleJob(), ...demoJobs()];
  jobs.push({ ...jobs[jobs.length - 1], id: 'express-demo', company: 'Exemple Conseil', title: 'Consultant(e)', status: 'envoye', origin: 'express', evaluations: [] });
  const mail: MailState = demoMail(jobs);
  const applySessions = new Map<string, ApplySession>();
  const applyListeners = new Set<(s: ApplySession[]) => void>();
  const pushApply = () => applyListeners.forEach((l) => l(Array.from(applySessions.values()).map((x) => ({ ...x }))));
  const mailListeners = new Set<(s: MailState) => void>();
  const pushMail = () => {
    const copy = { ...mail, accounts: [...mail.accounts], matches: [...mail.matches] };
    mailListeners.forEach((l) => l(copy));
    return copy;
  };
  const express: ExpressState = {
    enabled: true, enabled_at: day(-1), interval_minutes: 2, trigger_senders: [], send_from: '', auto_send: true, attach_letter: false, confirm_to_self: true,
    icloud_dir: '/Users/exemple/Library/Mobile Documents/com~apple~CloudDocs/ApplyDesk/CV express', lang: 'en', model: '', max_per_day: 15,
    today: { date: day(0).slice(0, 10), count: 2 }, seen_ids: [], last_check_at: day(0), running: false, log: ['CV envoyé à recrutement@exemple-conseil.test (Exemple Conseil)'],
    requests: [
      { id: 'x1', received_at: day(0), account_address: 'candidat@outlook.test', from_address: 'candidat@outlook.test', subject: 'CV', raw: 'Mail du recruteur : recrutement@exemple-conseil.test\nType de poste : Consultant', recruiter_email: 'recrutement@exemple-conseil.test', recruiter_name: '', company: 'Exemple Conseil', company_basis: 'domaine exemple-conseil.test', title: 'Consultant(e)', event: 'Salon de l’emploi', lang: 'en', job_id: 'sample', state: 'envoye', step: 'Envoyé à recrutement@exemple-conseil.test', sent_at: day(0), icloud_dir: '/icloud/CV express/Exemple', cost_usd: 1.8, error: null },
      { id: 'x2', received_at: day(0), account_address: 'candidat@outlook.test', from_address: 'candidat@outlook.test', subject: 'CV express', raw: 'Type de poste : Data analyst\nEntreprise : Fabrikam', recruiter_email: '', recruiter_name: '', company: 'Fabrikam', company_basis: 'indiquée dans le mémo', title: 'Data Analyst', event: '', lang: 'fr', job_id: null, state: 'en_cours', step: 'Génération du CV…', sent_at: null, icloud_dir: null, cost_usd: null, error: null },
    ],
  };
  const expressListeners = new Set<(s: ExpressState) => void>();
  const pushExpress = () => {
    const copy = { ...express, requests: [...express.requests] };
    expressListeners.forEach((l) => l(copy));
    return copy;
  };
  const emit = (e: ProgressEvent) => listeners.forEach((l) => l(e));
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const find = (id: string) => {
    const j = jobs.find((x) => x.id === id);
    if (!j) throw new Error('Annonce introuvable');
    return j;
  };

  return {
    async getState(): Promise<AppState> {
      return { settings, jobs, watch, mail, express };
    },
    async testAlert() {},
    async saveSettings(s) {
      Object.assign(settings, s);
      return settings;
    },
    async createJob(input) {
      const now = new Date().toISOString();
      const job: Job = {
        id: Math.random().toString(36).slice(2),
        created_at: now,
        updated_at: now,
        status: 'nouveau',
        title: input.title ?? '',
        company: input.company ?? '',
        source_url: input.source_url ?? '',
        posting: input.posting,
        notes: '',
        evaluations: [],
        generations: [],
        reading_selected: [],
        projects_selected: [],
        interviews: [],
        answers: [],
      };
      jobs.unshift(job);
      return job;
    },
    async importJobUrl(id, url) {
      const j = find(id);
      Object.assign(j, { source_url: url, posting: `Annonce fictive lue depuis ${url}\n\n` + 'Missions et profil recherchés. '.repeat(40), title: j.title || 'Poste importé', updated_at: new Date().toISOString() });
      return j;
    },
    async updateJob(id, patch) {
      const j = find(id);
      const now = new Date().toISOString();
      if (patch.status && patch.status !== j.status) j.status_history = [...(j.status_history ?? []), { status: patch.status, at: now }];
      Object.assign(j, patch, { updated_at: now });
      return j;
    },
    async deleteJob(id) {
      const i = jobs.findIndex((j) => j.id === id);
      if (i >= 0) jobs.splice(i, 1);
    },
    async evaluate(id) {
      const steps = ['Lecture de la fiche profil et de l’annonce…', 'Recherche web : salaires du poste', 'Analyse des exigences…', 'Mise en forme du résultat'];
      for (const s of steps) {
        emit({ type: 'status', jobId: id, task: 'evaluate', message: s });
        await sleep(700);
      }
      const j = find(id);
      j.title = SAMPLE_EVALUATION.meta.title;
      j.company = SAMPLE_EVALUATION.meta.company;
      j.evaluations.unshift({
        id: Math.random().toString(36).slice(2),
        created_at: new Date().toISOString(),
        model: settings.model_eval,
        web_search: settings.web_search,
        duration_ms: 2800,
        cost_usd: 1.2,
        profile_mtime: new Date().toISOString(),
        evaluation: SAMPLE_EVALUATION,
        derived: { overall: 73, must_coverage: 81, nice_coverage: 38, keyword_coverage: 69 },
        vault_note_path: null,
      });
      if (j.status === 'nouveau') j.status = 'evalue';
      emit({ type: 'done', jobId: id, task: 'evaluate' });
      return j;
    },
    async generate(id, lang, options) {
      const steps = ['Chargement du skill candidature-ats', 'Lecture de job.json', 'Lecture de Profil.md', 'Écriture de spec.json', 'Construction du CV et de la lettre (.docx, .pdf)', 'Vérification des mots-clés ATS', 'Copie des fichiers dans les deux dossiers', 'Mise en forme du résultat'];
      for (const s of steps) {
        emit({ type: 'status', jobId: id, task: 'generate', message: s });
        await sleep(600);
      }
      const j = find(id);
      j.generations.unshift({ id: Math.random().toString(36).slice(2), created_at: new Date().toISOString(), lang, model: settings.model_gen, duration_ms: 4800, cost_usd: 2.9, result: { ...SAMPLE_GENERATION, lang, cover_email: options?.cover_email?.wanted ? { ...SAMPLE_GENERATION.cover_email!, lang: options.cover_email.lang } : null }, error: null, log: steps });
      if (j.status === 'nouveau' || j.status === 'evalue') j.status = 'genere';
      emit({ type: 'done', jobId: id, task: 'generate' });
      return j;
    },
    async prepareInterview(id, lang, notes) {
      for (const s of ['Lecture de la fiche et de l’évaluation…', 'Rédaction de la trame…', 'Mise en forme du résultat']) {
        emit({ type: 'status', jobId: id, task: 'interview', message: s });
        await sleep(600);
      }
      const j = find(id);
      j.interviews.unshift({ id: Math.random().toString(36).slice(2), created_at: new Date().toISOString(), lang, model: settings.model_eval, duration_ms: 1800, cost_usd: 0.8, notes, prep: SAMPLE_INTERVIEW, vault_note_path: null });
      emit({ type: 'done', jobId: id, task: 'interview' });
      return j;
    },
    async askJob(id, question, options) {
      const j = find(id);
      const now = new Date().toISOString();
      emit({ type: 'status', jobId: id, task: 'chat', message: options.web ? 'Recherche web : ' + question.slice(0, 40) : 'Réflexion…' });
      await sleep(900);
      j.chat = [
        ...(j.chat ?? []),
        { id: Math.random().toString(36).slice(2), role: 'user', text: question, created_at: now },
        { id: Math.random().toString(36).slice(2), role: 'assistant', text: '**Réponse simulée.** D’après l’annonce, le poste est rattaché à l’équipe *Transformation*.\n\n- point 1\n- point 2', created_at: now, model: 'sonnet', cost_usd: 0.04, duration_ms: 900, web: options.web, sources: ['Annonce'], followups: ['Quel est le télétravail possible ?', 'Quels écarts mettre en avant ?'] },
      ];
      emit({ type: 'done', jobId: id, task: 'chat' });
      return j;
    },
    async cancelAsk() {},
    async cancel() {},
    async getProfileComposite() {
      return { text: '# Profil (aperçu simulé)\n\nCandidat Exemple — Intitulé du poste…', sources: settings.profile_sources, composite_path: '/profile/Profil composite.md', has_obsidian: true };
    },
    async importProfileDocument() {
      const src: ProfileSource = { id: Math.random().toString(36).slice(2), kind: 'document', label: 'Document importé.docx', path: '/tmp/doc.docx', text_path: '/profile/doc.md', chars: 3100, imported_at: new Date().toISOString(), enabled: true };
      settings.profile_sources.push(src);
      return src;
    },
    async removeProfileSource(id) {
      settings.profile_sources = settings.profile_sources.filter((s) => s.id !== id);
      return settings;
    },
    async toggleProfileSource(id, enabled) {
      settings.profile_sources = settings.profile_sources.map((s) => (s.id === id ? { ...s, enabled } : s));
      return settings;
    },
    async askProfileQuestions() {
      await sleep(900);
      return [
        { id: 'q1', topic: 'experience', question: 'Quelle est votre expérience la plus proche de ce poste (employeur, dates, périmètre, résultat chiffré) ?', why: 'Le CV doit s’ouvrir sur une preuve directement liée à l’annonce.', placeholder: 'Ex. : Entreprise X, 2024-2025, application nationale, 150+ utilisateurs, 100 % d’adoption' },
        { id: 'q2', topic: 'competences', question: 'Quels outils de l’annonce pratiquez-vous réellement, et à quel niveau ?', why: 'Pour ne reprendre que les mots-clés vrais.', placeholder: 'Ex. : Power Automate avancé, Copilot Studio notions' },
        { id: 'q3', topic: 'logistique', question: 'Préavis actuel et date de disponibilité ?', why: 'Souvent demandé dans la lettre ou le formulaire.', placeholder: 'Ex. : 3 mois, négociable' },
      ];
    },
    async saveQuestionnaire(answers) {
      const src: ProfileSource = { id: 'questionnaire', kind: 'questionnaire', label: `Questionnaire (${answers.length} réponses)`, path: '/profile/Questionnaire.md', text_path: '/profile/Questionnaire.md', chars: answers.reduce((a, x) => a + x.answer.length, 0), imported_at: new Date().toISOString(), enabled: true };
      settings.profile_sources = [...settings.profile_sources.filter((s) => s.kind !== 'questionnaire'), src];
      return src;
    },
    async mailSaveSettings(patch) {
      Object.assign(mail, patch);
      return pushMail();
    },
    async mailConnect() {
      await sleep(800);
      const a = { id: 'acc' + (mail.accounts.length + 1), address: `candidat.${mail.accounts.length + 1}@outlook.com`, name: 'Candidat Exemple', enabled: true, connected_at: new Date().toISOString(), last_checked_at: null, last_error: null, last_count: 0, watermarks: {}, seen_ids: [] };
      mail.accounts.push(a);
      pushMail();
      return a;
    },
    async mailListAppleAccounts() {
      await sleep(500);
      return [{ name: 'Outlook', addresses: ['candidat.3@outlook.com'], enabled: true }, { name: 'iCloud', addresses: ['candidat@icloud.com'], enabled: true }];
    },
    async mailAddAppleAccount(name) {
      mail.accounts.push({ id: 'applemail:' + name, provider: 'apple_mail', apple_account: name, address: name === 'Outlook' ? 'candidat.3@outlook.com' : 'candidat@icloud.com', name, enabled: true, connected_at: new Date().toISOString(), last_checked_at: null, last_error: null, last_count: 0, watermarks: {}, seen_ids: [] });
      return pushMail();
    },
    async mailDisconnect(id) {
      mail.accounts = mail.accounts.filter((a) => a.id !== id);
      return pushMail();
    },
    async mailToggleAccount(id, enabled) {
      mail.accounts = mail.accounts.map((a) => (a.id === id ? { ...a, enabled } : a));
      return pushMail();
    },
    async mailRunNow() {
      mail.running = true;
      pushMail();
      await sleep(1200);
      mail.running = false;
      mail.last_run_at = new Date().toISOString();
      mail.log = ['Vérification simulée : 2 boîtes, 84 messages lus, 1 retenu, 0 réponse.', ...mail.log];
      pushMail();
      return { accounts: mail.accounts.length, scanned: 84, candidates: 1, related: 0, applied: 0, pending: 0, errors: [] };
    },
    async mailApply(matchId, jobId, status) {
      const j = find(jobId);
      mail.matches = mail.matches.map((m) => (m.id === matchId ? { ...m, job_id: jobId, previous_status: j.status, proposed_status: status, state: 'applied', applied_at: new Date().toISOString() } : m));
      j.status = status;
      return pushMail();
    },
    async mailDismiss(matchId) {
      mail.matches = mail.matches.map((m) => (m.id === matchId ? { ...m, state: 'dismissed' } : m));
      return pushMail();
    },
    async mailUndo(matchId) {
      mail.matches = mail.matches.map((m) => (m.id === matchId ? { ...m, state: 'pending', applied_at: null } : m));
      return pushMail();
    },
    async mailOpen() {},
    async applyStart(jobId) {
      const j = find(jobId);
      const sess: ApplySession = {
        job_id: jobId, phase: 'working', report: null, message: '', url: j.source_url || 'https://example.com/jobs/apply',
        steps: ['Lecture du formulaire'], filled: [], missing: [], consents: [], uploaded: [],
        files: [{ key: 'cv_pdf', label: 'CV (PDF) — CV_Candidat.pdf', path: '/tmp/CV_Candidat.pdf' }, { key: 'letter_pdf', label: 'Lettre de motivation (PDF) — Lettre_Candidat.pdf', path: '/tmp/Lettre_Candidat.pdf' }],
        window_open: true, cost_usd: null, started_at: new Date().toISOString(), error: null,
      };
      applySessions.set(jobId, sess);
      pushApply();
      setTimeout(() => {
        Object.assign(sess, { phase: 'waiting_user', report: 'login_required', message: 'Le site demande un compte candidat. Connecte-toi (ou crée ton compte) dans la fenêtre, puis clique sur Continuer.', steps: [...sess.steps, 'Clic', 'Lecture du formulaire'], cost_usd: 0.12 });
        pushApply();
      }, 1200);
      return sess;
    },
    async applyContinue(jobId, message) {
      const sess = applySessions.get(jobId)!;
      Object.assign(sess, { phase: 'working', steps: [...sess.steps, 'Lecture du formulaire', 'Saisie : Dupont', 'Dépôt du fichier cv_pdf'] });
      pushApply();
      setTimeout(() => {
        Object.assign(sess, {
          phase: 'waiting_user', report: message ? 'ready_to_submit' : 'needs_input',
          message: message ? 'Tout est rempli et les deux PDF sont déposés. Relis la page, coche les consentements puis clique toi-même sur « Envoyer ma candidature ».' : 'Il me manque deux réponses pour finir la dernière page.',
          filled: [{ field: 'Nom', value: 'Dupont' }, { field: 'Prénom', value: 'Camille' }, { field: 'E-mail', value: 'camille.dupont@example.com' }, { field: 'Poste actuel', value: 'Consultante data' }],
          missing: message ? [] : [{ question: 'Prétentions salariales annuelles brutes', note: 'Champ obligatoire, en euros' }, { question: 'Date de disponibilité', note: '' }],
          consents: ['J’accepte la politique de confidentialité', 'Recevoir les alertes emploi (facultatif, laissée décochée)'],
          uploaded: ['CV_Candidat.pdf', 'Lettre_Candidat.pdf'], cost_usd: 0.41,
        });
        pushApply();
      }, 1500);
      return sess;
    },
    async applyStop(jobId) {
      const sess = applySessions.get(jobId) ?? null;
      if (sess) { sess.phase = 'ended'; pushApply(); }
      return sess;
    },
    async applyMarkSent(jobId) {
      const sess = applySessions.get(jobId);
      if (sess) { sess.phase = 'ended'; pushApply(); }
      const j = find(jobId);
      j.status = 'envoye';
      return { ...j };
    },
    async applyShowWindow() {},
    async applyGetSessions() {
      return Array.from(applySessions.values());
    },
    onApply(cb) {
      applyListeners.add(cb);
      return () => applyListeners.delete(cb);
    },
    async expressSaveSettings(patch) {
      Object.assign(express, patch);
      return pushExpress();
    },
    async expressRunNow() {
      express.last_check_at = new Date().toISOString();
      return pushExpress();
    },
    async expressRetry(id) {
      express.requests = express.requests.map((r) => (r.id === id ? { ...r, state: 'en_attente', error: null } : r));
      return pushExpress();
    },
    async expressSendNow(id) {
      express.requests = express.requests.map((r) => (r.id === id ? { ...r, state: 'envoye', sent_at: new Date().toISOString() } : r));
      return pushExpress();
    },
    async expressDismiss(id) {
      express.requests = express.requests.filter((r) => r.id !== id);
      return pushExpress();
    },
    onExpress(cb) {
      expressListeners.add(cb);
      return () => expressListeners.delete(cb);
    },
    onMail(cb) {
      mailListeners.add(cb);
      return () => mailListeners.delete(cb);
    },
    async watchSaveSites(sites) {
      watch.sites = sites;
      return { ...watch };
    },
    async watchSaveCriteria(criteria) {
      watch.criteria = criteria;
      return { ...watch };
    },
    async watchRunNow() {
      watch.log = ['Vérification simulée : rien de nouveau.', ...watch.log].slice(0, 20);
      watch.last_run_at = new Date().toISOString();
      watchListeners.forEach((l) => l(watch));
      return { checked: 3, new_items: 0, matches: 0, evaluated: 0, generated: 0, errors: [] };
    },
    async watchSetFindingStatus(id, status) {
      watch.findings = watch.findings.map((f) => (f.id === id ? { ...f, status } : f));
      return watch;
    },
    async watchCreateJob(findingId) {
      const f = watch.findings.find((x) => x.id === findingId)!;
      const job = await this.createJob({ posting: `${f.title}\n\n${f.snippet}`, source_url: f.url, title: f.title, company: f.company });
      await new Promise((r) => setTimeout(r, 600));
      watch.findings = watch.findings.map((x) => (x.id === findingId ? { ...x, job_id: job.id } : x));
      watchListeners.forEach((l) => l({ ...watch }));
      return job;
    },
    async watchOpenSite() {},
    onWatch(cb) {
      watchListeners.add(cb);
      return () => watchListeners.delete(cb);
    },
    async syncProfile() {
      return { profile: { path: settings.profile_path, exists: true, mtime: new Date().toISOString(), size: 50000, content: '' }, added: 0, updated: 0, removed: 0 };
    },
    async getProfile() {
      return { path: settings.profile_path, exists: true, mtime: new Date().toISOString(), size: 49492, content: '# Profil\n\n> Aperçu indisponible dans le mode navigateur.\n\n| Champ | Info |\n|---|---|\n| Nom | Candidat Exemple |' };
    },
    async checkEnv() {
      return {
        claude: { path: '/usr/local/bin/claude', version: '2.1.241 (Claude Code)', ok: true },
        auth: { mode: 'subscription' as const, logged_in: false, method: 'none', detail: 'non connecté : clique « Se connecter à Claude »' },
        python: { path: '/usr/bin/python3', ok: true, docx: true },
        soffice: { path: '/usr/local/bin/soffice', ok: true },
        vault: true,
        profile: true,
        skill: true,
        session_folder: true,
      };
    },
    async loginClaude() {},
    async souffleurAvailable() {
      return true;
    },
    async openSouffleur() {
      return { ok: true as const };
    },
    async souffleurCalls(jobId: string) {
      const now = Date.now();
      return [
        { call_id: 'mock-2', job_id: jobId, title: 'Entretien RH', call_type: 'rh', practice: false, started_at: now - 2 * 86400000, ended_at: now - 2 * 86400000 + 2460000, duration_s: 2460, questions: 9, talk_me_pct: 54, report_path: '/tmp/Compte rendu.md', summary: 'Échange cordial avec la responsable RH : parcours, motivations et prétentions salariales. Le poste est ouvert à cause d’une création d’équipe ; deuxième entretien technique probable la semaine prochaine.', actions: ['Envoyer le mail de remerciement', 'Préparer l’étude de cas technique'] },
        { call_id: 'mock-1', job_id: jobId, title: 'Entraînement', call_type: 'technique', practice: true, started_at: now - 5 * 86400000, ended_at: null, duration_s: 900, questions: 5, talk_me_pct: 71, report_path: null, summary: '', actions: [] },
      ];
    },
    async openPath() {},
    async revealPath() {},
    async openInObsidian() {},
    async pickFolder() {
      return null;
    },
    async pickFile() {
      return null;
    },
    onMenu() {
      return () => undefined;
    },
    onProgress(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

/** Extra jobs spread over the last weeks so the dashboard has something to draw in the browser harness. */
function demoJobs(): Job[] {
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const rows: Array<[string, string, Job['status'], number, number, Array<[Job['status'], number]>]> = [
    ['Northwind Conseil', 'Digital Transformation Consultant', 'entretien', 72, 40, [['envoye', 36], ['entretien', 20]]],
    ['Contoso Advisory', 'Finance Transformation Consultant', 'refus', 64, 35, [['envoye', 33], ['refus', 18]]],
    ['Fabrikam Space', 'Product Delivery Manager', 'envoye', 58, 28, [['envoye', 25]]],
    ['Tailspin Services', 'Strategy and Transformation Analyst', 'envoye', 61, 22, [['envoye', 19]]],
    ['Administration exemple', 'Analyste chef de projet', 'envoye', 77, 9, [['envoye', 6]]],
    ['Adventure Works', 'Research Program', 'abandonne', 54, 12, [['abandonne', 10]]],
    ['Woodgrove Bank', 'Automation Lead', 'offre', 81, 45, [['envoye', 42], ['entretien', 30], ['offre', 4]]],
    ['Litware Bank', 'Low-code Developer', 'evalue', 49, 3, []],
    ['Proseware Telecom', 'Business Analyst', 'genere', 68, 2, []],
    ['Lucerne Legal', 'Process Automation Consultant', 'nouveau', 0, 1, []],
  ];
  return rows.map(([company, title, status, score, created, steps], i) => {
    const base = sampleJob();
    const ev = base.evaluations[0];
    return {
      ...base,
      id: `demo-${i}`,
      company,
      title,
      status,
      created_at: day(created),
      updated_at: day(steps.length ? steps[steps.length - 1][1] : created),
      evaluations: score ? [{ ...ev, created_at: day(created - 1), derived: { ...ev.derived, overall: score } }] : [],
      generations: ['genere', 'envoye', 'entretien', 'offre', 'refus'].includes(status) ? base.generations : [],
      status_history: [{ status: 'nouveau' as const, at: day(created) }, ...steps.map(([s, d]) => ({ status: s, at: day(d) }))],
    };
  });
}

function demoMail(jobs: Job[]): MailState {
  const now = Date.now();
  const iso = (h: number) => new Date(now - h * 3600_000).toISOString();
  const base = { account_id: 'acc1', account_address: 'candidat.1@outlook.com', web_link: '', attachments: [], previous_status: null, applied_at: null, interview_at: null, action_needed: '', company: '', title: '' };
  return {
    client_id: '00000000-0000-0000-0000-000000000000',
    tenant: 'consumers',
    enabled: true,
    interval_minutes: 30,
    lookback_days: 60,
    auto_apply: true,
    min_confidence: 80,
    read_pdf: true,
    accounts: [
      { id: 'acc1', address: 'candidat.1@outlook.com', name: 'Candidat Exemple', enabled: true, connected_at: iso(72), last_checked_at: iso(0.3), last_error: null, last_count: 41, watermarks: {}, seen_ids: [] },
      { id: 'acc2', address: 'candidat.2@live.fr', name: 'Candidat Exemple', enabled: true, connected_at: iso(70), last_checked_at: iso(0.3), last_error: null, last_count: 12, watermarks: {}, seen_ids: [] },
    ],
    matches: [
      { ...base, id: 'mm1', message_id: 'x1', folder: 'inbox', from_address: 'noreply@myworkday.com', from_name: 'Exemple Conseil Recrutement', subject: 'Invitation à un entretien — Consultant Data', received_at: iso(3), preview: 'Bonjour, suite à votre candidature nous souhaitons vous rencontrer…', job_id: jobs[0]?.id ?? null, company: 'Exemple Conseil', title: 'Consultant Senior Data', kind: 'entretien', confidence: 93, summary: 'Invitation à un entretien en visio avec la responsable data, deux créneaux proposés la semaine prochaine.', interview_at: new Date(now + 5 * 86400_000).toISOString().slice(0, 16), action_needed: 'Confirmer un des deux créneaux proposés.', proposed_status: 'entretien', previous_status: 'envoye', state: 'applied', reason: 'Employeur et poste explicites.', created_at: iso(2.9), applied_at: iso(2.9) },
      { ...base, id: 'mm2', message_id: 'x2', folder: 'junkemail', account_id: 'acc2', account_address: 'candidat.2@live.fr', from_address: 'recrutement@administration.example', from_name: 'Service du recrutement', subject: 'Votre candidature', received_at: iso(26), preview: 'Veuillez trouver ci-joint notre réponse.', attachments: [{ name: 'Reponse-candidature.pdf', path: null, text_chars: 1840 }], job_id: null, company: 'Administration Exemple', title: 'Analyste', kind: 'refus', confidence: 76, summary: 'Courrier joint : la candidature au poste d’analyste n’est pas retenue.', proposed_status: 'refus', state: 'pending', reason: 'Candidature non identifiée : choisis-la.', created_at: iso(25) },
      { ...base, id: 'mm3', message_id: 'x3', folder: 'inbox', from_address: 'careers@exemple-finance.example', from_name: 'Exemple Finance Careers', subject: 'Application received', received_at: iso(50), preview: 'Thank you for your application…', job_id: jobs[1]?.id ?? null, company: 'Exemple Finance', title: 'Business Analyst', kind: 'accuse_reception', confidence: 95, summary: 'Accusé de réception automatique de la candidature.', proposed_status: 'envoye', state: 'info', reason: 'Le statut était déjà « Envoyée ».', created_at: iso(49) },
    ],
    last_run_at: iso(0.3),
    running: false,
    log: ['10/11 09:30 · 2 boîte(s), 53 message(s) lus, 3 retenu(s) par le filtre, 3 réponse(s) de recruteur, 1 statut(s) mis à jour, 1 à confirmer.'],
  };
}
