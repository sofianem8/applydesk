import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';

export function Card({ title, icon, hint, actions, children, className }: { title?: string; icon?: ReactNode; hint?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className ?? ''}`}>
      {(title || actions) && (
        <div className="card-title">
          <h2>
            {icon}
            {title}
          </h2>
          {hint && !actions && <span className="hint">{hint}</span>}
          {actions}
        </div>
      )}
      {children}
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
