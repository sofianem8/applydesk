import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BriefcaseBusiness, ExternalLink, FileText, MessageSquarePlus, MessagesSquare, Mic, Sparkles, Wand2 } from 'lucide-react';
import type { Answer, AppState, GenerateOptions, Job, JobStatus, ProfileInfo, ProgressEvent, Settings, TaskKind, EnvCheck } from '@shared/types';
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
import { ProfileSetup } from './components/ProfileSetup';
import { WatchView } from './components/WatchView';
import { DashboardView } from './components/DashboardView';
import { MailView } from './components/MailView';
import { formatDuration } from './components/ui';
import { JobFacts } from './components/JobFacts';

type Tab = 'annonce' | 'evaluation' | 'candidature' | 'entretien' | 'questions' | 'precisions';
type JobTask = 'evaluate' | 'generate' | 'interview';
const isJobTask = (t: TaskKind): t is JobTask => t === 'evaluate' || t === 'generate' || t === 'interview';
interface Progress {
  task: JobTask;
  message: string;
  startedAt: number;
  log: string[];
}

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('annonce');
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [view, setView] = useState<'jobs' | 'watch' | 'dashboard' | 'mail'>('jobs');
  const [mailPending, setMailPending] = useState(0);
  const [env, setEnv] = useState<EnvCheck | null>(null);
  const refreshEnv = useCallback(() => api.checkEnv().then(setEnv).catch(() => undefined), []);
  const [profile, setProfile] = useState<ProfileInfo | null>(null);
  const [, setTick] = useState(0);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((text: string, error = false) => {
    setToast({ text, error });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), error ? 9000 : 3500);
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
    const onFocus = () => void refreshEnv();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh, refreshEnv]);

  useEffect(() => {
    const off = api.onProgress((e: ProgressEvent) => {
      // Les tâches « questions » (ProfileSetup) et « watch » (WatchView) ont leur propre suivi.
      if (!isJobTask(e.task)) return;
      const task = e.task;
      setProgress((p) => {
        const cur = p[e.jobId];
        if (e.type === 'status') return { ...p, [e.jobId]: { task, message: e.message, startedAt: cur?.startedAt ?? Date.now(), log: [...(cur?.log ?? []), e.message].slice(-80) } };
        if (e.type === 'log') return { ...p, [e.jobId]: { task, message: cur?.message ?? '', startedAt: cur?.startedAt ?? Date.now(), log: [...(cur?.log ?? []), e.line].slice(-80) } };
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
    };
    window.addEventListener('keydown', h);
    return () => {
      window.removeEventListener('keydown', h);
      offMenu();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const job = useMemo(() => state?.jobs.find((j) => j.id === selectedId) ?? null, [state, selectedId]);
  const prog = job ? progress[job.id] : undefined;
  const busy = !!prog;
  const running = useMemo(() => Object.fromEntries(Object.entries(progress).map(([id, p]) => [id, p.task])), [progress]);

  const patchJob = (updated: Job) => setState((s) => (s ? { ...s, jobs: s.jobs.map((j) => (j.id === updated.id ? updated : j)) } : s));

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
      showToast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '').split('\n')[0], true);
      return false;
    }
  };

  const evaluate = async (id: string) => {
    setTab('evaluation');
    setProgress((p) => ({ ...p, [id]: { task: 'evaluate', message: 'Démarrage…', startedAt: Date.now(), log: [] } }));
    try {
      const updated = await api.evaluate(id);
      patchJob(updated);
      void api.getProfile().then((p) => setProfile({ ...p, content: '' }));
      showToast(`Évaluation terminée : ${updated.evaluations[0]?.derived.overall ?? '?'} / 100`);
    } catch (e) {
      const msg = (e as Error).message.split('\n')[0];
      showToast(msg, true);
      setTab('annonce');
      if (/Aucune source de profil/i.test(msg)) setShowProfile(true);
    } finally {
      setProgress((p) => {
        const { [id]: _d, ...rest } = p;
        return rest;
      });
    }
  };

  const generate = async (id: string, lang: 'fr' | 'en', options: GenerateOptions) => {
    setProgress((p) => ({ ...p, [id]: { task: 'generate', message: 'Démarrage…', startedAt: Date.now(), log: [] } }));
    try {
      const updated = await api.generate(id, lang, options);
      patchJob(updated);
      showToast('CV et lettre générés dans le coffre et le dossier Candidatures des Documents.');
    } catch (e) {
      await refresh();
      showToast((e as Error).message.split('\n')[0], true);
    } finally {
      setProgress((p) => {
        const { [id]: _d, ...rest } = p;
        return rest;
      });
    }
  };

  const prepareInterview = async (id: string, lang: 'fr' | 'en', notes: string) => {
    setProgress((p) => ({ ...p, [id]: { task: 'interview', message: 'Démarrage…', startedAt: Date.now(), log: [] } }));
    try {
      const updated = await api.prepareInterview(id, lang, notes);
      patchJob(updated);
      showToast('Trame d’entretien prête.');
    } catch (e) {
      showToast((e as Error).message.split('\n')[0], true);
    } finally {
      setProgress((p) => {
        const { [id]: _d, ...rest } = p;
        return rest;
      });
    }
  };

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
      <Sidebar jobs={state?.jobs ?? []} selectedId={view === 'jobs' ? selectedId : null} onSelect={(id) => { setView('jobs'); setSelectedId(id); }} onNew={() => { setView('jobs'); void newJob(); }} onSettings={() => setShowSettings(true)} onProfile={() => setShowProfile(true)} profile={profile} watchActive={view === 'watch'} onWatch={() => setView('watch')} dashboardActive={view === 'dashboard'} onDashboard={() => setView('dashboard')} mailActive={view === 'mail'} onMail={() => setView('mail')} mailPending={mailPending} running={running} />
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
            <div className="tabs">
              <button className={`tab ${tab === 'annonce' ? 'active' : ''}`} onClick={() => setTab('annonce')}>
                <FileText size={14} /> Annonce
              </button>
              <button className={`tab ${tab === 'evaluation' ? 'active' : ''}`} onClick={() => setTab('evaluation')}>
                <Sparkles size={14} /> Évaluation {ev && <span className="dot" />}
              </button>
              <button className={`tab ${tab === 'candidature' ? 'active' : ''}`} onClick={() => setTab('candidature')}>
                <Wand2 size={14} /> Candidature {job.generations.some((g) => g.result) && <span className="dot" />}
              </button>
              <button className={`tab ${tab === 'entretien' ? 'active' : ''}`} onClick={() => setTab('entretien')}>
                <Mic size={14} /> Entretien {job.interviews.length > 0 && <span className="dot" />}
              </button>
              <button className={`tab ${tab === 'questions' ? 'active' : ''}`} onClick={() => setTab('questions')} title="Poser des questions à l’IA sur ce poste">
                <MessagesSquare size={14} /> Questions {(job.chat?.length ?? 0) > 0 && <span className="dot" />}
              </button>
              <button className={`tab ${tab === 'precisions' ? 'active' : ''}`} onClick={() => setTab('precisions')} title="Répondre aux points soulevés et corriger la candidature">
                <MessageSquarePlus size={14} /> Précisions {job.answers.some((a) => a.answer.trim()) && <span className="dot" />}
              </button>
            </div>
          ) : (
            <span />
          )}
          {job && (
            <select className="status-select" value={job.status} onChange={async (e) => patchJob(await api.updateJob(job.id, { status: e.target.value as JobStatus }))}>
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
            <div className="callout bad" style={{ maxWidth: 1040, margin: '0 auto 16px' }}>
              <span style={{ flex: 1 }}>
                <b>Aucun accès Claude :</b> {env.auth.detail}. Les évaluations, dossiers et entretiens échoueront tant que ce n’est pas réglé.
                {env.auth.mode === 'subscription' ? ' Clique « Se connecter à Claude » : le Terminal s’ouvre, autorise dans le navigateur, colle le code affiché, valide, puis reviens dans l’app.' : ' Vérifie la clé API ou passe en mode abonnement dans les réglages.'}
              </span>
              <span className="row">
                <button className="btn sm primary" onClick={() => void api.loginClaude()}>
                  Se connecter à Claude
                </button>
                <button className="btn sm" onClick={() => void refreshEnv()}>
                  Revérifier
                </button>
              </span>
            </div>
          )}
          {!job && (
            <div className="empty">
              <div className="inner">
                <div className="compass">
                  <BriefcaseBusiness size={36} />
                </div>
                <h2>Évalue une offre, puis candidate</h2>
                <p>Colle une annonce : ApplyDesk la compare à ta fiche profil Obsidian, chiffre le package probable, la met face à ton poste actuel, puis génère un CV et une lettre optimisés ATS, en français ou en anglais.</p>
                <button className="btn primary lg" style={{ marginTop: 18 }} onClick={() => void newJob()}>
                  <Sparkles size={16} /> Nouvelle annonce
                </button>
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
                <div className="row">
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

              {prog && (
                <div className="progress" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <div className="row">
                    <span className="spinner" />
                    <span className="msg">{prog.task === 'evaluate' ? 'Évaluation en cours' : prog.task === 'generate' ? 'Génération du dossier' : 'Préparation de l’entretien'} — {prog.message}</span>
                    <span className="elapsed">{formatDuration(Date.now() - prog.startedAt)}</span>
                    <button className="btn sm ghost" onClick={() => void api.cancel(job.id)}>
                      Annuler
                    </button>
                  </div>
                  {prog.log.length > 1 && (
                    <div className="log">
                      {prog.log.slice(-8).map((l, i) => (
                        <div key={i}>{l}</div>
                      ))}
                    </div>
                  )}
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
                    if (!window.confirm('Supprimer cette annonce et ses évaluations ? Les fichiers déjà générés restent sur le disque.')) return;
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
                      <span className="muted small">
                        Évaluée le {new Date(ev.created_at).toLocaleString('fr-FR')} · {ev.model} · {formatDuration(ev.duration_ms)}
                        {ev.cost_usd != null ? ` · ${ev.cost_usd.toFixed(2)} $` : ''} · fiche profil du {new Date(ev.profile_mtime).toLocaleDateString('fr-FR')}
                        {job.evaluations.length > 1 ? ` · ${job.evaluations.length} évaluations` : ''}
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
                        <p>Colle l’annonce dans l’onglet Annonce puis lance l’évaluation : score, exigences, mots-clés, packages, comparaison avec ton poste actuel.</p>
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
      {showSettings && state && <SettingsModal settings={state.settings} onSave={saveSettings} onClose={() => setShowSettings(false)} />}
      {showProfile && state && <ProfileSetup settings={state.settings} selectedJobId={selectedId} onSettingsChanged={async () => { await refresh(); void api.getProfile().then((p) => setProfile({ ...p, content: '' })); }} onClose={() => setShowProfile(false)} />}
      {toast && <div className={`toast ${toast.error ? 'error' : ''}`}>{toast.text}</div>}
    </div>
  );
}
