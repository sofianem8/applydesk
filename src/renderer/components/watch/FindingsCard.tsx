import { useMemo, useState } from 'react';
import { CalendarClock, ExternalLink, EyeOff, Landmark, ListChecks, RotateCcw, Sparkles, UserCheck } from 'lucide-react';
import type { WatchFinding, WatchSite } from '@shared/types';
import { Card, formatDate, scoreClass } from '../ui';

type Filter = 'all' | 'profile' | 'public' | 'matches' | 'new' | 'generated' | 'ignored';
type Sort = 'fit' | 'date' | 'deadline';

/** Compatibility with the profile at or above which a finding counts as « compatible » (same threshold as the triage prompt). */
const FIT_THRESHOLD = 60;
/** At or above this, the row is highlighted. */
const FIT_HIGHLIGHT = 75;

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'profile', label: 'Compatibles profil' },
  { value: 'public', label: 'Concours & public' },
  { value: 'all', label: 'Toutes' },
  { value: 'matches', label: 'Correspondances' },
  { value: 'new', label: 'Nouvelles' },
  { value: 'generated', label: 'Dossiers générés' },
  { value: 'ignored', label: 'Ignorées' },
];

const STATUS_LABELS: Record<WatchFinding['status'], string> = {
  new: 'Nouvelle',
  queued: 'En attente',
  evaluated: 'Évaluée',
  generated: 'Dossier généré',
  ignored: 'Ignorée',
  error: 'Erreur',
};

const STATUS_CLASS: Record<WatchFinding['status'], string> = {
  new: '',
  queued: 'accent',
  evaluated: 'ok',
  generated: 'ok',
  ignored: '',
  error: 'bad',
};

/** Sort key for « plus récente » : the publication date, or the discovery date when the site gives none. */
function recency(f: WatchFinding): string {
  const t = f.posted_at ? new Date(f.posted_at).getTime() : NaN;
  return Number.isNaN(t) ? f.first_seen_at : new Date(t).toISOString();
}

/** Whole days until an ISO date (negative when past), local calendar. */
function daysLeft(iso: string | null | undefined): number | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const now = new Date();
  return Math.round((new Date(y, m - 1, d).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
}

function DeadlineBadge({ deadline }: { deadline?: string | null }) {
  const n = daysLeft(deadline);
  if (n == null) return null;
  const cls = n < 0 ? '' : n <= 7 ? 'bad' : n <= 14 ? 'accent' : 'ok';
  return (
    <span className={`chip ${cls}`} title={`Date limite de candidature : ${formatDate(deadline!)}`} style={{ cursor: 'help', whiteSpace: 'nowrap', opacity: n < 0 ? 0.6 : 1 }}>
      <CalendarClock size={11} /> {n < 0 ? 'Clos' : n === 0 ? 'Aujourd’hui' : `J-${n}`}
    </span>
  );
}

function matchesFilter(f: WatchFinding, filter: Filter): boolean {
  switch (filter) {
    case 'public':
      return !!f.kind && f.status !== 'ignored';
    case 'profile':
      return (f.fit ?? -1) >= FIT_THRESHOLD;
    case 'matches':
      return f.decision === 'match';
    case 'new':
      return f.status === 'new' || f.status === 'queued';
    case 'generated':
      return f.status === 'generated';
    case 'ignored':
      return f.status === 'ignored';
    default:
      return true;
  }
}

export function FindingsCard({ findings, sites, onCreateJob, onOpenJob, onSetStatus }: { findings: WatchFinding[]; sites: WatchSite[]; onCreateJob: (f: WatchFinding) => Promise<void>; onOpenJob: (jobId: string) => void; onSetStatus: (id: string, status: WatchFinding['status']) => void }) {
  // a posting seen on several sites is shown once (the others are listed under it as « aussi sur »)
  const hiddenDups = useMemo(() => findings.filter((f) => f.duplicate_of).length, [findings]);
  const shown = useMemo(() => findings.filter((f) => !f.duplicate_of), [findings]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((x) => [x.value, shown.filter((f) => matchesFilter(f, x.value)).length])) as Record<Filter, number>, [shown]);
  // the postings that fit the profile come first: default filter when there are some, default sort otherwise
  const [filter, setFilter] = useState<Filter>(() => (counts.profile > 0 ? 'profile' : 'all'));
  const [sort, setSort] = useState<Sort>('date');
  const [creating, setCreating] = useState<string | null>(null);
  const siteName = useMemo(() => new Map(sites.map((s) => [s.id, s.name])), [sites]);
  const rows = useMemo(
    () =>
      shown
        .filter((f) => matchesFilter(f, filter))
        .sort((a, b) => {
          if (sort === 'deadline') {
            // open deadlines first, closest first; then the ones without a deadline; closed ones last
            const rank = (f: WatchFinding) => {
              const n = daysLeft(f.deadline);
              return n == null ? 1e6 : n < 0 ? 2e6 - n : n;
            };
            const d = rank(a) - rank(b);
            if (d) return d;
          }
          if (sort === 'fit') {
            // ignored postings sink, then best fit first (untriaged after judged ones), then most recent
            const ign = Number(a.status === 'ignored') - Number(b.status === 'ignored');
            if (ign) return ign;
            const d = (b.fit ?? -1) - (a.fit ?? -1);
            if (d) return d;
          }
          // most recent first: publication date when the site gives it, else the date the watch found the posting
          return recency(b).localeCompare(recency(a)) || b.first_seen_at.localeCompare(a.first_seen_at);
        }),
    [shown, filter, sort],
  );

  const create = async (f: WatchFinding) => {
    setCreating(f.id);
    try {
      await onCreateJob(f);
    } finally {
      setCreating(null);
    }
  };

  return (
    <Card title="Offres trouvées" icon={<ListChecks size={15} />} hint={shown.length ? `${shown.length} au total${hiddenDups ? ` · ${hiddenDups} doublon(s) masqué(s)` : ''}` : undefined}>
      <div className="row wrap" style={{ marginBottom: 10, justifyContent: 'space-between', gap: 8 }}>
        <div className="req-filters">
          {FILTERS.map((x) => (
            <button key={x.value} className={`chip ${filter === x.value ? 'on' : ''}`} onClick={() => setFilter(x.value)} title={x.value === 'profile' ? `Compatibilité estimée avec ton profil ≥ ${FIT_THRESHOLD}, que l’offre contienne ou non tes mots-clés` : undefined}>
              {x.value === 'profile' && <UserCheck size={12} />} {x.label} · {counts[x.value]}
            </button>
          ))}
        </div>
        <div className="req-filters">
          <button className={`chip ${sort === 'date' ? 'on' : ''}`} onClick={() => setSort('date')} title="De la plus récente à la plus ancienne (date de publication, sinon date de découverte)">
            Tri : plus récentes
          </button>
          <button className={`chip ${sort === 'fit' ? 'on' : ''}`} onClick={() => setSort('fit')} title="Les plus compatibles avec ton profil en premier">
            compatibilité
          </button>
          <button className={`chip ${sort === 'deadline' ? 'on' : ''}`} onClick={() => setSort('deadline')} title="Les dates limites de candidature les plus proches en premier">
            date limite
          </button>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="muted small" style={{ padding: '12px 0' }}>
          {shown.length === 0 ? 'Aucune offre trouvée pour l’instant : lance « Vérifier maintenant » ou attends la prochaine vérification automatique.' : 'Aucune offre dans ce filtre.'}
        </p>
      ) : (
        <table className="tbl" style={{ width: '100%', tableLayout: 'fixed' }}>
          <colgroup>
            <col />
            <col style={{ width: 130 }} />
            <col style={{ width: 100 }} />
            <col style={{ width: 128 }} />
            <col style={{ width: 118 }} />
            <col style={{ width: 58 }} />
            <col style={{ width: 150 }} />
          </colgroup>
          <thead>
            <tr>
              <th>Offre</th>
              <th>Site</th>
              <th>Dates</th>
              <th>Tri</th>
              <th>Statut</th>
              <th className="num">Score</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => (
              <tr key={f.id} className={(f.fit ?? 0) >= FIT_HIGHLIGHT && f.status !== 'ignored' ? 'finding-fit' : undefined} style={{ opacity: f.status === 'ignored' ? 0.65 : 1 }}>
                <td>
                  <a href={f.url} target="_blank" rel="noreferrer" style={{ fontWeight: 600 }} title={f.url}>
                    {f.title || 'Sans titre'}
                  </a>
                  <div className="sub">
                    {[f.company, f.location].filter(Boolean).join(' · ') || '—'}
                  </div>
                  {(f.kind === 'concours' || f.grade || f.contract || f.reference) && (
                    <div className="row" style={{ gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                      {f.kind === 'concours' && (
                        <span className="chip accent" title="Procédure de sélection (concours, liste de réserve, sélection d’agents) plutôt qu’un poste précis">
                          <Landmark size={11} /> Concours
                        </span>
                      )}
                      {f.grade && <span className="chip" title="Grade / groupe de fonctions / carrière">{f.grade}</span>}
                      {f.contract && <span className="chip">{f.contract}</span>}
                      {f.reference && <span className="sub" style={{ alignSelf: 'center' }}>Réf. {f.reference}</span>}
                    </div>
                  )}
                  {f.summary && (
                    <div className="small" style={{ marginTop: 4 }}>
                      {f.summary}
                    </div>
                  )}
                  {f.conditions && (
                    <div className="sub" style={{ marginTop: 2 }}>
                      Conditions : {f.conditions}
                    </div>
                  )}
                  {!!f.also_on?.length && (
                    <div className="sub" style={{ marginTop: 2 }}>
                      Aussi sur :{' '}
                      {f.also_on.map((a, i) => (
                        <span key={a.url}>
                          {i ? ', ' : ''}
                          <a href={a.url} target="_blank" rel="noreferrer">
                            {siteName.get(a.site_id) ?? 'autre site'}
                          </a>
                        </span>
                      ))}
                    </div>
                  )}
                  {f.snippet && !f.summary && (
                    <div className="sub" title={f.snippet} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {f.snippet}
                    </div>
                  )}
                  {f.error && (
                    <div className="small" style={{ color: 'var(--red)', marginTop: 3 }}>
                      {f.error}
                    </div>
                  )}
                </td>
                <td className="sub">{siteName.get(f.site_id) ?? '—'}</td>
                <td className="sub" style={{ whiteSpace: 'nowrap' }}>
                  <div title="Date de publication">{f.posted_at ? formatDate(f.posted_at) : '—'}</div>
                  {f.deadline && (
                    <div style={{ marginTop: 4 }}>
                      <DeadlineBadge deadline={f.deadline} />
                    </div>
                  )}
                </td>
                <td>
                  <span className={`chip ${f.decision === 'match' ? 'ok' : f.decision === 'no_match' ? 'bad' : ''}`} title={f.decision_reason || 'Pas encore triée'} style={{ cursor: 'help' }}>
                    {f.decision === 'match' ? 'Correspond' : f.decision === 'no_match' ? 'Hors cible' : 'À trier'}
                  </span>
                  {f.fit != null && (
                    <div className="row" style={{ gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                      <span className={`score-pill ${scoreClass(f.fit)}`} title="Compatibilité estimée avec ton profil (tri rapide, avant l’évaluation complète)" style={{ cursor: 'help' }}>
                        <UserCheck size={11} /> {f.fit}
                      </span>
                      {f.decision === 'match' && f.match_basis === 'profil' && (
                        <span className="chip accent" title="Repérée grâce à ton profil : elle ne contient pas tes mots-clés de recherche" style={{ cursor: 'help' }}>
                          via profil
                        </span>
                      )}
                    </div>
                  )}
                </td>
                <td>
                  <span className={`chip ${STATUS_CLASS[f.status]}`}>{STATUS_LABELS[f.status]}</span>
                </td>
                <td className="num">{f.score != null ? <span className={`score-pill ${scoreClass(f.score)}`}>{f.score}</span> : '—'}</td>
                <td>
                  <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
                    {f.job_id ? (
                      <button className="btn sm" onClick={() => onOpenJob(f.job_id!)} title="Ouvrir l’annonce créée dans ApplyDesk">
                        <ExternalLink size={12} /> Annonce
                      </button>
                    ) : (
                      <button className="btn sm primary" disabled={creating === f.id} title="Crée l’annonce à partir du texte de l’offre ; l’évaluation elle-même se lance ensuite depuis l’annonce" onClick={() => void create(f)}>
                        {creating === f.id ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <Sparkles size={12} />} Créer l’annonce
                      </button>
                    )}
                    {f.status === 'ignored' ? (
                      <button className="icon-btn" title="Rétablir" onClick={() => onSetStatus(f.id, 'new')}>
                        <RotateCcw size={14} />
                      </button>
                    ) : (
                      <button className="icon-btn" title="Ignorer" onClick={() => onSetStatus(f.id, 'ignored')}>
                        <EyeOff size={14} />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
