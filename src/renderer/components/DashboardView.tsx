import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { BarChart3, BellRing, CalendarClock, Filter, Gauge, Handshake, LayoutDashboard, PieChart, Radar, Send, Sparkles, Target, Trophy, Users } from 'lucide-react';
import type { Job, JobStatus, WatchState } from '@shared/types';
import { JOB_STATUS_LABELS } from '@shared/types';
import { Card, formatDate, scoreClass, scoreColor } from './ui';
import { computeDashboard, daysSince, RELANCE_DAYS, SCORE_BANDS, weekly, type JobFacts } from './dashboard/stats';

/* ---------- tooltip ---------- */
interface Tip {
  x: number;
  y: number;
  content: ReactNode;
}
function useTip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const bind = (content: ReactNode) => ({
    onMouseEnter: (e: React.MouseEvent) => setTip({ x: e.clientX, y: e.clientY, content }),
    onMouseMove: (e: React.MouseEvent) => setTip({ x: e.clientX, y: e.clientY, content }),
    onMouseLeave: () => setTip(null),
  });
  const node = tip ? (
    <div className="dash-tip" style={{ left: Math.min(tip.x + 14, window.innerWidth - 260), top: tip.y + 14 }}>
      {tip.content}
    </div>
  ) : null;
  return { bind, node };
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const plural = (n: number, one: string, many = one + 's') => `${n} ${n > 1 ? many : one}`;

/* ---------- KPI tile ---------- */
function Kpi({ icon, label, value, sub, tone }: { icon: ReactNode; label: string; value: ReactNode; sub?: ReactNode; tone?: 'accent' | 'good' | 'warn' }) {
  return (
    <div className={`kpi ${tone ?? ''}`}>
      <div className="kpi-label">
        <span className="kpi-icon">{icon}</span>
        {label}
      </div>
      <div className="kpi-value">{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}

/* ---------- funnel ---------- */
const FUNNEL_COLORS = ['var(--ramp-1)', 'var(--ramp-2)', 'var(--ramp-3)', 'var(--ramp-4)', 'var(--ramp-5)', 'var(--ramp-6)'];

function Funnel({ stages, bind }: { stages: Array<{ label: string; value: number; hint: string }>; bind: ReturnType<typeof useTip>['bind'] }) {
  const max = Math.max(1, stages[0]?.value ?? 1);
  return (
    <div className="funnel">
      {stages.map((s, i) => {
        const prev = i ? stages[i - 1].value : null;
        const w = s.value ? Math.max(4, (s.value / max) * 100) : 0;
        return (
          <div className="funnel-row" key={s.label} {...bind(<><b>{s.label}</b><div>{plural(s.value, 'offre')}</div>{prev != null && <div className="muted">{pct(s.value, prev)} % de l’étape précédente</div>}<div className="muted">{s.hint}</div></>)}>
            <div className="funnel-label">{s.label}</div>
            <div className="funnel-track">
              <div className="funnel-bar" style={{ width: `${w}%`, background: FUNNEL_COLORS[i] }} />
              <span className="funnel-value">{s.value}</span>
            </div>
            <div className="funnel-conv">{prev != null ? (prev ? `${pct(s.value, prev)} %` : '—') : ''}</div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- weekly activity (grouped bars) ---------- */
const SERIES = [
  { key: 'evaluated', label: 'Évaluées', color: 'var(--series-1)' },
  { key: 'sent', label: 'Envoyées', color: 'var(--series-2)' },
  { key: 'interviews', label: 'Entretiens', color: 'var(--series-3)' },
] as const;

function WeeklyChart({ facts, bind }: { facts: JobFacts[]; bind: ReturnType<typeof useTip>['bind'] }) {
  const data = useMemo(() => weekly(facts, 10), [facts]);
  const W = 640;
  const H = 210;
  const pad = { l: 26, r: 8, t: 10, b: 26 };
  const max = Math.max(2, ...data.flatMap((d) => [d.evaluated, d.sent, d.interviews]));
  const ticks = max <= 4 ? Array.from({ length: max + 1 }, (_, i) => i) : [0, Math.round(max / 2), max];
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const slot = (W - pad.l - pad.r) / data.length;
  const bw = Math.min(12, (slot - 10) / 3);
  return (
    <>
      <div className="legend">
        {SERIES.map((s) => (
          <span key={s.key}>
            <i style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Activité par semaine">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis' : 'grid'} />
            <text x={pad.l - 6} y={y(t) + 3.5} textAnchor="end" className="tick">
              {t}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x0 = pad.l + i * slot + (slot - bw * 3 - 4) / 2;
          const isNow = i === data.length - 1;
          return (
            <g key={i}>
              <rect
                x={pad.l + i * slot}
                y={pad.t}
                width={slot}
                height={H - pad.t - pad.b}
                className="hit"
                {...bind(
                  <>
                    <b>Semaine du {d.start.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}</b>
                    {SERIES.map((s) => (
                      <div key={s.key} className="tip-row">
                        <i style={{ background: s.color }} />
                        {s.label} <b style={{ marginLeft: 'auto' }}>{d[s.key]}</b>
                      </div>
                    ))}
                  </>,
                )}
              />
              {SERIES.map((s, k) => {
                const v = d[s.key];
                if (!v) return null;
                const top = y(v);
                const h = y(0) - top;
                const x = x0 + k * (bw + 2);
                return <path key={s.key} d={`M${x},${y(0)} V${top + 3} Q${x},${top} ${x + 3},${top} H${x + bw - 3} Q${x + bw},${top} ${x + bw},${top + 3} V${y(0)} Z`} fill={s.color} pointerEvents="none" style={{ opacity: h > 0 ? 1 : 0 }} />;
              })}
              <text x={pad.l + i * slot + slot / 2} y={H - 8} textAnchor="middle" className={`tick ${isNow ? 'now' : ''}`}>
                {isNow ? 'Cette sem.' : d.start.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }).replace('.', '')}
              </text>
            </g>
          );
        })}
      </svg>
    </>
  );
}

/* ---------- donut by status ---------- */
const STATUS_COLORS: Record<JobStatus, string> = {
  nouveau: 'var(--ramp-1)',
  evalue: 'var(--ramp-2)',
  genere: 'var(--ramp-4)',
  envoye: 'var(--ramp-6)',
  entretien: 'var(--series-3)',
  offre: 'var(--good)',
  refus: 'var(--critical)',
  abandonne: 'var(--neutral)',
};
const STATUS_ORDER: JobStatus[] = ['nouveau', 'evalue', 'genere', 'envoye', 'entretien', 'offre', 'refus', 'abandonne'];

function StatusDonut({ jobs, bind, onPick }: { jobs: Job[]; bind: ReturnType<typeof useTip>['bind']; onPick: (s: JobStatus) => void }) {
  const counts = STATUS_ORDER.map((s) => ({ s, n: jobs.filter((j) => j.status === s).length })).filter((c) => c.n);
  const total = jobs.length;
  const R = 70;
  const r = 48;
  const C = 90;
  let acc = 0;
  const arc = (a0: number, a1: number) => {
    const p = (a: number, rad: number) => [C + rad * Math.sin(a), C - rad * Math.cos(a)];
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const [x0, y0] = p(a0, R);
    const [x1, y1] = p(a1, R);
    const [x2, y2] = p(a1, r);
    const [x3, y3] = p(a0, r);
    return `M${x0},${y0} A${R},${R} 0 ${large} 1 ${x1},${y1} L${x2},${y2} A${r},${r} 0 ${large} 0 ${x3},${y3} Z`;
  };
  return (
    <div className="donut-wrap">
      <svg viewBox="0 0 180 180" className="donut" role="img" aria-label="Répartition par statut">
        {total === 0 && <circle cx={C} cy={C} r={(R + r) / 2} fill="none" stroke="var(--border-2)" strokeWidth={R - r} />}
        {counts.map(({ s, n }) => {
          const a0 = (acc / total) * Math.PI * 2;
          acc += n;
          const a1 = (acc / total) * Math.PI * 2 - (counts.length > 1 ? 0.0001 : 0);
          const d = counts.length === 1 ? `M${C},${C - R} A${R},${R} 0 1 1 ${C - 0.01},${C - R} L${C - 0.01},${C - r} A${r},${r} 0 1 0 ${C},${C - r} Z` : arc(a0, a1);
          return <path key={s} d={d} fill={STATUS_COLORS[s]} stroke="var(--card)" strokeWidth={2} className="donut-seg" onClick={() => onPick(s)} {...bind(<><b>{JOB_STATUS_LABELS[s]}</b><div>{plural(n, 'offre')} · {pct(n, total)} %</div></>)} />;
        })}
        <text x={C} y={C - 2} textAnchor="middle" className="donut-total">
          {total}
        </text>
        <text x={C} y={C + 16} textAnchor="middle" className="donut-caption">
          offres suivies
        </text>
      </svg>
      <div className="donut-legend">
        {counts.map(({ s, n }) => (
          <button key={s} className="donut-legend-row" onClick={() => onPick(s)}>
            <i style={{ background: STATUS_COLORS[s] }} />
            <span>{JOB_STATUS_LABELS[s]}</span>
            <b>{n}</b>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- score histogram ---------- */
function ScoreHistogram({ facts, bind }: { facts: JobFacts[]; bind: ReturnType<typeof useTip>['bind'] }) {
  const bands = SCORE_BANDS.map((b) => {
    const items = facts.filter((f) => f.score != null && f.score >= b.min && f.score <= b.max);
    return { ...b, items, sent: items.filter((f) => f.depth >= 3).length };
  });
  const max = Math.max(1, ...bands.map((b) => b.items.length));
  return (
    <div className="hist">
      {bands.map((b) => {
        const color = scoreColor(b.min);
        return (
          <div
            className="hist-col"
            key={b.label}
            {...bind(
              <>
                <b>Score {b.label}</b>
                <div>
                  {plural(b.items.length, 'offre')}, dont {plural(b.sent, 'envoyée')}
                </div>
                {b.items.slice(0, 6).map((f) => (
                  <div key={f.job.id} className="muted">
                    {f.score} · {f.job.company || '—'}
                  </div>
                ))}
              </>,
            )}
          >
            <span className="hist-count">{b.items.length || ''}</span>
            <div className="hist-bar-zone">
              <div className="hist-bar" style={{ height: `${(b.items.length / max) * 100}%`, background: color }}>
                {b.sent > 0 && <div className="hist-sent" style={{ height: `${(b.sent / b.items.length) * 100}%` }} />}
              </div>
            </div>
            <span className="hist-label">{b.label}</span>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- view ---------- */
export function DashboardView({ jobs, watch, onOpenJob }: { jobs: Job[]; watch: WatchState | undefined; onOpenJob: (id: string) => void }) {
  const d = useMemo(() => computeDashboard(jobs, watch), [jobs, watch]);
  const { bind, node } = useTip();
  const [statusFilter, setStatusFilter] = useState<JobStatus | null>(null);

  const funnel = [
    { label: 'Offres suivies', value: d.total, hint: 'Annonces collées ou importées par la veille' },
    { label: 'Évaluées', value: d.evaluated, hint: 'Score et analyse obtenus' },
    { label: 'Dossier prêt', value: d.ready, hint: 'CV et lettre générés' },
    { label: 'Envoyées', value: d.sent, hint: 'Statut « Envoyée » ou plus loin (un refus compte comme envoyée)' },
    { label: 'Entretiens', value: d.interviews, hint: 'Statut « Entretien » atteint au moins une fois' },
    { label: 'Offres', value: d.offers, hint: 'Statut « Offre reçue »' },
  ];

  const sentList = d.facts
    .filter((f) => (statusFilter ? f.job.status === statusFilter : f.depth >= 3))
    .sort((a, b) => (b.sentAt ?? b.job.updated_at).localeCompare(a.sentAt ?? a.job.updated_at));

  // An answer = an interview obtained or a refusal received.
  const responseRate = pct(d.facts.filter((f) => f.depth >= 4 || f.job.status === 'refus').length, d.sent);

  return (
    <main className="main">
      <div className="main-drag">
        <div className="row" style={{ minWidth: 0, flex: 1, WebkitAppRegion: 'drag' } as CSSProperties}>
          <LayoutDashboard size={16} />
          <strong>Tableau de bord</strong>
          <span className="muted small">
            {plural(d.total, 'offre suivie', 'offres suivies')} · {plural(d.sent, 'candidature envoyée', 'candidatures envoyées')}
          </span>
        </div>
      </div>
      <div className="content">
        <div className="content-inner dash">
          <div className="kpis">
            <Kpi icon={<Send size={14} />} tone="accent" label="Candidatures envoyées" value={d.sent} sub={d.sentThisWeek ? `+${d.sentThisWeek} cette semaine` : 'Aucune cette semaine'} />
            <Kpi icon={<Users size={14} />} tone="good" label="Entretiens décrochés" value={d.interviews} sub={d.sent ? `${pct(d.interviews, d.sent)} % des candidatures` : '—'} />
            <Kpi icon={<Trophy size={14} />} label="Offres reçues" value={d.offers} sub={d.interviews ? `${pct(d.offers, d.interviews)} % des entretiens` : '—'} />
            <Kpi icon={<CalendarClock size={14} />} tone={d.toFollowUp.length ? 'warn' : undefined} label="En attente de réponse" value={d.waiting.length} sub={d.toFollowUp.length ? `${plural(d.toFollowUp.length, 'à relancer', 'à relancer')} (≥ ${RELANCE_DAYS} j)` : 'Rien à relancer'} />
            <Kpi icon={<Gauge size={14} />} label="Score moyen" value={d.avgScore ?? '—'} sub={d.avgScoreSent != null ? `${d.avgScoreSent} sur les envoyées` : 'sur les offres évaluées'} />
            <Kpi icon={<Handshake size={14} />} label="Taux de réponse" value={d.sent ? `${responseRate} %` : '—'} sub={`${d.refused} refus · ${d.avgDaysToInterview != null ? `${d.avgDaysToInterview} j avant entretien` : 'délai inconnu'}`} />
          </div>

          <div className="dash-grid">
            <Card title="Entonnoir de candidature" icon={<Filter size={15} />} hint="% = passage depuis l’étape précédente" className="span-2">
              <Funnel stages={funnel} bind={bind} />
            </Card>

            <Card title="Activité par semaine" icon={<BarChart3 size={15} />} hint="10 dernières semaines" className="span-2">
              <WeeklyChart facts={d.facts} bind={bind} />
            </Card>

            <Card title="Où en sont mes offres" icon={<PieChart size={15} />} hint="Clic : filtrer la liste">
              <StatusDonut jobs={jobs} bind={bind} onPick={(s) => setStatusFilter((cur) => (cur === s ? null : s))} />
            </Card>

            <Card title="Scores des offres" icon={<Target size={15} />} hint="Partie hachurée : envoyées">
              <ScoreHistogram facts={d.facts} bind={bind} />
            </Card>

            <Card title="Veille automatique" icon={<Radar size={15} />} className="span-2">
              <div className="watch-strip">
                <div>
                  <b>{d.watch.seen}</b>
                  <span>offres repérées</span>
                </div>
                <div className="arrow">→</div>
                <div>
                  <b>{d.watch.matched}</b>
                  <span>compatibles</span>
                </div>
                <div className="arrow">→</div>
                <div>
                  <b>{d.watch.auto}</b>
                  <span>évaluées ou dossier prêt</span>
                </div>
                <div className="watch-meter">
                  <div style={{ width: `${pct(d.watch.matched, d.watch.seen)}%` }} />
                </div>
                <span className="muted small">{d.watch.seen ? `${pct(d.watch.matched, d.watch.seen)} % des offres repérées collent à ton profil ou tes critères` : 'Lance une première vérification dans « Veille des offres ».'}</span>
              </div>
            </Card>

            <Card
              title={statusFilter ? `Offres « ${JOB_STATUS_LABELS[statusFilter]} »` : 'Suivi des candidatures envoyées'}
              icon={statusFilter ? <Sparkles size={15} /> : <BellRing size={15} />}
              className="span-2"
              actions={statusFilter ? <button className="btn sm ghost" onClick={() => setStatusFilter(null)}>Voir les envoyées</button> : undefined}
            >
              {sentList.length === 0 ? (
                <p className="muted small" style={{ margin: 0 }}>
                  {statusFilter ? 'Aucune offre avec ce statut.' : 'Aucune candidature envoyée pour l’instant. Passe une offre en « Envoyée » avec le sélecteur de statut en haut à droite de l’annonce.'}
                </p>
              ) : (
                <table className="dash-table">
                  <thead>
                    <tr>
                      <th>Entreprise · poste</th>
                      <th>Score</th>
                      <th>Envoyée le</th>
                      <th>Depuis</th>
                      <th>Statut</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sentList.map((f) => {
                      const days = f.sentAt ? daysSince(f.sentAt) : null;
                      const late = f.job.status === 'envoye' && days != null && days >= RELANCE_DAYS;
                      return (
                        <tr key={f.job.id} onClick={() => onOpenJob(f.job.id)}>
                          <td>
                            <div className="t-company">{f.job.company || 'Entreprise inconnue'}</div>
                            <div className="t-title">{f.job.title || 'Annonce sans titre'}</div>
                          </td>
                          <td>{f.score != null ? <span className={`score-pill ${scoreClass(f.score)}`}>{f.score}</span> : '—'}</td>
                          <td className="nowrap" title={f.sentInferred ? 'Date approximative : dernière modification de l’offre (avant l’historique des statuts)' : undefined}>
                            {f.sentAt ? `${f.sentInferred ? '≈ ' : ''}${formatDate(f.sentAt)}` : '—'}
                          </td>
                          <td className="nowrap">{days != null ? `${days} j` : '—'}</td>
                          <td>
                            <span className="status-dot">
                              <i style={{ background: STATUS_COLORS[f.job.status] }} />
                              {JOB_STATUS_LABELS[f.job.status]}
                            </span>
                            {late && <span className="chip warn" style={{ marginLeft: 6 }}>À relancer</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        </div>
      </div>
      {node}
    </main>
  );
}
