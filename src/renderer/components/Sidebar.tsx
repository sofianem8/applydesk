import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Archive, BriefcaseBusiness, Sparkles, ChevronRight, LayoutDashboard, Mail, Plus, Radar, Search, Settings, UserRound, X } from 'lucide-react';
import type { TaskKind } from '@shared/types';
import type { Job, JobStatus, ProfileInfo } from '@shared/types';
import { JOB_STATUS_LABELS } from '@shared/types';
import { formatDate } from './ui';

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

/** Sections that can be emptied in one click (their postings go to « Abandonné »): the ones still waiting for a decision, and the ready dossiers not sent yet. */
const CLEARABLE: ReadonlySet<string> = new Set<JobStatus>(['nouveau', 'evalue', 'genere']);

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
  onAbandonAll,
  onEvaluateAll,
  queued = [],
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
  /** moves the given postings (one whole section, as displayed) to « Abandonné » */
  onAbandonAll: (ids: string[], label: string) => void;
  /** queues every given posting for evaluation, one after the other */
  onEvaluateAll: (ids: string[]) => void;
  /** postings waiting in the evaluation queue */
  queued?: string[];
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

  const searchRef = useRef<HTMLInputElement>(null);
  // ⌘K / ⌘F : aller à la recherche
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'f')) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  return (
    <aside className="sidebar">
      <div className="sidebar-drag">
        <div className="brand">
          <span className="brand-mark">
            <BriefcaseBusiness size={13} />
          </span>
          ApplyDesk
        </div>
      </div>
      <div className="sidebar-actions">
        <div className="search">
          <Search size={13} />
          <input
            ref={searchRef}
            placeholder="Rechercher une annonce"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setQ('');
                e.currentTarget.blur();
              }
            }}
            spellCheck={false}
          />
          {q && (
            <button className="icon-btn search-clear" onClick={() => setQ('')} title="Effacer la recherche" aria-label="Effacer la recherche">
              <X size={13} />
            </button>
          )}
        </div>
        <button className="btn primary" onClick={onNew} title="Nouvelle annonce (⌘N)" aria-label="Nouvelle annonce">
          <Plus size={15} />
        </button>
      </div>
      <nav className="nav">
        <button className={`nav-item ${dashboardActive ? 'active' : ''}`} onClick={onDashboard}>
          <LayoutDashboard size={15} />
          <span>Tableau de bord</span>
        </button>
        <button className={`nav-item ${watchActive ? 'active' : ''}`} onClick={onWatch}>
          <Radar size={15} />
          <span>Veille des offres</span>
        </button>
        <button className={`nav-item ${mailActive ? 'active' : ''}`} onClick={onMail}>
          <Mail size={15} />
          <span>Courrier des recruteurs</span>
          {mailPending > 0 && (
            <span className="nav-badge" title="Réponses à confirmer">
              {mailPending}
            </span>
          )}
        </button>
      </nav>
      <div className="sidebar-sep" />
      <div className="job-list">
        {groups.length === 0 && <p className="job-list-empty">{jobs.length ? 'Aucune annonce ne correspond à cette recherche.' : 'Aucune annonce pour l’instant. Clique sur + ou colle un lien pour commencer.'}</p>}
        {groups.map((g) => {
          // a posting with an AI task in flight keeps its place: its result is still coming
          const clearable = CLEARABLE.has(g.status) ? g.items.filter((j) => !running[j.id]).map((j) => j.id) : [];
          // « À évaluer »: every posting with a text, not already being evaluated or waiting in the queue
          const evaluable = g.status === 'nouveau' ? g.items.filter((j) => j.posting.trim() && !running[j.id] && !queued.includes(j.id)).map((j) => j.id) : [];
          const label = g.status === 'express' ? 'CV express' : JOB_STATUS_LABELS[g.status];
          return (
          <div key={g.status}>
            <div className="job-group-head">
            <button
              type="button"
              className={`job-group-title ${g.status === 'abandonne' ? 'muted-status' : ''} ${collapsed.has(g.status) && !searching ? 'collapsed' : ''}`}
              style={{ '--sh': g.status === 'express' ? EXPRESS_HUE : STATUS_HUE[g.status] } as CSSProperties}
              onClick={() => toggleGroup(g.status)}
              aria-expanded={!collapsed.has(g.status) || searching}
              title={collapsed.has(g.status) ? 'Déplier la section' : 'Replier la section'}
            >
              <span className="jg-dot" />
              {label}
              <span className="jg-count">{g.items.length}</span>
              {collapsed.has(g.status) && !searching && g.items.some((j) => running[j.id]) && <span className="jg-running" title="Traitement en cours dans cette section" />}
              <ChevronRight size={12} className="jg-chevron" />
            </button>
            {evaluable.length > 0 && (
              <button
                type="button"
                className="jg-clear"
                onClick={() => {
                  if (evaluable.length > 1 && !window.confirm(`Évaluer ${evaluable.length} annonces, l’une après l’autre ? Chaque évaluation est un appel à Claude.`)) return;
                  onEvaluateAll(evaluable);
                }}
                title={`Évaluer ${evaluable.length === 1 ? 'cette annonce' : `ces ${evaluable.length} annonces`}, l’une après l’autre (les annonces sans texte sont ignorées)`}
                aria-label={`Tout évaluer dans « ${label} »`}
              >
                <Sparkles size={12} />
                Tout évaluer
              </button>
            )}
            {clearable.length > 0 && (
              <button
                type="button"
                className="jg-clear"
                onClick={() => {
                  // « Dossier prêt »: CV and letter already exist, and closing a posting can send its folder to the Trash (setting)
                  if (g.status === 'genere' && !window.confirm(`Abandonner ${clearable.length === 1 ? 'ce dossier prêt' : `ces ${clearable.length} dossiers prêts`} ? Si le réglage « Mettre le dossier de candidature à la corbeille » est activé, ${clearable.length === 1 ? 'son dossier ira' : 'leurs dossiers iront'} à la Corbeille (récupérable${clearable.length === 1 ? '' : 's'}) ; « Annuler » ne remet que le statut.`)) return;
                  onAbandonAll(clearable, label);
                }}
                title={`Passer ${clearable.length === 1 ? 'cette annonce' : `ces ${clearable.length} annonces`} en « Abandonné » (annulable juste après)`}
                aria-label={`Tout abandonner dans « ${label} »`}
              >
                <Archive size={12} />
                Tout abandonner
              </button>
            )}
            </div>
            {(!collapsed.has(g.status) || searching) && g.items.map((j) => {
              const ev = j.evaluations[0];
              const score = ev?.derived.overall;
              const task = running[j.id];
              const waiting = !task && queued.includes(j.id);
              return (
                <button
                  key={j.id}
                  className={`job-item ${task ? 'running' : ''} ${j.id === selectedId ? 'active' : ''}`}
                  aria-busy={!!task}
                  aria-current={j.id === selectedId ? 'true' : undefined}
                  style={score != null ? ({ '--h': scoreHue(score) } as CSSProperties) : undefined}
                  onClick={() => onSelect(j.id)}
                >
                  <span className="ji-main">
                    <span className="ji-title">{j.title || 'Annonce sans titre'}</span>
                    {task ? (
                      <span className="ji-sub ji-running">{RUNNING_LABEL[task] ?? 'Traitement en cours'}…</span>
                    ) : waiting ? (
                      <span className="ji-sub ji-running">En attente d’évaluation…</span>
                    ) : (
                      <span className="ji-sub">
                        {j.company || 'Entreprise à préciser'}{g.status === 'express' ? ` · ${JOB_STATUS_LABELS[j.status]}` : ''} · {formatDate(j.created_at)}
                      </span>
                    )}
                  </span>
                  {task ? <span className="ji-spinner" aria-hidden /> : score != null ? <span className="ji-score" title={`Compatibilité : ${score} / 100`}>{score}</span> : null}
                </button>
              );
            })}
          </div>
          );
        })}
      </div>
      <div className="sidebar-footer">
        <button className={`profile-chip ${profile && !profile.exists ? 'missing' : ''}`} onClick={onProfile} title="Mon profil : fiche, documents et questions">
          <span className="avatar">
            <UserRound size={15} />
          </span>
          <span className="pc-text">
            <span className="pc-title">Mon profil</span>
            <span className="pc-sub">{!profile ? 'Chargement…' : profile.exists ? `Mis à jour le ${profile.mtime ? formatDate(profile.mtime) : '?'}` : 'À configurer'}</span>
          </span>
        </button>
        <button className="icon-btn" onClick={onSettings} title="Réglages (⌘,)" aria-label="Réglages">
          <Settings size={16} />
        </button>
      </div>
    </aside>
  );
}
