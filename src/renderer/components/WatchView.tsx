import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ChevronDown, ChevronRight, Radar, RefreshCw, ScrollText } from 'lucide-react';
import type { Job, WatchCriteria, WatchFinding, WatchRunSummary, WatchSite, WatchState } from '@shared/types';
import { formatHours, nextScheduledSlot } from '@shared/schedule';
import { api } from '../api';
import { Card, formatDateTime } from './ui';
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

export function WatchView({ initial, jobs, onOpenJob, onJobsChanged }: { initial: WatchState; jobs: Job[]; onOpenJob: (id: string) => void; onJobsChanged: () => void }) {
  const [state, setState] = useState<WatchState>(initial);
  const [busySite, setBusySite] = useState<string | null>(null); // 'all' or a site id
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [logOpen, setLogOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('watch.logOpen') === '1';
    } catch {
      return false;
    }
  });
  const toggleLog = () =>
    setLogOpen((v) => {
      try {
        localStorage.setItem('watch.logOpen', v ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !v;
    });
  const timer = useRef<number | null>(null);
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
      say((e as Error).message.split('\n')[0], true);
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
      const job = existing ?? (await api.watchCreateJob(f.id));
      onJobsChanged();
      onOpenJob(job.id);
    } catch (e) {
      say((e as Error).message.split('\n')[0], true);
    }
  };

  const running = busySite !== null || state.running; // a manual run from here, or a scheduled one in main
  const enabledCount = state.sites.filter((s) => s.enabled).length;

  return (
    <main className="main">
      <div className="main-drag">
        {/* .main-drag > * is no-drag: this text-only block takes the whole left side, so it must stay a drag handle */}
        <div className="row" style={{ minWidth: 0, flex: 1, WebkitAppRegion: 'drag' } as CSSProperties}>
          <Radar size={16} />
          <strong style={{ whiteSpace: 'nowrap' }}>Veille des offres</strong>
          <span className="muted small" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {state.last_run_at ? `Dernière vérification : ${formatDateTime(state.last_run_at)}` : 'Aucune vérification pour l’instant : les vérifications automatiques démarrent après la première lancée à la main'}
            {enabledCount ? ` · ${enabledCount} site(s) actif(s) · ${scheduleLabel(state.criteria)}` : ''}
            {state.auto_today.count ? ` · ${state.auto_today.count}/${state.criteria.max_auto_per_day} évaluation(s) auto aujourd’hui` : ''}
          </span>
        </div>
        <div className="row" style={{ flex: 'none' }}>
          {message && (
            <span className="small" style={{ color: message.error ? 'var(--red)' : 'var(--text-2)', maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={message.text}>
              {message.text}
            </span>
          )}
          <button className="btn sm primary" disabled={running || enabledCount === 0} onClick={() => void run()} title={enabledCount ? 'Vérifie tous les sites activés, trie les nouvelles offres, puis évalue et génère selon les critères' : 'Active au moins un site'}>
            {busySite === 'all' || (state.running && !busySite) ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <RefreshCw size={12} />} {running ? 'Vérification en cours…' : 'Vérifier maintenant'}
          </button>
        </div>
      </div>
      <div className="content">
        <div className="content-inner">
          <CriteriaCard criteria={state.criteria} onSave={saveCriteria} />
          <SitesCard sites={state.sites} findings={state.findings} busySiteId={busySite} running={running} onSave={saveSites} onCheck={(id) => void run(id)} onOpenInApp={(id) => void api.watchOpenSite(id).catch((e: Error) => say(e.message, true))} />
          <FindingsCard findings={state.findings} sites={state.sites} onCreateJob={createJob} onOpenJob={onOpenJob} onSetStatus={(id, status) => void setStatus(id, status)} />
          <Card
            title="Journal"
            className={logOpen ? undefined : 'collapsed'}
            icon={<ScrollText size={15} />}
            actions={
              <button type="button" className="btn sm ghost" onClick={toggleLog} aria-expanded={logOpen}>
                {state.log.length ? `${state.log.length} ligne(s) · ` : ''}
                {logOpen ? 'Masquer' : 'Afficher'} {logOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
            }
          >
            {logOpen &&
              (state.log.length === 0 ? (
                <p className="muted small" style={{ padding: '8px 0' }}>Le journal des vérifications apparaîtra ici.</p>
              ) : (
                <div className="log" style={{ maxHeight: 320, marginTop: 0 }}>
                  {state.log.map((l, i) => (
                    <div key={i}>{l}</div>
                  ))}
                </div>
              ))}
          </Card>
        </div>
      </div>
    </main>
  );
}
