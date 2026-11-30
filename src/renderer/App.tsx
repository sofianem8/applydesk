import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, BriefcaseBusiness, CheckCircle2, ChevronDown, CircleHelp, Dumbbell, ExternalLink, FileText, MessageSquarePlus, MessagesSquare, Mic, PhoneCall, SlidersHorizontal, Sparkles, Wand2 } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Answer, AppState, GenerateOptions, Job, JobStatus, ProfileInfo, ProgressEvent, Settings, SouffleurAction, SouffleurCall, TaskKind, EnvCheck } from '@shared/types';
import { JOB_STATUS_LABELS } from '@shared/types';
import { api, isMock } from './api';
import { Sidebar } from './components/Sidebar';
import { PostingView } from './components/PostingView';
import { EvaluationView } from './components/EvaluationView';
import { GenerationView } from './components/GenerationView';
import { InterviewView } from './components/InterviewView';
import { ChatView } from './components/ChatView';
import { PrecisionsView } from './components/PrecisionsView';
import { SettingsModal } from './components/Modals';
import { SouffleurGuide } from './components/SouffleurGuide';
import { ProfileSetup } from './components/ProfileSetup';
import { WatchView } from './components/WatchView';
import { DashboardView } from './components/DashboardView';
import { MailView } from './components/MailView';
import { cleanError, formatDuration, simpleStatus } from './components/ui';
import { JobFacts } from './components/JobFacts';

type Tab = 'annonce' | 'evaluation' | 'candidature' | 'entretien' | 'questions' | 'precisions';
type JobTask = 'evaluate' | 'generate' | 'interview';
const isJobTask = (t: TaskKind): t is JobTask => t === 'evaluate' || t === 'generate' || t === 'interview';
interface Progress {
  task: JobTask;
  message: string;
  startedAt: number;
}

const TABS: Tab[] = ['annonce', 'evaluation', 'candidature', 'entretien', 'questions', 'precisions'];
const TASK_TITLE: Record<JobTask, string> = { evaluate: 'Évaluation en cours', generate: 'Préparation du CV et de la lettre', interview: 'Préparation de l’entretien' };
/** Teinte de la pastille de statut (mêmes teintes que les rubriques du menu). */
const STATUS_HUE: Record<JobStatus, number> = { nouveau: 210, evalue: 262, genere: 188, envoye: 228, entretien: 38, offre: 140, refus: 4, abandonne: 0 };

/** Souffleur call types (same labels as in Souffleur's preparation screen). */
const CALL_TYPE_LABELS: Record<string, string> = { rh: 'Entretien RH', manager: 'Entretien manager', technique: 'Entretien technique', cas: 'Cas pratique', client: 'Réunion client', autre: 'Appel' };
/** Statuses where a real call is likely: the « Lancer l’appel » button is primary only then. */
const CALL_STATUSES: ReadonlySet<JobStatus> = new Set<JobStatus>(['envoye', 'entretien', 'offre']);
const SOUFFLEUR_MISSING = 'Souffleur n’est pas installé sur ce Mac : copie-le dans le dossier Applications pour l’utiliser.';

/** Souffleur stores several types joined with « + » (e.g. « rh+manager »). */
function callTypeLabel(t: string): string {
  const parts = t.split('+').map((x) => x.trim()).filter(Boolean);
  return parts.length ? parts.map((x) => CALL_TYPE_LABELS[x] ?? x).join(' + ') : 'Appel';
}

function callDuration(c: SouffleurCall): string {
  const s = c.duration_s ?? (c.ended_at ? Math.round((c.ended_at - c.started_at) / 1000) : null);
  if (s === null || s <= 0) return '';
  const m = Math.round(s / 60);
  if (m < 1) return '< 1 min';
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

function callDate(ms: number): string {
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const day = d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) });
  return `${day} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
}

/** Launch buttons for Souffleur. The URL is built and validated in main (souffleur:open): no rendered link can open souffleur:. */
function SouffleurButtons({ job, available, onOpen, onGuide }: { job: Job; available: boolean | null; onOpen: (action: SouffleurAction) => void; onGuide: () => void }) {
  const off = available === false;
  const tip = (t: string) => (off ? SOUFFLEUR_MISSING : t);
  const primary = CALL_STATUSES.has(job.status);
  return (
    <div className="souffleur-group" role="group" aria-label="Souffleur">
      <button type="button" className={`btn sm ${primary ? 'primary' : ''}`} disabled={off} onClick={() => onOpen('call')} title={tip('Ouvrir Souffleur sur ce poste et démarrer le copilote d’appel')}>
        <PhoneCall size={12} /> Lancer l’appel
      </button>
      <button type="button" className="btn sm" disabled={off} onClick={() => onOpen('prep')} title={tip('Préparer l’appel dans Souffleur : documents, type d’appel, interlocuteurs')}>
        <SlidersHorizontal size={12} /> Préparer
      </button>
      <button type="button" className="btn sm" disabled={off} onClick={() => onOpen('practice')} title={tip('S’entraîner : Souffleur simule l’entretien pour ce poste')}>
        <Dumbbell size={12} /> S’entraîner
      </button>
      {/* the guide stays available when Souffleur is missing: it explains how to install it */}
      <button type="button" className="btn sm icon-only" onClick={onGuide} title="Guide de Souffleur : préparer, mener et débriefer un appel" aria-label="Guide de Souffleur">
        <CircleHelp size={13} />
      </button>
    </div>
  );
}

const CALLS_OPEN_KEY = 'applydesk.calls-open';
function readCallsOpen(): boolean {
  try {
    return window.localStorage.getItem(CALLS_OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

/** « Appels » section of a job: Souffleur calls read from its published index (read-only). Absent when there is none. */
function CallsSection({ calls, onOpenReport }: { calls: SouffleurCall[]; onOpenReport: (p: string) => void }) {
  const [open, setOpen] = useState(readCallsOpen);
  const [all, setAll] = useState(false);
  if (!calls.length) return null;
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      window.localStorage.setItem(CALLS_OPEN_KEY, next ? '1' : '0');
    } catch {
      /* per-viewer convenience only */
    }
  };
  const shown = all ? calls : calls.slice(0, 3);
  const real = calls.filter((c) => !c.practice).length;
  const countLabel = [real ? `${real} appel${real > 1 ? 's' : ''}` : '', calls.length - real ? `${calls.length - real} entraînement${calls.length - real > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
  return (
    <section className={`calls ${open ? 'open' : ''}`} aria-label="Appels Souffleur">
      <button type="button" className="calls-head" onClick={toggle} aria-expanded={open}>
        <PhoneCall size={13} />
        <span className="calls-title">Appels</span>
        <span className="calls-count">{countLabel}</span>
        <ChevronDown size={14} className="calls-chevron" />
      </button>
      {open && (
        <ol className="calls-list">
          {shown.map((c) => {
            const facts = [callTypeLabel(c.call_type), callDuration(c), c.questions ? `${c.questions} question${c.questions > 1 ? 's' : ''}` : '', c.talk_me_pct !== null ? `parole ${Math.round(c.talk_me_pct)} %` : ''].filter(Boolean);
            return (
              <li key={c.call_id} className="call">
                <div className="call-meta">
                  <time dateTime={new Date(c.started_at).toISOString()}>{callDate(c.started_at)}</time>
                  {c.practice && <span className="chip accent call-badge">Entraînement</span>}
                  <span className="call-facts">{facts.join(' · ')}</span>
                </div>
                {c.title && <div className="call-title">{c.title}</div>}
                {c.summary && (
                  <p className="call-summary" title={c.summary}>
                    {c.summary}
                  </p>
                )}
                {c.actions.length > 0 && (
                  <ul className="call-actions" aria-label="Actions à faire">
                    {c.actions.slice(0, 5).map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                )}
                {c.report_path && (
                  <button type="button" className="btn sm ghost call-open" onClick={() => onOpenReport(c.report_path!)} title={c.report_path}>
                    <FileText size={12} /> Ouvrir le compte rendu
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {open && calls.length > 3 && (
        <button type="button" className="calls-more" onClick={() => setAll((v) => !v)}>
          {all ? 'Afficher moins' : `Afficher les ${calls.length - 3} plus anciens`}
        </button>
      )}
    </section>
  );
}

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('annonce');
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [toast, setToast] = useState<{ text: string; error?: boolean; action?: { label: string; run: () => void } } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [view, setView] = useState<'jobs' | 'watch' | 'dashboard' | 'mail'>('jobs');
  const [mailPending, setMailPending] = useState(0);
  const [env, setEnv] = useState<EnvCheck | null>(null);
  const refreshEnv = useCallback(() => api.checkEnv().then(setEnv).catch(() => undefined), []);
  const [profile, setProfile] = useState<ProfileInfo | null>(null);
  const [souffleurOk, setSouffleurOk] = useState<boolean | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const refreshSouffleur = useCallback(() => api.souffleurAvailable().then(setSouffleurOk).catch(() => setSouffleurOk(null)), []);
  const [calls, setCalls] = useState<{ jobId: string; list: SouffleurCall[] } | null>(null);
  const [, setTick] = useState(0);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((text: string, error = false, action?: { label: string; run: () => void }) => {
    setToast({ text, error, action });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), error ? 9000 : action ? 10000 : 3500);
  }, []);

  const refresh = useCallback(async () => {
    const s = await api.getState();
    setState(s);
    return s;
  }, []);

  useEffect(() => {
    if (isMock) document.body.classList.add('in-browser');
    void refresh().then((s) => {
      if (s.jobs[0]) setSelectedId(s.jobs[0].id);
    });
    void api.getProfile().then((p) => setProfile({ ...p, content: '' }));
    void refreshEnv();
    void refreshSouffleur();
    // Souffleur may have been installed meanwhile: its availability is checked again when the window comes back.
    const onFocus = () => {
      void refreshEnv();
      void refreshSouffleur();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh, refreshEnv, refreshSouffleur]);

  useEffect(() => {
    const off = api.onProgress((e: ProgressEvent) => {
      // Les tâches « questions » (ProfileSetup) et « watch » (WatchView) ont leur propre suivi.
      if (!isJobTask(e.task)) return;
      const task = e.task;
      setProgress((p) => {
        const cur = p[e.jobId];
        // Une seule ligne d'état, en clair : le détail technique (commandes, fichiers lus) n'est pas affiché.
        if (e.type === 'status') return { ...p, [e.jobId]: { task, message: simpleStatus(task, e.message, cur?.message), startedAt: cur?.startedAt ?? Date.now() } };
        if (e.type === 'log') return p;
        const { [e.jobId]: _drop, ...rest } = p;
        return rest;
      });
    });
    return off;
  }, []);

  // The watch runs in main even when the Veille view is closed: a finding that gets a job_id means a job
  // the sidebar does not know yet.
  const jobIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    jobIdsRef.current = new Set((state?.jobs ?? []).map((j) => j.id));
  }, [state?.jobs]);
  useEffect(
    () =>
      api.onWatch((w) => {
        if (w.findings.some((f) => f.job_id && !jobIdsRef.current.has(f.job_id))) void refresh();
      }),
    [refresh],
  );

  // Replies read in the mailbox change job statuses from main: refresh the list when one is applied, count those to confirm.
  const appliedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!state?.mail) return;
    setMailPending(state.mail.matches.filter((m) => m.state === 'pending').length);
    if (appliedRef.current === null) appliedRef.current = state.mail.matches.filter((m) => m.state === 'applied').length;
  }, [state?.mail]);
  useEffect(
    () =>
      api.onMail((m) => {
        setMailPending(m.matches.filter((x) => x.state === 'pending').length);
        const applied = m.matches.filter((x) => x.state === 'applied').length;
        if (appliedRef.current !== null && applied !== appliedRef.current) void refresh();
        appliedRef.current = applied;
      }),
    [refresh],
  );

  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Menu shortcuts from the main process (Cmd+N, Cmd+,)
  useEffect(() => {
    const offMenu = api.onMenu((cmd) => {
      if (cmd === 'new') void newJob();
      if (cmd === 'settings') setShowSettings(true);
    });
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'n') {
        e.preventDefault();
        void newJob();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault();
        setShowSettings(true);
      }
      // ⌘1 à ⌘6 : onglets de l'annonce ouverte
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && /^[1-6]$/.test(e.key)) {
        e.preventDefault();
        setView('jobs');
        setTab(TABS[Number(e.key) - 1]);
      }
    };
    window.addEventListener('keydown', h);
    return () => {
      window.removeEventListener('keydown', h);
      offMenu();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const job = useMemo(() => state?.jobs.find((j) => j.id === selectedId) ?? null, [state, selectedId]);
  const jobId = job?.id ?? null;

  // Souffleur calls of the open job: read on selection and each time the window gets focus back (a call just ended).
  useEffect(() => {
    if (!jobId) return;
    let alive = true;
    const load = () =>
      void api
        .souffleurCalls(jobId)
        .then((list) => alive && setCalls({ jobId, list }))
        .catch(() => alive && setCalls({ jobId, list: [] }));
    load();
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      window.removeEventListener('focus', load);
    };
  }, [jobId]);
  const jobCalls = calls && calls.jobId === jobId ? calls.list : [];

  const openSouffleur = async (action: SouffleurAction, id: string) => {
    try {
      const r = await api.openSouffleur(action, id);
      if (!r.ok) {
        showToast(r.error, true);
        void refreshSouffleur();
      }
    } catch (e) {
      showToast(`Impossible d’ouvrir Souffleur : ${cleanError(e)}`, true);
    }
  };
  const prog = job ? progress[job.id] : undefined;
  const busy = !!prog;
  const running = useMemo(() => Object.fromEntries(Object.entries(progress).map(([id, p]) => [id, p.task])), [progress]);

  const patchJob = (updated: Job) => setState((s) => (s ? { ...s, jobs: s.jobs.map((j) => (j.id === updated.id ? updated : j)) } : s));

  /** Sets the status of several postings, one after the other; returns how many were saved. */
  const setStatuses = async (targets: Array<{ id: string; status: JobStatus }>): Promise<number> => {
    let done = 0;
    try {
      for (const t of targets) {
        patchJob(await api.updateJob(t.id, { status: t.status }));
        done++;
      }
    } catch (e) {
      showToast(`${done} annonce${done > 1 ? 's' : ''} sur ${targets.length} modifiée${done > 1 ? 's' : ''} : ${cleanError(e)}`, true);
      return -1;
    }
    return done;
  };

  /** One click empties a sidebar section into « Abandonné »; the toast gives the way back. */
  const abandonAll = async (ids: string[], label: string) => {
    const before = (state?.jobs ?? []).filter((j) => ids.includes(j.id) && j.status !== 'abandonne').map((j) => ({ id: j.id, status: j.status }));
    if (!before.length) return;
    const n = await setStatuses(before.map((b) => ({ id: b.id, status: 'abandonne' as JobStatus })));
    if (n < 0) return;
    showToast(`${n} annonce${n > 1 ? 's' : ''} de « ${label} » passée${n > 1 ? 's' : ''} en « Abandonné ».`, false, {
      label: 'Annuler',
      run: () => {
        void setStatuses(before).then((r) => {
          if (r >= 0) showToast(`${r} annonce${r > 1 ? 's' : ''} remise${r > 1 ? 's' : ''} dans « ${label} ».`);
        });
      },
    });
  };

  /** Postings waiting in the « Tout évaluer » queue (evaluated one after the other, the next one starts when the previous ends). */
  const [evalQueue, setEvalQueue] = useState<string[]>([]);
  const evalQueueRef = useRef<string[]>([]);
  const queueBusy = useRef(false);
  const setQueue = (ids: string[]) => {
    evalQueueRef.current = ids;
    setEvalQueue(ids);
  };

  const evaluateAll = async (ids: string[]) => {
    const fresh = ids.filter((id) => !evalQueueRef.current.includes(id));
    if (!fresh.length) return;
    setQueue([...evalQueueRef.current, ...fresh]);
    showToast(`${fresh.length} annonce${fresh.length > 1 ? 's' : ''} ajoutée${fresh.length > 1 ? 's' : ''} à la file d’évaluation.`);
    if (queueBusy.current) return;
    queueBusy.current = true;
    let ok = 0;
    let failed = 0;
    try {
      while (evalQueueRef.current.length) {
        const id = evalQueueRef.current[0];
        const r = await evaluate(id, true);
        setQueue(evalQueueRef.current.filter((x) => x !== id));
        if (r === 'ok') ok++;
        else failed++;
        if (r === 'no-profile') {
          const left = evalQueueRef.current.length;
          setQueue([]);
          showToast(`Évaluations arrêtées : aucune source de profil.${left ? ` ${left} annonce${left > 1 ? 's' : ''} non évaluée${left > 1 ? 's' : ''}.` : ''}`, true);
          return;
        }
      }
      showToast(`Évaluations terminées : ${ok} réussie${ok > 1 ? 's' : ''}${failed ? `, ${failed} en échec (ouvre l’annonce pour relancer)` : ''}.`, failed > 0);
    } finally {
      queueBusy.current = false;
    }
  };

  /** Saves the precisions of an offer, then mirrors those flagged « Dans la fiche » into the Obsidian profile sheet. */
  const persistAnswers = async (jobId: string, answers: Answer[], okText: string) => {
    patchJob(await api.updateJob(jobId, { answers }));
    try {
      const r = await api.syncProfile(jobId);
      setProfile({ ...r.profile, content: '' });
      const parts = [
        r.added ? `${r.added} ajoutée${r.added > 1 ? 's' : ''}` : '',
        r.updated ? `${r.updated} mise${r.updated > 1 ? 's' : ''} à jour` : '',
        r.removed ? `${r.removed} retirée${r.removed > 1 ? 's' : ''}` : '',
      ].filter(Boolean);
      showToast(parts.length ? `${okText} Fiche Obsidian : ${parts.join(', ')}.` : okText);
    } catch (e) {
      showToast(`${okText} Fiche Obsidian non mise à jour : ${(e as Error).message.split('\n')[0]}`, true);
    }
  };

  const newJob = async () => {
    let posting = '';
    try {
      posting = (await navigator.clipboard.readText()) ?? '';
    } catch {
      posting = '';
    }
    const clip = posting.trim();
    const clipUrl = /^https?:\/\/\S+$/i.test(clip) ? clip : '';
    if (clipUrl) {
      const same = findJobByUrl(clipUrl);
      if (same) {
        setSelectedId(same.id);
        setTab('annonce');
        showToast('Cette annonce est déjà dans la liste : elle est ouverte.');
        return;
      }
    }
    const looksLikePosting = !clipUrl && clip.split(/\s+/).length > 60;
    const created = await api.createJob({ posting: looksLikePosting ? posting : '', source_url: clipUrl || undefined });
    await refresh();
    setSelectedId(created.id);
    setTab('annonce');
    if (looksLikePosting) showToast('Annonce créée à partir du presse-papiers.');
    if (clipUrl) void importUrl(created.id, clipUrl, false);
  };

  const sameUrl = (a: string, b: string) => {
    const n = (s: string) => s.trim().replace(/&amp;/g, '&').replace(/#.*$/, '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '').toLowerCase();
    return !!a.trim() && n(a) === n(b);
  };
  const findJobByUrl = (url: string, exceptId?: string) => (state?.jobs ?? []).find((j) => j.id !== exceptId && sameUrl(j.source_url, url));

  const importUrl = async (id: string, url: string, thenEvaluate: boolean): Promise<boolean> => {
    const same = findJobByUrl(url, id);
    if (same && !window.confirm(`Ce lien est déjà celui de « ${same.title || same.company || 'une autre annonce'} ». L’importer quand même ici ?`)) return false;
    showToast('Lecture de l’annonce…');
    try {
      const updated = await api.importJobUrl(id, url);
      patchJob(updated);
      const words = updated.posting.trim().split(/\s+/).length;
      showToast(`Annonce lue : ${words} mots. Vérifie le texte${thenEvaluate ? ', l’évaluation démarre.' : ' avant d’évaluer.'}`);
      if (thenEvaluate) void evaluate(id);
      return true;
    } catch (e) {
      showToast(cleanError(e), true);
      return false;
    }
  };

  /** Evaluates one posting. In a batch (« Tout évaluer ») the open tab is left alone and the caller sums up the results. */
  const evaluate = async (id: string, batch = false): Promise<'ok' | 'error' | 'no-profile'> => {
    if (!batch) {
      setTab('evaluation');
      // started by hand: no need to evaluate it again from the queue
      if (evalQueueRef.current.includes(id)) setQueue(evalQueueRef.current.filter((x) => x !== id));
    }
    setProgress((p) => ({ ...p, [id]: { task: 'evaluate', message: 'Démarrage…', startedAt: Date.now() } }));
    try {
      const updated = await api.evaluate(id);
      patchJob(updated);
      void api.getProfile().then((p) => setProfile({ ...p, content: '' }));
      if (!batch) showToast(`Évaluation terminée : ${updated.evaluations[0]?.derived.overall ?? '?'} / 100`);
      return 'ok';
    } catch (e) {
      const msg = cleanError(e);
      const noProfile = /Aucune source de profil/i.test(msg);
      if (!batch) {
        showToast(msg, true);
        setTab('annonce');
      }
      if (noProfile) setShowProfile(true);
      return noProfile ? 'no-profile' : 'error';
    } finally {
      setProgress((p) => {
        const { [id]: _d, ...rest } = p;
        return rest;
      });
    }
  };

  const generate = async (id: string, lang: 'fr' | 'en', options: GenerateOptions) => {
    setProgress((p) => ({ ...p, [id]: { task: 'generate', message: 'Démarrage…', startedAt: Date.now() } }));
    try {
      const updated = await api.generate(id, lang, options);
      patchJob(updated);
      showToast('CV et lettre prêts.');
    } catch (e) {
      await refresh();
      showToast(cleanError(e), true);
    } finally {
      setProgress((p) => {
        const { [id]: _d, ...rest } = p;
        return rest;
      });
    }
  };

  const prepareInterview = async (id: string, lang: 'fr' | 'en', notes: string) => {
    setProgress((p) => ({ ...p, [id]: { task: 'interview', message: 'Démarrage…', startedAt: Date.now() } }));
    try {
      const updated = await api.prepareInterview(id, lang, notes);
      patchJob(updated);
      showToast('Trame d’entretien prête.');
    } catch (e) {
      showToast(cleanError(e), true);
    } finally {
      setProgress((p) => {
        const { [id]: _d, ...rest } = p;
        return rest;
      });
    }
  };

  const hasProfile = !!profile?.exists || !!state?.settings.profile_sources?.some((x) => x.enabled);

  const saveSettings = async (s: Settings) => {
    const saved = await api.saveSettings(s);
    setState((st) => (st ? { ...st, settings: saved } : st));
    void api.getProfile().then((p) => setProfile({ ...p, content: '' }));
    showToast('Réglages enregistrés.');
  };

  const ev = job?.evaluations[0];
  const meta = ev?.evaluation.meta;

  return (
    <div className="app">
      <Sidebar jobs={state?.jobs ?? []} selectedId={view === 'jobs' ? selectedId : null} onSelect={(id) => { setView('jobs'); setSelectedId(id); }} onNew={() => { setView('jobs'); void newJob(); }} onSettings={() => setShowSettings(true)} onProfile={() => setShowProfile(true)} profile={profile ? { ...profile, exists: hasProfile } : null} watchActive={view === 'watch'} onWatch={() => setView('watch')} dashboardActive={view === 'dashboard'} onDashboard={() => setView('dashboard')} mailActive={view === 'mail'} onMail={() => setView('mail')} mailPending={mailPending} running={running} onAbandonAll={(ids, label) => void abandonAll(ids, label)} onEvaluateAll={(ids) => void evaluateAll(ids)} queued={evalQueue} />
      {view === 'dashboard' && state ? (
        <DashboardView jobs={state.jobs} watch={state.watch} onOpenJob={(id) => { setView('jobs'); setSelectedId(id); setTab('annonce'); }} />
      ) : view === 'mail' && state ? (
        <MailView initial={state.mail} express={state.express} jobs={state.jobs} onOpenJob={(id) => { setView('jobs'); setSelectedId(id); setTab('annonce'); }} onJobsChanged={() => void refresh()} />
      ) : view === 'watch' && state ? (
        <WatchView initial={state.watch} jobs={state.jobs} onOpenJob={(id) => { setView('jobs'); setSelectedId(id); setTab('evaluation'); }} onJobsChanged={() => void refresh()} />
      ) : (
      <main className="main">
        <div className="main-drag">
          {job ? (
            <div className="tabs job-tabs" role="tablist">
              <button role="tab" aria-selected={tab === 'annonce'} className={`tab ${tab === 'annonce' ? 'active' : ''}`} onClick={() => setTab('annonce')} title="Annonce (⌘1)">
                <FileText size={14} /> Annonce
              </button>
              <button role="tab" aria-selected={tab === 'evaluation'} className={`tab ${tab === 'evaluation' ? 'active' : ''}`} onClick={() => setTab('evaluation')} title="Évaluation (⌘2)">
                <Sparkles size={14} /> Évaluation {ev && <span className="dot" />}
              </button>
              <button role="tab" aria-selected={tab === 'candidature'} className={`tab ${tab === 'candidature' ? 'active' : ''}`} onClick={() => setTab('candidature')} title="CV et lettre (⌘3)">
                <Wand2 size={14} /> Candidature {job.generations.some((g) => g.result) && <span className="dot" />}
              </button>
              <button role="tab" aria-selected={tab === 'entretien'} className={`tab ${tab === 'entretien' ? 'active' : ''}`} onClick={() => setTab('entretien')} title="Préparer l’entretien (⌘4)">
                <Mic size={14} /> Entretien {job.interviews.length > 0 && <span className="dot" />}
              </button>
              <span className="tab-sep" aria-hidden />
              <button role="tab" aria-selected={tab === 'questions'} className={`tab ${tab === 'questions' ? 'active' : ''}`} onClick={() => setTab('questions')} title="Poser des questions à l’IA sur ce poste (⌘5)">
                <MessagesSquare size={14} /> Questions {(job.chat?.length ?? 0) > 0 && <span className="dot" />}
              </button>
              <button role="tab" aria-selected={tab === 'precisions'} className={`tab ${tab === 'precisions' ? 'active' : ''}`} onClick={() => setTab('precisions')} title="Répondre aux points soulevés et corriger la candidature (⌘6)">
                <MessageSquarePlus size={14} /> Précisions {job.answers.some((a) => a.answer.trim()) && <span className="dot" />}
              </button>
            </div>
          ) : (
            <span />
          )}
          {job && (
            <select className="status-select" title="Statut de la candidature" style={{ '--sh': STATUS_HUE[job.status] } as CSSProperties} value={job.status} onChange={async (e) => patchJob(await api.updateJob(job.id, { status: e.target.value as JobStatus }))}>
              {(Object.keys(JOB_STATUS_LABELS) as JobStatus[]).map((s) => (
                <option key={s} value={s}>
                  {JOB_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="content">
          {env && !env.auth.logged_in && (
            <div className="banner" role="alert">
              <AlertCircle size={16} />
              <span title={env.auth.detail}>
                <b>Claude n’est pas connecté.</b> {env.auth.mode === 'api_key' ? 'Vérifie la clé API ou passe en mode abonnement dans les réglages.' : 'Connecte-toi pour lancer une évaluation ou un dossier.'}
              </span>
              {env.auth.mode === 'api_key' ? (
                <button className="btn sm" onClick={() => setShowSettings(true)}>
                  Réglages
                </button>
              ) : (
                <button className="btn sm primary" onClick={() => void api.loginClaude()} title="Le Terminal s’ouvre : autorise dans le navigateur, colle le code affiché, puis reviens ici">
                  Se connecter
                </button>
              )}
              <button className="btn sm ghost" onClick={() => void refreshEnv()}>
                Revérifier
              </button>
            </div>
          )}
          {!job && (
            <div className="empty">
              <div className="inner">
                <div className="compass">
                  <BriefcaseBusiness size={30} />
                </div>
                <h2>{state && state.jobs.length ? 'Choisis une annonce' : 'Évalue une offre, puis candidate'}</h2>
                <p>
                  {state && state.jobs.length
                    ? 'Sélectionne une annonce dans la liste, ou ajoutes-en une nouvelle.'
                    : 'Colle une annonce ou son lien : ApplyDesk la compare à ton profil, estime le package, puis prépare un CV et une lettre adaptés.'}
                </p>
                <button className="btn primary lg" style={{ marginTop: 20 }} onClick={() => void newJob()}>
                  <Sparkles size={16} /> Nouvelle annonce
                </button>
                <p className="empty-hint">
                  <kbd>⌘N</kbd> Le texte ou le lien copié dans le presse-papiers est repris automatiquement.
                </p>
              </div>
            </div>
          )}
          {job && (
            <div className="content-inner">
              <header className="job-header">
                <div style={{ minWidth: 0 }}>
                  <h1>{meta?.title || job.title || 'Nouvelle annonce'}</h1>
                  <div className="company">{meta?.company || job.company || 'Entreprise à préciser'}</div>
                </div>
                <div className="row job-header-actions">
                  {/* Souffleur (live call copilot): opened through main, which validates the action and builds the URL */}
                  <SouffleurButtons job={job} available={souffleurOk} onOpen={(action) => void openSouffleur(action, job.id)} onGuide={() => setShowGuide(true)} />
                  {job.source_url && (
                    <a className="btn sm" href={job.source_url} target="_blank" rel="noreferrer">
                      <ExternalLink size={12} /> Annonce
                    </a>
                  )}
                  {ev?.vault_note_path && (
                    <button className="btn sm" onClick={() => void api.openInObsidian(ev.vault_note_path!)}>
                      <ExternalLink size={12} /> Obsidian
                    </button>
                  )}
                </div>
              </header>
              {meta && <JobFacts meta={meta} />}
              <CallsSection key={job.id} calls={jobCalls} onOpenReport={(p) => void api.openPath(p).catch((e) => showToast(`Compte rendu introuvable : ${cleanError(e)}`, true))} />

              {prog && (
                <div className="progress" role="status">
                  <span className="spinner" />
                  <span className="msg">
                    <b>{TASK_TITLE[prog.task]}</b>
                    <span>{prog.message}</span>
                  </span>
                  <span className="elapsed">{formatDuration(Date.now() - prog.startedAt)}</span>
                  <button className="btn sm ghost" onClick={() => void api.cancel(job.id)}>
                    Annuler
                  </button>
                </div>
              )}

              {tab === 'annonce' && (
                <PostingView
                  job={job}
                  busy={busy}
                  onSave={async (patch) => patchJob(await api.updateJob(job.id, patch))}
                  onEvaluate={() => void evaluate(job.id)}
                  onImportUrl={(url, thenEvaluate) => importUrl(job.id, url, thenEvaluate)}
                  onDelete={async () => {
                    if (!window.confirm(`Supprimer cette annonce et ses évaluations ? ${state?.settings.trash_folders_on_close ? 'Son dossier de candidature ira à la corbeille.' : 'Les fichiers déjà générés restent sur le disque.'}`)) return;
                    await api.deleteJob(job.id);
                    const s = await refresh();
                    setSelectedId(s.jobs[0]?.id ?? null);
                  }}
                />
              )}
              {tab === 'evaluation' &&
                (ev ? (
                  <>
                    <div className="row between" style={{ marginBottom: 12 }}>
                      <span className="muted small" title={`Modèle ${ev.model} · ${formatDuration(ev.duration_ms)}${ev.cost_usd != null ? ` · ${ev.cost_usd.toFixed(2)} $` : ''} · profil du ${new Date(ev.profile_mtime).toLocaleDateString('fr-FR')}`}>
                        Évaluée le {new Date(ev.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}
                        {job.evaluations.length > 1 ? ` · ${job.evaluations.length}e évaluation` : ''}
                      </span>
                      <div className="row">
                        <button className="btn sm" disabled={busy} onClick={() => void evaluate(job.id)}>
                          <Sparkles size={12} /> Ré-évaluer
                        </button>
                        <button className="btn sm primary" disabled={busy} onClick={() => setTab('candidature')}>
                          <Wand2 size={12} /> Préparer la candidature
                        </button>
                      </div>
                    </div>
                    <EvaluationView
                      run={ev}
                      readingSelected={job.reading_selected}
                      onToggleReading={async (title, on) => {
                        const next = on ? [...new Set([...job.reading_selected, title])] : job.reading_selected.filter((t) => t !== title);
                        patchJob(await api.updateJob(job.id, { reading_selected: next }));
                      }}
                      projectsSelected={job.projects_selected}
                      onToggleProject={async (p, on) => {
                        const next = on ? [...new Set([...job.projects_selected, p])] : job.projects_selected.filter((t) => t !== p);
                        patchJob(await api.updateJob(job.id, { projects_selected: next }));
                      }}
                      answers={job.answers}
                      busy={busy}
                      onReevaluate={() => void evaluate(job.id)}
                      onSaveAnswer={async (source, question, answer) => {
                        const now = new Date().toISOString();
                        const idx = job.answers.findIndex((a) => a.source === source && a.question === question);
                        let next = [...job.answers];
                        // A precision typed here goes to the profile sheet by default; it can be unticked in the Précisions tab.
                        if (idx >= 0) next[idx] = { ...next[idx], answer, to_profile: answer.trim() ? true : next[idx].to_profile, updated_at: now };
                        else next = [...next, { id: now.replace(/\D/g, '').slice(-10) + Math.random().toString(36).slice(2, 6), source, question, answer, to_profile: answer.trim() !== '', created_at: now, updated_at: now }];
                        next = next.filter((a) => a.answer.trim() || a.source === 'libre');
                        await persistAnswers(job.id, next, answer ? 'Précision enregistrée (prise en compte à la prochaine relance).' : 'Précision retirée.');
                      }}
                    />
                  </>
                ) : (
                  !prog && (
                    <div className="empty" style={{ height: 'auto', padding: '60px 0' }}>
                      <div className="inner">
                        <h2>Pas encore d’évaluation</h2>
                        <p>{job.posting.trim() ? 'Lance l’évaluation : score, exigences, mots-clés, package probable et comparaison avec ton poste actuel.' : 'Ajoute d’abord le texte ou le lien de l’annonce dans l’onglet Annonce.'}</p>
                        <button className="btn primary" style={{ marginTop: 14 }} disabled={!job.posting.trim()} onClick={() => void evaluate(job.id)}>
                          <Sparkles size={14} /> Évaluer maintenant
                        </button>
                      </div>
                    </div>
                  )
                ))}
              {tab === 'candidature' && <GenerationView job={job} busy={busy} onGenerate={(lang, options) => void generate(job.id, lang, options)} onJobChanged={patchJob} />}
              {tab === 'entretien' && <InterviewView job={job} busy={busy} onPrepare={(lang, notes) => void prepareInterview(job.id, lang, notes)} />}
              {tab === 'questions' && <ChatView job={job} onJobChanged={patchJob} onError={(m) => showToast(m, true)} />}
              {tab === 'precisions' && (
                <PrecisionsView
                  job={job}
                  busy={busy}
                  onSaveNotes={async (notes) => {
                    patchJob(await api.updateJob(job.id, { notes }));
                    showToast('Précisions libres enregistrées.');
                  }}
                  onSave={async (answers) => persistAnswers(job.id, answers, 'Précisions enregistrées.')}
                  onReevaluate={() => void evaluate(job.id)}
                  onGoGenerate={() => {
                    setTab('candidature');
                    showToast('Tes précisions seront intégrées à la prochaine génération.');
                  }}
                />
              )}
            </div>
          )}
        </div>
      </main>
      )}
      {showGuide && <SouffleurGuide onClose={() => setShowGuide(false)} />}
      {showSettings && state && <SettingsModal settings={state.settings} onSave={saveSettings} onClose={() => setShowSettings(false)} />}
      {showProfile && state && <ProfileSetup settings={state.settings} selectedJobId={selectedId} onSettingsChanged={async () => { await refresh(); void api.getProfile().then((p) => setProfile({ ...p, content: '' })); }} onClose={() => setShowProfile(false)} />}
      {toast && (
        <div className={`toast ${toast.error ? 'error' : ''}`} role="status" onClick={() => setToast(null)}>
          {toast.error ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          {toast.text}
          {toast.action && (
            <button
              type="button"
              className="toast-action"
              onClick={(e) => {
                e.stopPropagation();
                const { run } = toast.action!;
                setToast(null);
                run();
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
