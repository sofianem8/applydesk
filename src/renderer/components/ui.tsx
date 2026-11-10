import { useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Info, XCircle } from 'lucide-react';

function readCollapsed(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(`card.collapsed.${key}`);
    return v == null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}

/**
 * A titled card. With `collapseKey`, the title becomes a toggle and the collapsed state is remembered
 * (localStorage, per key); a collapsed card shows only its title and hint, not its actions or body.
 */
export function Card({ title, icon, hint, actions, children, className, collapseKey, defaultCollapsed = false }: { title?: string; icon?: ReactNode; hint?: string; actions?: ReactNode; children: ReactNode; className?: string; collapseKey?: string; defaultCollapsed?: boolean }) {
  const [collapsed, setCollapsed] = useState<boolean>(() => (collapseKey ? readCollapsed(collapseKey, defaultCollapsed) : false));
  const toggle = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(`card.collapsed.${collapseKey}`, c ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !c;
    });
  const isCollapsed = !!collapseKey && collapsed;
  return (
    <section className={`card ${isCollapsed ? 'collapsed' : ''} ${className ?? ''}`}>
      {(title || actions) && (
        <div className="card-title">
          {collapseKey ? (
            <h2>
              <button type="button" className="card-toggle" onClick={toggle} aria-expanded={!isCollapsed} title={isCollapsed ? 'Déplier' : 'Réduire'}>
                {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                {icon}
                {title}
              </button>
            </h2>
          ) : (
            <h2>
              {icon}
              {title}
            </h2>
          )}
          {hint && (!actions || isCollapsed) && <span className="hint">{hint}</span>}
          {!isCollapsed && actions}
        </div>
      )}
      {!isCollapsed && children}
    </section>
  );
}

export function Callout({ kind = 'warn', children }: { kind?: 'warn' | 'info' | 'ok' | 'bad'; children: ReactNode }) {
  const Icon = kind === 'info' ? Info : kind === 'ok' ? CheckCircle2 : kind === 'bad' ? XCircle : AlertTriangle;
  return (
    <div className={`callout ${kind}`}>
      <Icon size={15} />
      <div>{children}</div>
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? 'active' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function scoreClass(n: number): 'good' | 'mid' | 'low' {
  return n >= 70 ? 'good' : n >= 45 ? 'mid' : 'low';
}

export function scoreColor(n: number): string {
  return n >= 70 ? 'var(--green)' : n >= 45 ? 'var(--amber)' : 'var(--red)';
}

export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${String(s % 60).padStart(2, '0')}`;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
