import { useMemo, useState, type CSSProperties } from 'react';
import { BriefcaseBusiness, LayoutDashboard, Mail, Plus, Radar, Search, Settings } from 'lucide-react';
import type { Job, JobStatus, ProfileInfo } from '@shared/types';
import { JOB_STATUS_LABELS } from '@shared/types';
import { formatDate, scoreClass } from './ui';

const GROUP_ORDER: JobStatus[] = ['nouveau', 'evalue', 'genere', 'envoye', 'entretien', 'offre', 'refus', 'abandonne'];

/** Hue of each status header dot (HSL degrees). */
const STATUS_HUE: Record<JobStatus, number> = {
  nouveau: 210,
  evalue: 262,
  genere: 188,
  envoye: 228,
  entretien: 38,
  offre: 140,
  refus: 4,
  abandonne: 0,
};

/** Continuous score hue: red (≤ 30) → amber (~50) → green (≥ 80). */
function scoreHue(n: number): number {
  const t = Math.min(1, Math.max(0, (n - 30) / 50));
  return Math.round(t * 135);
}

export function Sidebar({
  jobs,
  selectedId,
  onSelect,
  onNew,
  onSettings,
  onProfile,
  profile,
  watchActive,
  onWatch,
  dashboardActive,
  onDashboard,
  mailActive,
  onMail,
  mailPending,
}: {
  jobs: Job[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onSettings: () => void;
  onProfile: () => void;
  profile: ProfileInfo | null;
  watchActive: boolean;
  onWatch: () => void;
  dashboardActive: boolean;
  onDashboard: () => void;
  mailActive: boolean;
  onMail: () => void;
  mailPending: number;
}) {
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = jobs.filter((j) => !needle || `${j.title} ${j.company} ${j.posting.slice(0, 400)}`.toLowerCase().includes(needle));
    const map = new Map<JobStatus, Job[]>();
    for (const j of filtered) map.set(j.status, [...(map.get(j.status) ?? []), j]);
    // best compatibility score first; unscored postings last; ties: most recent first
    const score = (j: Job) => j.evaluations[0]?.derived.overall ?? -1;
    const byScore = (a: Job, b: Job) => score(b) - score(a) || b.created_at.localeCompare(a.created_at);
    return GROUP_ORDER.filter((s) => map.has(s)).map((s) => ({ status: s, items: map.get(s)!.sort(byScore) }));
  }, [jobs, q]);

  return (
    <aside className="sidebar">
      <div className="sidebar-drag">
        <div className="brand">
          <BriefcaseBusiness size={15} />
          ApplyDesk
        </div>
      </div>
      <div className="sidebar-actions">
        <div className="search">
          <Search size={13} />
          <input placeholder="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button className="btn primary" onClick={onNew} title="Nouvelle annonce (⌘N)">
          <Plus size={14} />
        </button>
      </div>
      <div style={{ padding: '0 8px 6px' }}>
        <button className={`job-item ${dashboardActive ? 'active' : ''}`} onClick={onDashboard} style={{ gridTemplateColumns: 'auto 1fr' }}>
          <LayoutDashboard size={15} style={{ alignSelf: 'center' }} />
          <span className="ji-title">Tableau de bord</span>
        </button>
        <button className={`job-item ${watchActive ? 'active' : ''}`} onClick={onWatch} style={{ gridTemplateColumns: 'auto 1fr' }}>
          <Radar size={15} style={{ alignSelf: 'center' }} />
          <span className="ji-title">Veille des offres</span>
        </button>
        <button className={`job-item ${mailActive ? 'active' : ''}`} onClick={onMail} style={{ gridTemplateColumns: 'auto 1fr auto' }}>
          <Mail size={15} style={{ alignSelf: 'center' }} />
          <span className="ji-title">Courrier des recruteurs</span>
          {mailPending > 0 ? <span className="score-pill mid" title="Réponses à confirmer">{mailPending}</span> : <span />}
        </button>
      </div>
      <div className="job-list">
        {groups.length === 0 && <p className="muted small" style={{ padding: '18px 10px' }}>{jobs.length ? 'Aucune annonce ne correspond.' : 'Aucune annonce pour l’instant. Colle une offre pour commencer.'}</p>}
        {groups.map((g) => (
          <div key={g.status}>
            <div
              className={`job-group-title ${g.status === 'abandonne' ? 'muted-status' : ''}`}
              style={{ '--sh': STATUS_HUE[g.status] } as CSSProperties}
            >
              <span className="jg-dot" />
              {JOB_STATUS_LABELS[g.status]}
              <span className="jg-count">{g.items.length}</span>
            </div>
            {g.items.map((j) => {
              const ev = j.evaluations[0];
              const score = ev?.derived.overall;
              const style = score != null ? ({ '--h': scoreHue(score), '--pct': `${Math.min(100, Math.max(0, score))}%` } as CSSProperties) : undefined;
              return (
                <button
                  key={j.id}
                  className={`job-item ${score != null ? 'scored' : ''} ${j.id === selectedId ? 'active' : ''}`}
                  style={style}
                  onClick={() => onSelect(j.id)}
                >
                  <span className="ji-title">{j.title || 'Annonce sans titre'}</span>
                  {score != null ? <span className={`score-pill ${scoreClass(score)}`}>{score}</span> : <span className="score-pill" style={{ opacity: 0.6 }}>—</span>}
                  <span className="ji-sub">
                    {j.company || 'Entreprise inconnue'} · {formatDate(j.created_at)}
                  </span>
                  {score != null && <span className="ji-meter" aria-hidden />}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="sidebar-footer">
        <button className="profile-chip" onClick={onProfile} title={profile?.path ?? ''}>
          <span className="avatar">SM</span>
          <span>{profile?.exists ? `Fiche du ${profile.mtime ? formatDate(profile.mtime) : '?'}` : 'Fiche profil introuvable'}</span>
        </button>
        <button className="icon-btn" onClick={onSettings} title="Réglages (⌘,)">
          <Settings size={16} />
        </button>
      </div>
    </aside>
  );
}
