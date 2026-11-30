import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, CalendarDays, ExternalLink, EyeOff, Filter as FilterIcon, Landmark, ListChecks, RotateCcw, Search, Sparkles, UserCheck, X } from 'lucide-react';
import type { WatchFinding, WatchSite } from '@shared/types';
import { Card, formatDate, scoreClass } from '../ui';

type Filter = 'all' | 'profile' | 'public' | 'events' | 'matches' | 'new' | 'created' | 'ignored';
type Sort = 'fit' | 'date' | 'deadline';

/** Compatibility with the profile at or above which a finding counts as « compatible » (same threshold as the triage prompt). */
const FIT_THRESHOLD = 60;
/** At or above this, the row is highlighted. */
const FIT_HIGHLIGHT = 75;

/** The best prediction of the full evaluation's score: the pre-check (whole posting) when it ran, else the triage (title + snippet). */
function predicted(f: WatchFinding): number | null {
  return f.estimate ?? f.fit ?? null;
}

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'profile', label: 'Compatibles profil' },
  { value: 'public', label: 'Concours & public' },
  { value: 'events', label: 'Événements' },
  { value: 'all', label: 'Toutes' },
  { value: 'matches', label: 'Correspondances' },
  { value: 'new', label: 'Nouvelles' },
  { value: 'created', label: 'Annonces créées' },
  { value: 'ignored', label: 'Masquées' },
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

function DeadlineBadge({ deadline, registration = false }: { deadline?: string | null; registration?: boolean }) {
  const n = daysLeft(deadline);
  if (n == null) return null;
  const cls = n < 0 ? '' : n <= 7 ? 'bad' : n <= 14 ? 'accent' : 'ok';
  const prefix = registration ? 'Inscr. ' : '';
  return (
    <span className={`chip ${cls}`} title={`${registration ? 'Date limite d’inscription' : 'Date limite de candidature'} : ${formatDate(deadline!)}`} style={{ cursor: 'help', whiteSpace: 'nowrap', opacity: n < 0 ? 0.6 : 1 }}>
      <CalendarClock size={11} /> {prefix}{n < 0 ? 'Clos' : n === 0 ? 'Aujourd’hui' : `J-${n}`}
    </span>
  );
}

/** Day of a recruiting event: date, and J-n while it is near. */
function EventDateBadge({ date }: { date: string }) {
  const n = daysLeft(date);
  if (n == null) return null;
  const cls = n < 0 ? '' : n <= 7 ? 'accent' : 'ok';
  return (
    <span className={`chip ${cls}`} title={`Date de l’événement : ${formatDate(date)}`} style={{ cursor: 'help', whiteSpace: 'nowrap', opacity: n < 0 ? 0.6 : 1 }}>
      <CalendarDays size={11} /> {n < 0 ? 'Passé' : n === 0 ? 'Aujourd’hui' : n <= 14 ? `J-${n}` : formatDate(date)}
    </span>
  );
}

type Col = 'site' | 'dates' | 'tri' | 'status' | 'score';
type ColFilters = Partial<Record<Col, string[]>>;

/** What the table shows: kept in localStorage so the view survives opening a posting and coming back. */
interface ViewState {
  filter?: Filter;
  sort?: Sort;
  cols?: ColFilters;
  q?: string;
}
const VIEW_KEY = 'watch.findings.view';

function readView(): ViewState {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}') as ViewState;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function writeView(v: ViewState): void {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

/** The value(s) of a finding for a column filter (one value per row, so options are disjoint). */
function colValue(f: WatchFinding, col: Col): string {
  switch (col) {
    case 'site':
      return f.site_id;
    case 'dates': {
      const n = daysLeft(f.deadline ?? (f.kind === 'evenement' ? f.event_date : null));
      return n == null ? 'none' : n < 0 ? 'closed' : n <= 7 ? 'd7' : n <= 30 ? 'd30' : 'later';
    }
    case 'tri':
      return f.decision === 'match' ? 'match' : f.decision === 'no_match' ? 'no_match' : 'pending';
    case 'status':
      return f.status;
    case 'score':
      return f.score == null ? 'none' : f.score >= 75 ? 'high' : f.score >= 60 ? 'mid' : 'low';
  }
}

const COL_OPTIONS: Record<Exclude<Col, 'site'>, Array<{ value: string; label: string }>> = {
  dates: [
    { value: 'd7', label: 'Date limite (ou événement) dans 7 jours ou moins' },
    { value: 'd30', label: 'Date limite dans 8 à 30 jours' },
    { value: 'later', label: 'Date limite dans plus de 30 jours' },
    { value: 'closed', label: 'Candidatures closes' },
    { value: 'none', label: 'Sans date limite' },
  ],
  tri: [
    { value: 'match', label: 'Correspond' },
    { value: 'no_match', label: 'Hors cible' },
    { value: 'pending', label: 'À trier' },
  ],
  status: (Object.keys(STATUS_LABELS) as Array<WatchFinding['status']>).map((v) => ({ value: v, label: STATUS_LABELS[v] })),
  score: [
    { value: 'high', label: '75 et plus' },
    { value: 'mid', label: '60 à 74' },
    { value: 'low', label: 'Moins de 60' },
    { value: 'none', label: 'Pas encore évaluée' },
  ],
};

function matchesQuery(f: WatchFinding, q: string): boolean {
  const words = q.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [f.title, f.company, f.location, f.summary, f.snippet, f.grade, f.reference, f.kind === 'evenement' ? 'événement evenement' : '', f.event_format].filter(Boolean).join(' ').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return words.every((w) => hay.includes(w));
}

/** A column header that opens a checklist of the column's values (with counts); a value-less list means no filter. */
function HeaderFilter({ label, col, options, counts, selected, open, onOpen, onChange, align = 'left' }: { label: string; col: Col; options: Array<{ value: string; label: string }>; counts: Map<string, number>; selected: string[]; open: boolean; onOpen: (c: Col | null) => void; onChange: (values: string[]) => void; align?: 'left' | 'right' }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOpen(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onOpen(null);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open, onOpen]);
  const active = selected.length > 0;
  const toggle = (v: string) => onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v]);
  return (
    <div className="th-filter" ref={ref} style={{ justifyContent: align === 'right' ? 'flex-end' : undefined }}>
      <button type="button" className={`th-filter-btn ${active ? 'on' : ''}`} onClick={() => onOpen(open ? null : col)} aria-expanded={open} title={active ? `Filtré : ${selected.length} valeur(s) — cliquer pour modifier` : `Filtrer par ${label.toLowerCase()}`}>
        {label}
        <FilterIcon size={11} fill={active ? 'currentColor' : 'none'} />
        {active && <span className="th-filter-count">{selected.length}</span>}
      </button>
      {open && (
        <div className={`th-pop ${align}`} role="dialog">
          {options.map((o) => (
            <label key={o.value} className="th-pop-item">
              <input type="checkbox" checked={selected.includes(o.value)} onChange={() => toggle(o.value)} />
              <span className="th-pop-label">{o.label}</span>
              <span className="muted">{counts.get(o.value) ?? 0}</span>
            </label>
          ))}
          <div className="th-pop-foot">
            <button type="button" className="btn sm ghost" disabled={!active} onClick={() => onChange([])}>
              Tout afficher
            </button>
            <button type="button" className="btn sm" onClick={() => onOpen(null)}>
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A posting already handled: turned into an application (« Créer l'annonce ») or hidden by the user. */
function isHandled(f: WatchFinding): boolean {
  return !!f.job_id || f.status === 'ignored';
}

function matchesFilter(f: WatchFinding, filter: Filter): boolean {
  // handled postings only appear in their own two lists
  if (filter === 'created') return !!f.job_id;
  if (filter === 'ignored') return f.status === 'ignored' && !f.job_id;
  if (isHandled(f)) return false;
  switch (filter) {
    case 'public':
      return f.kind === 'offre' || f.kind === 'concours';
    case 'events':
      return f.kind === 'evenement';
    case 'profile':
      return (predicted(f) ?? -1) >= FIT_THRESHOLD;
    case 'matches':
      return f.decision === 'match';
    case 'new':
      return f.status === 'new' || f.status === 'queued';
    default:
      return true;
  }
}

export function FindingsCard({ findings, sites, onCreateJob, onOpenJob, onSetStatus }: { findings: WatchFinding[]; sites: WatchSite[]; onCreateJob: (f: WatchFinding) => Promise<void>; onOpenJob: (jobId: string) => void; onSetStatus: (id: string, status: WatchFinding['status']) => void }) {
  // a posting seen on several sites is shown once (the others are listed under it as « aussi sur »)
  const hiddenDups = useMemo(() => findings.filter((f) => f.duplicate_of).length, [findings]);
  const shown = useMemo(() => findings.filter((f) => !f.duplicate_of), [findings]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((x) => [x.value, shown.filter((f) => matchesFilter(f, x.value)).length])) as Record<Filter, number>, [shown]);
  // the postings that fit the profile come first: default filter when there are some; the user's last view wins
  const [saved] = useState<ViewState>(readView);
  const [filter, setFilter] = useState<Filter>(() => (saved.filter && FILTERS.some((x) => x.value === saved.filter) ? saved.filter : counts.profile > 0 ? 'profile' : 'all'));
  const [sort, setSort] = useState<Sort>(saved.sort ?? 'date');
  const [cols, setCols] = useState<ColFilters>(saved.cols ?? {});
  const [q, setQ] = useState<string>(saved.q ?? '');
  const [openCol, setOpenCol] = useState<Col | null>(null);
  useEffect(() => writeView({ filter, sort, cols, q }), [filter, sort, cols, q]);
  const [creating, setCreating] = useState<Set<string>>(() => new Set());
  const siteName = useMemo(() => new Map(sites.map((s) => [s.id, s.name])), [sites]);
  const siteOptions = useMemo(() => {
    const ids = new Set(shown.map((f) => f.site_id));
    for (const id of cols.site ?? []) ids.add(id);
    return [...ids].map((id) => ({ value: id, label: siteName.get(id) ?? 'Site supprimé' })).sort((a, b) => a.label.localeCompare(b.label, 'fr'));
  }, [shown, siteName, cols.site]);
  const activeCols = (Object.keys(cols) as Col[]).filter((c) => cols[c]?.length);
  const passesCols = (f: WatchFinding, except?: Col) => activeCols.every((c) => c === except || cols[c]!.includes(colValue(f, c)));
  const base = useMemo(() => shown.filter((f) => matchesFilter(f, filter) && matchesQuery(f, q)), [shown, filter, q]);
  // counts in each header list ignore that column's own filter, so other values stay reachable
  const colCounts = (col: Col) => {
    const m = new Map<string, number>();
    for (const f of base) if (passesCols(f, col)) m.set(colValue(f, col), (m.get(colValue(f, col)) ?? 0) + 1);
    return m;
  };
  const setCol = (col: Col, values: string[]) => setCols((c) => ({ ...c, [col]: values }));
  const rows = useMemo(
    () =>
      base
        .filter((f) => passesCols(f))
        .sort((a, b) => {
          if (sort === 'deadline') {
            // open deadlines first, closest first; then the ones without a deadline; closed ones last
            const rank = (f: WatchFinding) => {
              const n = daysLeft(f.deadline ?? (f.kind === 'evenement' ? f.event_date : null));
              return n == null ? 1e6 : n < 0 ? 2e6 - n : n;
            };
            const d = rank(a) - rank(b);
            if (d) return d;
          }
          if (sort === 'fit') {
            // ignored postings sink, then best fit first (untriaged after judged ones), then most recent
            const ign = Number(a.status === 'ignored') - Number(b.status === 'ignored');
            if (ign) return ign;
            const d = (predicted(b) ?? -1) - (predicted(a) ?? -1);
            if (d) return d;
          }
          // most recent first: publication date when the site gives it, else the date the watch found the posting
          return recency(b).localeCompare(recency(a)) || b.first_seen_at.localeCompare(a.first_seen_at);
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base, cols, sort],
  );
  const hasColFilters = activeCols.length > 0 || q.trim() !== '';

  const create = async (f: WatchFinding) => {
    setCreating((s) => new Set(s).add(f.id));
    try {
      await onCreateJob(f);
    } finally {
      setCreating((s) => {
        const n = new Set(s);
        n.delete(f.id);
        return n;
      });
    }
  };

  const header = (label: string, col: Col, align?: 'left' | 'right') => (
    <HeaderFilter label={label} col={col} align={align} options={col === 'site' ? siteOptions : COL_OPTIONS[col]} counts={colCounts(col)} selected={cols[col] ?? []} open={openCol === col} onOpen={setOpenCol} onChange={(v) => setCol(col, v)} />
  );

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
      <div className="row wrap" style={{ marginBottom: 10, gap: 8 }}>
        <div className="search-field">
          <Search size={13} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher (titre, employeur, lieu, résumé…)" />
          {q && (
            <button type="button" className="icon-btn" title="Effacer" onClick={() => setQ('')}>
              <X size={12} />
            </button>
          )}
        </div>
        {hasColFilters && (
          <button
            type="button"
            className="btn sm ghost"
            onClick={() => {
              setCols({});
              setQ('');
            }}
            title="Retire la recherche et les filtres des colonnes (le filtre rapide ci-dessus reste)"
          >
            <X size={12} /> Effacer les filtres de colonnes
          </button>
        )}
        <span className="muted small" style={{ marginLeft: 'auto' }}>
          {rows.length} affichée(s) · clique sur un en-tête de colonne pour filtrer
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="muted small" style={{ padding: '12px 0' }}>
          {shown.length === 0 ? 'Aucune offre trouvée pour l’instant : lance « Vérifier maintenant » ou attends la prochaine vérification automatique.' : hasColFilters ? 'Aucune offre avec ces filtres : modifie ou efface les filtres de colonnes.' : 'Aucune offre dans ce filtre.'}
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
              <th>{header('Site', 'site')}</th>
              <th>{header('Dates', 'dates')}</th>
              <th>{header('Tri', 'tri')}</th>
              <th>{header('Statut', 'status')}</th>
              <th className="num">{header('Score', 'score', 'right')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => (
              <tr key={f.id} className={(predicted(f) ?? 0) >= FIT_HIGHLIGHT && f.status !== 'ignored' ? 'finding-fit' : undefined} style={{ opacity: f.status === 'ignored' ? 0.65 : 1 }}>
                <td>
                  <a href={f.url} target="_blank" rel="noreferrer" style={{ fontWeight: 600 }} title={f.url}>
                    {f.title || 'Sans titre'}
                  </a>
                  <div className="sub">
                    {[f.company, f.location].filter(Boolean).join(' · ') || '—'}
                  </div>
                  {(f.kind === 'concours' || f.kind === 'evenement' || f.grade || f.contract || f.reference) && (
                    <div className="row" style={{ gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                      {f.kind === 'evenement' && (
                        <span className="chip accent" title="Événement de recrutement (journée de recrutement, salon, forum, portes ouvertes) : pas un poste, jamais évalué automatiquement">
                          <CalendarDays size={11} /> Événement
                        </span>
                      )}
                      {f.kind === 'evenement' && f.event_format && <span className="chip">{f.event_format}</span>}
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
                  {f.kind === 'evenement' && f.event_date && (
                    <div style={{ marginTop: 4 }}>
                      <EventDateBadge date={f.event_date} />
                    </div>
                  )}
                  {f.deadline && (
                    <div style={{ marginTop: 4 }}>
                      <DeadlineBadge deadline={f.deadline} registration={f.kind === 'evenement'} />
                    </div>
                  )}
                </td>
                <td>
                  <span className={`chip ${f.decision === 'match' ? 'ok' : f.decision === 'no_match' ? 'bad' : ''}`} title={f.decision_reason || 'Pas encore triée'} style={{ cursor: 'help' }}>
                    {f.decision === 'match' ? 'Correspond' : f.decision === 'no_match' ? 'Hors cible' : 'À trier'}
                  </span>
                  {predicted(f) != null && (
                    <div className="row" style={{ gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                      <span
                        className={`score-pill ${scoreClass(predicted(f)!)}`}
                        title={
                          f.estimate != null
                            ? `Score prévu de l’évaluation complète, estimé sur l’annonce entière par le pré-contrôle${f.fit != null ? ` (le tri, sur le titre seul, disait ${f.fit})` : ''}`
                            : 'Score prévu de l’évaluation complète, estimé au tri sur le titre et un court extrait seulement (étalonné sur les offres déjà évaluées) : le pré-contrôle l’affinera sur l’annonce entière'
                        }
                        style={{ cursor: 'help' }}
                      >
                        <UserCheck size={11} /> {f.estimate != null ? f.estimate : `~${f.fit}`}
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
                    ) : f.kind === 'evenement' ? (
                      <a className="btn sm primary" href={f.url} target="_blank" rel="noreferrer" title="Ouvrir la page de l’événement (programme, inscription)">
                        <ExternalLink size={12} /> S’inscrire
                      </a>
                    ) : (
                      <button className="btn sm primary" disabled={creating.has(f.id)} title="Crée l’annonce à partir du texte de l’offre, sans quitter la veille (tu peux en créer plusieurs d’affilée) ; l’évaluation se lance ensuite depuis l’annonce" onClick={() => void create(f)}>
                        {creating.has(f.id) ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <Sparkles size={12} />} Créer l’annonce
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
