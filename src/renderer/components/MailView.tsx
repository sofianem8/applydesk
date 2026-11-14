import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronDown, ChevronRight, ExternalLink, FileText, Inbox, LogIn, Mail, RefreshCw, ShieldAlert, SlidersHorizontal, Trash2, Undo2, X, Zap } from 'lucide-react';
import type { AppleMailAccount, ExpressState, Job, JobStatus, MailMatch, MailRunSummary, MailSettingsPatch, MailState } from '@shared/types';
import { JOB_STATUS_LABELS, MAIL_KIND_LABELS } from '@shared/types';
import { api } from '../api';
import { Callout, Card, formatDateTime } from './ui';
import { ExpressCard } from './ExpressCard';

const STATUS_CHOICES: JobStatus[] = ['envoye', 'entretien', 'offre', 'refus', 'abandonne'];
const KIND_CHIP: Record<MailMatch['kind'], string> = { accuse_reception: '', refus: 'bad', entretien: 'ok', demande_info: 'warn', offre: 'ok', autre: '' };

function summaryText(s: MailRunSummary): string {
  const parts = [`${s.scanned} message(s) lus`, `${s.candidates} retenu(s) par le filtre`, `${s.related} réponse(s) de recruteur`];
  if (s.applied) parts.push(`${s.applied} statut(s) mis à jour`);
  if (s.pending) parts.push(`${s.pending} à confirmer`);
  if (s.errors.length) parts.push(`${s.errors.length} erreur(s)`);
  return parts.join(', ') + '.';
}

function jobLabel(j: Job): string {
  return `${j.company || 'Entreprise ?'} — ${j.title || 'Annonce sans titre'}`;
}

function interviewLabel(v: string): string {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return v.length > 10 ? d.toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
}

function MatchHeader({ m, job, onOpenJob }: { m: MailMatch; job?: Job; onOpenJob: (id: string) => void }) {
  return (
    <>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <span className={`chip ${KIND_CHIP[m.kind]}`}>{MAIL_KIND_LABELS[m.kind]}</span>
        {m.folder === 'junkemail' && (
          <span className="chip warn" title="Ce message était dans le dossier Courrier indésirable">
            <ShieldAlert size={12} /> Indésirables
          </span>
        )}
        <span className="chip" title={`Confiance du classement : ${m.confidence} %`}>{m.confidence} %</span>
        <strong style={{ minWidth: 0 }}>{m.subject || '(sans objet)'}</strong>
      </div>
      <div className="muted small" style={{ marginTop: 3 }}>
        {m.from_name ? `${m.from_name} · ` : ''}
        {m.from_address} · {formatDateTime(m.received_at)} · {m.account_address}
        {job && (
          <>
            {' · '}
            <button className="btn sm ghost" style={{ padding: '0 4px', height: 'auto' }} onClick={() => onOpenJob(job.id)} title="Ouvrir l’annonce">
              {jobLabel(job)}
            </button>
          </>
        )}
      </div>
      {m.summary && <p style={{ margin: '6px 0 0' }}>{m.summary}</p>}
      {(m.interview_at || m.action_needed) && (
        <p className="small" style={{ margin: '4px 0 0' }}>
          {m.interview_at && <strong>Entretien : {interviewLabel(m.interview_at)}. </strong>}
          {m.action_needed && <>À faire : {m.action_needed}</>}
        </p>
      )}
      {m.attachments.length > 0 && (
        <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
          {m.attachments.map((a) => (
            <button key={a.name} className="btn sm" disabled={!a.path} onClick={() => a.path && void api.openPath(a.path)} title={a.text_chars ? `${a.text_chars} caractères lus` : 'Texte illisible (PDF scanné ?)'}>
              <FileText size={12} /> {a.name}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function PendingRow({ m, jobs, onApply, onDismiss, onOpenJob }: { m: MailMatch; jobs: Job[]; onApply: (jobId: string, status: JobStatus) => void; onDismiss: () => void; onOpenJob: (id: string) => void }) {
  const [jobId, setJobId] = useState(m.job_id ?? '');
  const [status, setStatus] = useState<JobStatus>(m.proposed_status ?? 'envoye');
  const job = jobs.find((j) => j.id === m.job_id);
  return (
    <div style={{ padding: '12px 0', borderTop: '1px solid var(--border)' }}>
      <MatchHeader m={m} job={job} onOpenJob={onOpenJob} />
      {m.reason && <p className="muted small" style={{ margin: '4px 0 0' }}>{m.reason}</p>}
      <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        <select className="status-select" value={jobId} onChange={(e) => setJobId(e.target.value)} style={{ maxWidth: 360 }}>
          <option value="">Choisir la candidature…</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {jobLabel(j)} ({JOB_STATUS_LABELS[j.status]})
            </option>
          ))}
        </select>
        <ArrowRight size={13} className="muted" />
        <select className="status-select" value={status} onChange={(e) => setStatus(e.target.value as JobStatus)}>
          {STATUS_CHOICES.map((s) => (
            <option key={s} value={s}>
              {JOB_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <button className="btn sm primary" disabled={!jobId} onClick={() => onApply(jobId, status)}>
          <Check size={12} /> Appliquer
        </button>
        <button className="btn sm ghost" onClick={onDismiss} title="Ne pas en tenir compte">
          <X size={12} /> Ignorer
        </button>
        {m.web_link && (
          <button className="btn sm ghost" onClick={() => void api.mailOpen(m.id)} title="Ouvrir le message dans Outlook sur le web">
            <ExternalLink size={12} /> Outlook
          </button>
        )}
      </div>
    </div>
  );
}

function DoneRow({ m, job, onUndo, onDismiss, onOpenJob }: { m: MailMatch; job?: Job; onUndo: () => void; onDismiss: () => void; onOpenJob: (id: string) => void }) {
  return (
    <div style={{ padding: '12px 0', borderTop: '1px solid var(--border)' }}>
      <MatchHeader m={m} job={job} onOpenJob={onOpenJob} />
      <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
        {m.state === 'applied' && m.previous_status && m.proposed_status ? (
          <span className="small">
            Statut : {JOB_STATUS_LABELS[m.previous_status]} <ArrowRight size={11} style={{ verticalAlign: -1 }} /> <strong>{JOB_STATUS_LABELS[m.proposed_status]}</strong>
            {m.applied_at ? <span className="muted"> · {formatDateTime(m.applied_at)}</span> : null}
          </span>
        ) : (
          <span className="muted small">Statut inchangé{m.reason ? ` · ${m.reason}` : ''}</span>
        )}
        <span className="spacer" />
        {m.state === 'applied' && (
          <button className="btn sm ghost" onClick={onUndo} title="Remettre le statut d’avant">
            <Undo2 size={12} /> Annuler
          </button>
        )}
        {m.state === 'info' && (
          <button className="btn sm ghost" onClick={onDismiss} title="Retirer de la liste">
            <X size={12} />
          </button>
        )}
        {m.web_link && (
          <button className="btn sm ghost" onClick={() => void api.mailOpen(m.id)} title="Ouvrir le message dans Outlook sur le web">
            <ExternalLink size={12} /> Outlook
          </button>
        )}
      </div>
    </div>
  );
}

/** A number input that saves when it loses focus (or on Enter), so the bounds applied by main never fight the typing. */
function NumberField({ value, min, max, width, onCommit }: { value: number; min: number; max: number; width: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Number(draft);
    if (!Number.isFinite(n) || draft.trim() === '') setDraft(String(value));
    else if (n !== value) onCommit(Math.max(min, Math.min(max, Math.round(n))));
  };
  return <input type="number" min={min} max={max} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} style={{ width }} />;
}

function SetupGuide() {
  return (
    <ol className="small" style={{ margin: '6px 0 0', paddingLeft: 18, lineHeight: 1.6 }}>
      <li>
        Ouvre <strong>entra.microsoft.com</strong> (ou portal.azure.com) → Applications → <strong>Inscriptions d’applications</strong> → Nouvelle inscription.
      </li>
      <li>
        Nom : <em>ApplyDesk</em>. Types de comptes : <strong>« Comptes dans un annuaire organisationnel et comptes Microsoft personnels »</strong>.
      </li>
      <li>
        URI de redirection : plateforme <strong>« Client public/natif (mobile et bureau) »</strong>, valeur <code>http://localhost</code>. Enregistre.
      </li>
      <li>
        Copie l’<strong>ID d’application (client)</strong> affiché sur la page de l’application et colle-le ci-dessous. Aucune autorisation ni secret à ajouter : la lecture des e-mails est demandée à la connexion.
      </li>
      <li>Clique sur « Connecter un compte », une fois par boîte mail (tu choisis le compte sur la page Microsoft).</li>
    </ol>
  );
}

type MailTab = 'reponses' | 'express' | 'boites';
const MAIL_TAB_KEY = 'applydesk.mail.tab';

export function MailView({ initial, express, jobs, onOpenJob, onJobsChanged }: { initial: MailState; express: ExpressState; jobs: Job[]; onOpenJob: (id: string) => void; onJobsChanged: () => void }) {
  const [state, setState] = useState<MailState>(initial);
  const [busy, setBusy] = useState<'run' | 'connect' | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [clientId, setClientId] = useState(initial.client_id);
  const [guideOpen, setGuideOpen] = useState(false);
  const [msOpen, setMsOpen] = useState(!!initial.client_id);
  const [appleAccounts, setAppleAccounts] = useState<AppleMailAccount[] | null>(null);
  const [appleBusy, setAppleBusy] = useState(false);
  const [tab, setTab] = useState<MailTab>(() => {
    try {
      const v = localStorage.getItem(MAIL_TAB_KEY) as MailTab | null;
      return v === 'express' || v === 'boites' ? v : 'reponses';
    } catch {
      return 'reponses';
    }
  });
  const pickTab = (t: MailTab) => {
    setTab(t);
    try {
      localStorage.setItem(MAIL_TAB_KEY, t);
    } catch {
      /* préférence non mémorisée */
    }
  };
  const [showDone, setShowDone] = useState(20);
  const timer = useRef<number | null>(null);
  const jobsChanged = useRef(onJobsChanged);
  jobsChanged.current = onJobsChanged;

  useEffect(() => {
    void api.getState().then((s) => setState(s.mail)).catch(() => undefined);
  }, []);
  useEffect(
    () =>
      api.onMail((s) => {
        setState((prev) => {
          const before = prev.matches.filter((m) => m.state === 'applied').length;
          if (s.matches.filter((m) => m.state === 'applied').length !== before) jobsChanged.current();
          return s;
        });
      }),
    [],
  );

  const say = useCallback((text: string, error = false) => {
    setMessage({ text, error });
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMessage(null), error ? 12000 : 8000);
  }, []);

  const guard = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      say((e as Error).message.split('\n')[0].replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true);
    }
  };

  const save = (patch: MailSettingsPatch) => guard(async () => setState(await api.mailSaveSettings(patch)));
  const run = () =>
    guard(async () => {
      setBusy('run');
      try {
        const s = await api.mailRunNow();
        say(summaryText(s), s.errors.length > 0 && s.scanned === 0);
        if (s.applied) onJobsChanged();
      } finally {
        setBusy(null);
      }
    });
  const connect = () =>
    guard(async () => {
      setBusy('connect');
      try {
        if (clientId.trim() !== state.client_id) setState(await api.mailSaveSettings({ client_id: clientId.trim() }));
        say('Page de connexion Microsoft ouverte dans le navigateur…');
        const a = await api.mailConnect();
        say(`Compte connecté : ${a.address}`);
        setGuideOpen(false);
      } finally {
        setBusy(null);
      }
    });
  const loadApple = () =>
    guard(async () => {
      setAppleBusy(true);
      try {
        setAppleAccounts(await api.mailListAppleAccounts());
      } finally {
        setAppleBusy(false);
      }
    });
  const addApple = (name: string) => guard(async () => setState(await api.mailAddAppleAccount(name)));
  const apply = (id: string, jobId: string, status: JobStatus) =>
    guard(async () => {
      setState(await api.mailApply(id, jobId, status));
      onJobsChanged();
    });
  const undo = (id: string) =>
    guard(async () => {
      setState(await api.mailUndo(id));
      onJobsChanged();
    });
  const dismiss = (id: string) => guard(async () => setState(await api.mailDismiss(id)));

  const running = busy === 'run' || state.running;
  const pending = state.matches.filter((m) => m.state === 'pending');
  const done = state.matches.filter((m) => m.state === 'applied' || m.state === 'info').sort((a, b) => (a.received_at < b.received_at ? 1 : -1));
  const usable = (a: MailState['accounts'][number]) => a.enabled && (a.provider === 'apple_mail' || !!state.client_id);
  const activeAccounts = state.accounts.filter(usable).length;
  const ready = activeAccounts > 0;
  const sortedJobs = [...jobs].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));

  const addedApple = new Set(state.accounts.filter((a) => a.provider === 'apple_mail').map((a) => a.apple_account));
  const accountsCard = (
    <Card title="Boîtes mail surveillées" icon={<Inbox size={15} />} hint="Lecture seule : rien n’est envoyé, déplacé ni supprimé">
      <div className="field">
        <label>Depuis l’app Mail du Mac</label>
        <span className="help">Ajoute d’abord tes comptes dans Mail (Mail → Réglages → Comptes, type « Microsoft Exchange » ou « Outlook.com »). ApplyDesk lit leur boîte de réception et leur courrier indésirable ; Mail s’ouvre en arrière-plan si besoin, et macOS demande une fois l’autorisation de le contrôler.</span>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
          <button className="btn sm" disabled={appleBusy} onClick={() => void loadApple()}>
            {appleBusy ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <Mail size={12} />} {appleAccounts ? 'Actualiser la liste' : 'Voir les comptes de l’app Mail'}
          </button>
        </div>
        {appleAccounts && appleAccounts.length === 0 && <p className="muted small">Aucun compte dans l’app Mail pour l’instant.</p>}
        {appleAccounts?.map((a) => (
          <div key={a.name} className="row" style={{ gap: 8, padding: '4px 0' }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <strong>{a.addresses[0] ?? a.name}</strong> <span className="muted small">{a.name}{a.enabled ? '' : ' · désactivé dans Mail'}</span>
            </span>
            {addedApple.has(a.name) ? <span className="chip ok">surveillé</span> : <button className="btn sm primary" onClick={() => void addApple(a.name)}>Ajouter</button>}
          </div>
        ))}
      </div>
      <button className="btn sm ghost" style={{ alignSelf: 'flex-start', padding: '0 2px', marginTop: 10 }} onClick={() => setMsOpen((v) => !v)}>
        {msOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Connexion directe Microsoft (avancé : demande une inscription d’application dans un annuaire Microsoft Entra)
      </button>
      {msOpen && (
        <div style={{ paddingLeft: 14 }}>
      <div className="field">
        <label>ID d’application (client) Microsoft Entra</label>
        <div className="field-row">
          <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" spellCheck={false} />
          <button className="btn sm" disabled={clientId.trim() === state.client_id} onClick={() => void save({ client_id: clientId })}>
            Enregistrer
          </button>
        </div>
        <button className="btn sm ghost" style={{ alignSelf: 'flex-start', padding: '0 2px' }} onClick={() => setGuideOpen((v) => !v)}>
          {guideOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Comment obtenir cet ID
        </button>
        {guideOpen && <SetupGuide />}
      </div>
      <div className="field" style={{ marginTop: 10 }}>
        <label>Type de comptes</label>
        <select value={state.tenant} onChange={(e) => void save({ tenant: e.target.value as MailState['tenant'] })} style={{ maxWidth: 420 }}>
          <option value="consumers">Comptes personnels (outlook.com, outlook.fr, live, hotmail)</option>
          <option value="common">Personnels et professionnels (Microsoft 365)</option>
        </select>
      </div>
        <button className="btn sm" style={{ marginTop: 8 }} disabled={!clientId.trim() || busy !== null} onClick={() => void connect()}>
          {busy === 'connect' ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <LogIn size={12} />} {busy === 'connect' ? 'En attente de la connexion…' : 'Connecter un compte Microsoft'}
        </button>
        </div>
      )}

      <div style={{ marginTop: 12 }}>
        {state.accounts.length === 0 && <p className="muted small">Aucune boîte surveillée pour l’instant.</p>}
        {state.accounts.map((a) => (
          <div key={a.id} className="row" style={{ padding: '8px 0', borderTop: '1px solid var(--border)', gap: 10 }}>
            <label className="switch" title={a.enabled ? 'Compte surveillé' : 'Compte en pause'}>
              <input type="checkbox" checked={a.enabled} onChange={(e) => void guard(async () => setState(await api.mailToggleAccount(a.id, e.target.checked)))} />
            </label>
            <div style={{ minWidth: 0, flex: 1 }}>
              <strong>{a.address}</strong> <span className="chip" style={{ marginLeft: 4 }}>{a.provider === 'apple_mail' ? 'app Mail' : 'Microsoft'}</span>
              <div className={`small ${a.last_error ? '' : 'muted'}`} style={a.last_error ? { color: 'var(--red)' } : undefined}>
                {a.last_error ? a.last_error : a.last_checked_at ? `Vérifié ${formatDateTime(a.last_checked_at)} · ${a.last_count} message(s) lus (réception + indésirables)` : 'Pas encore vérifié'}
              </div>
            </div>
            {a.last_error && a.provider !== 'apple_mail' && (
              <button className="btn sm" onClick={() => void connect()} disabled={busy !== null}>
                <LogIn size={12} /> Reconnecter
              </button>
            )}
            <button className="icon-btn" title="Déconnecter ce compte (le jeton est effacé)" onClick={() => void guard(async () => setState(await api.mailDisconnect(a.id)))}>
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>

      <div style={{ marginTop: 14, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
        <label className="switch field" style={{ flexDirection: 'row' }}>
          <input type="checkbox" checked={state.enabled} onChange={(e) => void save({ enabled: e.target.checked })} />
          <span>
            Vérifier automatiquement toutes les{' '}
            <NumberField value={state.interval_minutes} min={5} max={720} width={56} onCommit={(n) => void save({ interval_minutes: n })} /> minutes{' '}
            <span className="help">(après une première vérification lancée à la main, tant que l’app est ouverte)</span>
          </span>
        </label>
        <label className="switch field" style={{ flexDirection: 'row' }}>
          <input type="checkbox" checked={state.auto_apply} onChange={(e) => void save({ auto_apply: e.target.checked })} />
          <span>
            Mettre à jour le statut tout seul quand la réponse est claire (confiance ≥{' '}
            <NumberField value={state.min_confidence} min={50} max={100} width={52} onCommit={(n) => void save({ min_confidence: n })} /> %){' '}
            <span className="help">(sinon la réponse attend dans « À confirmer » ; un statut ne recule jamais tout seul)</span>
          </span>
        </label>
        <label className="switch field" style={{ flexDirection: 'row' }}>
          <input type="checkbox" checked={state.read_pdf} onChange={(e) => void save({ read_pdf: e.target.checked })} />
          <span>
            Lire les PDF joints aux réponses <span className="help">(courriers des administrations ; une copie est gardée pour les réponses retenues)</span>
          </span>
        </label>
        <div className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <span className="small">Première vérification d’un compte : les</span>
          <NumberField value={state.lookback_days} min={1} max={365} width={60} onCommit={(n) => void save({ lookback_days: n })} />
          <span className="small">derniers jours</span>
        </div>
      </div>
    </Card>
  );

  return (
    <main className="main">
      <div className="main-drag">
        <div className="view-title">
          <Mail size={16} />
          Courrier des recruteurs
        </div>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'reponses'} className={`tab ${tab === 'reponses' ? 'active' : ''}`} onClick={() => pickTab('reponses')}>
            <Inbox size={14} /> Réponses {pending.length > 0 && <span className="tab-count">{pending.length}</span>}
          </button>
          <button role="tab" aria-selected={tab === 'express'} className={`tab ${tab === 'express' ? 'active' : ''}`} onClick={() => pickTab('express')}>
            <Zap size={14} /> CV express
          </button>
          <button role="tab" aria-selected={tab === 'boites'} className={`tab ${tab === 'boites' ? 'active' : ''}`} onClick={() => pickTab('boites')}>
            <SlidersHorizontal size={14} /> Boîtes mail
          </button>
        </div>
        <span className={`view-status ${message?.error ? 'error' : ''}`} title={message?.text}>
          {message?.text ?? ''}
        </span>
        <button className="btn sm primary" disabled={running || !ready} onClick={() => void run()} title={ready ? 'Lit les nouveaux messages, repère les réponses aux candidatures et met les statuts à jour' : 'Ajoute d’abord une boîte mail'}>
          {running ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <RefreshCw size={12} />} {running ? 'Vérification…' : 'Vérifier maintenant'}
        </button>
      </div>
      <div className="content">
        <div className="content-inner">
          <p className="view-meta">
            {state.last_run_at ? `Dernière vérification le ${formatDateTime(state.last_run_at)}` : 'Aucune vérification pour l’instant'}
            {activeAccounts ? ` · ${activeAccounts} boîte${activeAccounts > 1 ? 's' : ''} (réception et indésirables)` : ''}
            {state.enabled && state.last_run_at && ready ? ` · toutes les ${state.interval_minutes} min` : ''}
          </p>
          {tab === 'reponses' && (
            <>
              {!ready && (
                <div className="empty" style={{ height: 'auto', padding: '70px 0' }}>
                  <div className="inner">
                    <h2>Aucune boîte mail surveillée</h2>
                    <p>Indique tes adresses : ApplyDesk repère les réponses des recruteurs et met à jour le statut de tes candidatures. Lecture seule, rien n’est envoyé ni supprimé.</p>
                    <button className="btn primary" style={{ marginTop: 16 }} onClick={() => pickTab('boites')}>
                      <Inbox size={14} /> Ajouter une boîte mail
                    </button>
                  </div>
                </div>
              )}
              {ready && !state.last_run_at && (
                <Callout kind="info">
                  Lance une première vérification : elle lit les {state.lookback_days} derniers jours. Seuls les messages qui ressemblent à une réponse de recruteur sont analysés.
                </Callout>
              )}
              {ready && (
                <>
                  {pending.length > 0 && (
                    <Card title={`À confirmer (${pending.length})`} icon={<Check size={15} />} hint="Candidature non identifiée ou sens incertain">
                      {pending.map((m) => (
                        <PendingRow key={m.id} m={m} jobs={sortedJobs} onApply={(jobId, status) => void apply(m.id, jobId, status)} onDismiss={() => void dismiss(m.id)} onOpenJob={onOpenJob} />
                      ))}
                    </Card>
                  )}
                  <Card title="Réponses reçues" icon={<Mail size={15} />}>
                    {done.length === 0 ? (
                      <p className="muted small" style={{ padding: '6px 0' }}>Les réponses repérées dans tes boîtes apparaîtront ici, avec le changement de statut appliqué.</p>
                    ) : (
                      <>
                        {done.slice(0, showDone).map((m) => (
                          <DoneRow key={m.id} m={m} job={jobs.find((j) => j.id === m.job_id)} onUndo={() => void undo(m.id)} onDismiss={() => void dismiss(m.id)} onOpenJob={onOpenJob} />
                        ))}
                        {done.length > showDone && (
                          <button className="btn sm ghost" onClick={() => setShowDone((n) => n + 20)}>
                            Afficher plus ({done.length - showDone})
                          </button>
                        )}
                      </>
                    )}
                  </Card>
                </>
              )}
            </>
          )}
          {tab === 'express' &&
            (ready ? (
              <ExpressCard initial={express} onOpenJob={onOpenJob} onError={(m) => say(m, true)} />
            ) : (
              <Callout kind="info">Le CV express lit les mémos que tu t’envoies : ajoute d’abord une boîte mail dans l’onglet « Boîtes mail ».</Callout>
            ))}
          {tab === 'boites' && (
            <>
              {accountsCard}
              {state.log.length > 0 && (
                <details className="tech">
                  <summary>Journal technique ({state.log.length} lignes)</summary>
                  <div className="log" style={{ maxHeight: 320 }}>
                    {state.log.map((l, i) => (
                      <div key={i}>{l}</div>
                    ))}
                  </div>
                </details>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
