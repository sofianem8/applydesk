import { useMemo, useState, type CSSProperties } from 'react';
import { BriefcaseBusiness, ChevronRight, LayoutDashboard, Mail, Plus, Radar, Search, Settings } from 'lucide-react';
import type { TaskKind } from '@shared/types';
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

const RUNNING_LABEL: Partial<Record<TaskKind, string>> = {
  evaluate: 'Évaluation en cours',
  generate: 'CV et lettre en cours',
  interview: 'Préparation d’entretien',
};

/** Continuous score hue: red (≤ 30) → amber (~50) → green (≥ 80). */
function scoreHue(n: number): number {
  const t = Math.min(1, Math.max(0, (n - 30) / 50));
  return Math.round(t * 135);
}

const COLLAPSED_KEY = 'applydesk.sidebar.collapsed';

/** Sidebar sections: one per status, plus « CV express » (dossiers made from an event memo, whatever their status). */
type GroupKey = JobStatus | 'express';
const EXPRESS_HUE = 24;

function loadCollapsed(): Set<GroupKey> {
  try {
    const raw = localStorage.getItem(COLLAPSED_KEY);
    return new Set(raw ? (JSON.parse(raw) as GroupKey[]) : []);
  } catch {
    return new Set();
  }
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
  running = {},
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
  /** jobs with an AI task in flight (evaluation, generation, interview prep) */
  running?: Record<string, TaskKind>;
}) {
  const [q, setQ] = useState('');
  const [collapsed, setCollapsed] = useState<Set<GroupKey>>(loadCollapsed);
  const toggleGroup = (status: GroupKey) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      } catch {
        /* storage unavailable: the choice lasts for this session only */
      }
      return next;
    });
  // a search shows every match, even in folded sections
  const searching = q.trim().length > 0;
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = jobs.filter((j) => !needle || `${j.title} ${j.company} ${j.posting.slice(0, 400)}`.toLowerCase().includes(needle));
    const map = new Map<GroupKey, Job[]>();
    for (const j of filtered) {
      const k: GroupKey = j.origin === 'express' ? 'express' : j.status;
      map.set(k, [...(map.get(k) ?? []), j]);
    }
    // best compatibility score first; unscored postings last; ties: most recent first
    const score = (j: Job) => j.evaluations[0]?.derived.overall ?? -1;
    const byScore = (a: Job, b: Job) => score(b) - score(a) || b.created_at.localeCompare(a.created_at);
    const express = map.has('express') ? [{ status: 'express' as GroupKey, items: map.get('express')!.sort((a, b) => b.created_at.localeCompare(a.created_at)) }] : [];
    return [...express, ...GROUP_ORDER.filter((s) => map.has(s)).map((s) => ({ status: s as GroupKey, items: map.get(s)!.sort(byScore) }))];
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
            <button
              type="button"
              className={`job-group-title ${g.status === 'abandonne' ? 'muted-status' : ''} ${collapsed.has(g.status) && !searching ? 'collapsed' : ''}`}
              style={{ '--sh': g.status === 'express' ? EXPRESS_HUE : STATUS_HUE[g.status] } as CSSProperties}
              onClick={() => toggleGroup(g.status)}
              aria-expanded={!collapsed.has(g.status) || searching}
              title={collapsed.has(g.status) ? 'Déplier la section' : 'Replier la section'}
            >
              <ChevronRight size={12} className="jg-chevron" />
              <span className="jg-dot" />
              {g.status === 'express' ? 'CV express' : JOB_STATUS_LABELS[g.status]}
              {collapsed.has(g.status) && !searching && g.items.some((j) => running[j.id]) && <span className="jg-running" title="Traitement en cours dans cette section" />}
              <span className="jg-count">{g.items.length}</span>
            </button>
            {(!collapsed.has(g.status) || searching) && g.items.map((j) => {
              const ev = j.evaluations[0];
              const score = ev?.derived.overall;
              const task = running[j.id];
              const style = score != null ? ({ '--h': scoreHue(score), '--pct': `${Math.min(100, Math.max(0, score))}%` } as CSSProperties) : undefined;
              return (
                <button
                  key={j.id}
                  className={`job-item ${score != null ? 'scored' : ''} ${task ? 'running' : ''} ${j.id === selectedId ? 'active' : ''}`}
                  aria-busy={!!task}
                  style={style}
                  onClick={() => onSelect(j.id)}
                >
                  <span className="ji-title">{j.title || 'Annonce sans titre'}</span>
                  {score != null ? <span className={`score-pill ${scoreClass(score)}`}>{score}</span> : <span className="score-pill" style={{ opacity: 0.6 }}>—</span>}
                  {task ? (
                    <span className="ji-sub ji-running">
                      <span className="ji-spinner" aria-hidden />
                      {RUNNING_LABEL[task] ?? 'Traitement en cours'}…
                    </span>
                  ) : (
                    <span className="ji-sub">
                      {j.company || 'Entreprise inconnue'}{g.status === 'express' ? ` · ${JOB_STATUS_LABELS[j.status]}` : ''} · {formatDate(j.created_at)}
                    </span>
                  )}
                  {(score != null || task) && <span className="ji-meter" aria-hidden />}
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
