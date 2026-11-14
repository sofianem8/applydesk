import { useCallback, useEffect, useRef, useState } from 'react';
import { Globe, ListChecks, Radar, RefreshCw, SlidersHorizontal } from 'lucide-react';
import type { Job, WatchCriteria, WatchFinding, WatchRunSummary, WatchSite, WatchState } from '@shared/types';
import { formatHours, nextScheduledSlot } from '@shared/schedule';
import { api } from '../api';
import { cleanError, formatDateTime } from './ui';
import { CriteriaCard } from './watch/CriteriaCard';
import { SitesCard } from './watch/SitesCard';
import { FindingsCard } from './watch/FindingsCard';

function scheduleLabel(c: WatchCriteria): string {
  if ((c.schedule_mode ?? 'times') === 'interval') return `toutes les ${c.interval_hours} h`;
  const next = nextScheduledSlot(c.schedule_hours ?? []);
  if (!next) return 'aucune heure de vérification';
  const sameDay = next.toDateString() === new Date().toDateString();
  return `à ${formatHours(c.schedule_hours)} · prochaine ${sameDay ? '' : 'demain '}à ${next.getHours()} h`;
}

function summaryText(s: WatchRunSummary): string {
  const parts = [`${s.checked} site(s) vérifié(s)`, `${s.new_items} nouvelle(s) offre(s)`, `${s.matches} correspondance(s)`];
  if (s.evaluated) parts.push(`${s.evaluated} évaluée(s)`);
  if (s.generated) parts.push(`${s.generated} dossier(s) généré(s)`);
  if (s.errors.length) parts.push(`${s.errors.length} erreur(s)`);
  return parts.join(', ') + '.';
}

type WatchTab = 'offres' | 'sites' | 'criteres';
const TAB_KEY = 'applydesk.watch.tab';

export function WatchView({ initial, jobs, onOpenJob, onJobsChanged }: { initial: WatchState; jobs: Job[]; onOpenJob: (id: string) => void; onJobsChanged: () => void }) {
  const [state, setState] = useState<WatchState>(initial);
  const [busySite, setBusySite] = useState<string | null>(null); // 'all' or a site id
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const timer = useRef<number | null>(null);
  const [tab, setTab] = useState<WatchTab>(() => {
    try {
      const v = localStorage.getItem(TAB_KEY) as WatchTab | null;
      return v === 'sites' || v === 'criteres' ? v : 'offres';
    } catch {
      return 'offres';
    }
  });
  const pickTab = (t: WatchTab) => {
    setTab(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      /* préférence non mémorisée */
    }
  };
  const jobsChanged = useRef(onJobsChanged);
  jobsChanged.current = onJobsChanged;

  useEffect(() => setState(initial), [initial]);
  // the prop may be stale (the scheduler pushes while another view is shown): re-read the live state on mount
  useEffect(() => {
    void api.getState().then((s) => setState(s.watch)).catch(() => undefined);
  }, []);
  useEffect(
    () =>
      api.onWatch((s) => {
        setState((prev) => {
          // a job created by the scheduler is unknown to the app's list until it refreshes
          const before = new Set(prev.findings.map((f) => f.job_id).filter(Boolean));
          if (s.findings.some((f) => f.job_id && !before.has(f.job_id))) jobsChanged.current();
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

  const run = async (siteId?: string) => {
    if (busySite) return;
    setBusySite(siteId ?? 'all');
    try {
      const s = await api.watchRunNow(siteId);
      say(summaryText(s), s.errors.length > 0 && s.checked === 0);
      if (s.evaluated || s.generated || s.errors.length) onJobsChanged(); // a job may exist even when its evaluation failed
    } catch (e) {
      say(cleanError(e), true);
    } finally {
      setBusySite(null);
    }
  };

  const saveSites = async (sites: WatchSite[]) => setState(await api.watchSaveSites(sites));
  const saveCriteria = async (c: WatchState['criteria']) => {
    setState(await api.watchSaveCriteria(c));
    say('Critères enregistrés.');
  };
  const setStatus = async (id: string, status: WatchFinding['status']) => setState(await api.watchSetFindingStatus(id, status));

  const createJob = async (f: WatchFinding) => {
    try {
      const existing = f.job_id ? jobs.find((j) => j.id === f.job_id) : undefined;
      if (existing) return;
      // stay on this screen so several postings can be created in a row; the row turns into « Annonce »
      const job = await api.watchCreateJob(f.id);
      onJobsChanged();
      say(`Annonce créée : ${job.title || f.title || 'sans titre'}${job.company ? ` (${job.company})` : ''}.`);
    } catch (e) {
      say(cleanError(e), true);
    }
  };

  const running = busySite !== null || state.running; // a manual run from here, or a scheduled one in main
  const enabledCount = state.sites.filter((s) => s.enabled).length;

  const pendingCount = state.findings.filter((f) => (f.status === 'new' || f.status === 'queued') && f.decision === 'match' && !f.job_id && !f.duplicate_of).length;

  return (
    <main className="main">
      <div className="main-drag">
        <div className="view-title">
          <Radar size={16} />
          Veille des offres
        </div>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'offres'} className={`tab ${tab === 'offres' ? 'active' : ''}`} onClick={() => pickTab('offres')}>
            <ListChecks size={14} /> Offres trouvées {pendingCount > 0 && <span className="tab-count">{pendingCount}</span>}
          </button>
          <button role="tab" aria-selected={tab === 'sites'} className={`tab ${tab === 'sites' ? 'active' : ''}`} onClick={() => pickTab('sites')}>
            <Globe size={14} /> Sites surveillés
          </button>
          <button role="tab" aria-selected={tab === 'criteres'} className={`tab ${tab === 'criteres' ? 'active' : ''}`} onClick={() => pickTab('criteres')}>
            <SlidersHorizontal size={14} /> Ce que je recherche
          </button>
        </div>
        <span className={`view-status ${message?.error ? 'error' : ''}`} title={message?.text}>
          {message?.text ?? ''}
        </span>
        <button className="btn sm primary" disabled={running || enabledCount === 0} onClick={() => void run()} title={enabledCount ? 'Vérifie tous les sites activés et trie les nouvelles offres' : 'Active au moins un site'}>
          {running ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <RefreshCw size={12} />} {running ? 'Vérification…' : 'Vérifier maintenant'}
        </button>
      </div>
      <div className="content">
        <div className="content-inner">
          <p className="view-meta">
            {state.last_run_at ? `Dernière vérification le ${formatDateTime(state.last_run_at)}` : 'Aucune vérification pour l’instant : les vérifications automatiques démarrent après la première lancée à la main'}
            {enabledCount ? ` · ${enabledCount} site${enabledCount > 1 ? 's' : ''} actif${enabledCount > 1 ? 's' : ''} · ${scheduleLabel(state.criteria)}` : ' · aucun site actif'}
            {state.auto_today.count ? ` · ${state.auto_today.count}/${state.criteria.max_auto_per_day} évaluation(s) automatique(s) aujourd’hui` : ''}
          </p>
          {tab === 'offres' &&
            (state.sites.length === 0 ? (
              <div className="empty" style={{ height: 'auto', padding: '70px 0' }}>
                <div className="inner">
                  <h2>Aucun site surveillé</h2>
                  <p>Ajoute les pages carrières qui t’intéressent : ApplyDesk les relit à heures fixes et te signale les offres qui correspondent à ton profil.</p>
                  <button className="btn primary" style={{ marginTop: 16 }} onClick={() => pickTab('sites')}>
                    <Globe size={14} /> Ajouter un site
                  </button>
                </div>
              </div>
            ) : (
              <FindingsCard findings={state.findings} sites={state.sites} onCreateJob={createJob} onOpenJob={onOpenJob} onSetStatus={(id, status) => void setStatus(id, status)} />
            ))}
          {tab === 'sites' && (
            <SitesCard sites={state.sites} findings={state.findings} busySiteId={busySite} running={running} onSave={saveSites} onCheck={(id) => void run(id)} onOpenInApp={(id) => void api.watchOpenSite(id).catch((e: Error) => say(cleanError(e), true))} />
          )}
          {tab === 'criteres' && (
            <>
              <CriteriaCard criteria={state.criteria} onSave={saveCriteria} />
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
