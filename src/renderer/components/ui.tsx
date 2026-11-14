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

/** Storage key derived from a title (counts and dates removed, so « À confirmer (3) » keeps its state when the count changes). */
function autoKey(title: string): string {
  return 'auto.' + title.replace(/\(\s*\d+\s*\)/g, '').replace(/\d+/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * A card. Every titled card is collapsible: the title is a toggle and the collapsed state is remembered
 * (localStorage, per `collapseKey`, or per title when none is given); a collapsed card shows only its title
 * and hint, not its actions or body.
 */
export function Card({ title, icon, hint, actions, children, className, collapseKey, defaultCollapsed = false }: { title?: string; icon?: ReactNode; hint?: string; actions?: ReactNode; children: ReactNode; className?: string; collapseKey?: string; defaultCollapsed?: boolean }) {
  collapseKey = collapseKey ?? (title ? autoKey(title) : undefined);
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

/** A collapsible section inside a modal or a long form (h3 title as toggle, state remembered per key). */
export function Fold({ title, foldKey, children, first = false }: { title: string; foldKey: string; children: ReactNode; first?: boolean }) {
  const key = `fold.${foldKey}`;
  const [collapsed, setCollapsed] = useState<boolean>(() => readCollapsed(key, false));
  const toggle = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(`card.collapsed.${key}`, c ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !c;
    });
  return (
    <div className={`fold ${collapsed ? 'collapsed' : ''}`}>
      <h3 style={{ margin: first ? '0 0 10px' : '18px 0 10px' }}>
        <button type="button" className="card-toggle" onClick={toggle} aria-expanded={!collapsed} title={collapsed ? 'Déplier' : 'Réduire'}>
          {collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
          {title}
        </button>
      </h3>
      {!collapsed && children}
    </div>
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

/** Message d'erreur lisible : sans le préfixe IPC d'Electron, première ligne seulement. */
export function cleanError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '').split('\n')[0].trim() || 'Une erreur est survenue.';
}

/**
 * État affiché pendant un traitement : une phrase simple. Les messages techniques (commandes, fichiers lus,
 * outils internes) sont ramenés à l'étape en cours ; seules les étapes qui parlent à l'utilisateur sont gardées.
 */
export function simpleStatus(task: 'evaluate' | 'generate' | 'interview' | 'chat' | string, message: string, previous?: string): string {
  const m = message.trim();
  if (/^Recherche web/i.test(m)) return 'Recherche d’informations sur le web…';
  if (/^Consultation/i.test(m)) return 'Lecture d’une page web…';
  if (/^Construction du CV/i.test(m)) return 'Mise en page du CV et de la lettre…';
  if (/^Vérification des mots-clés/i.test(m)) return 'Vérification des mots-clés…';
  if (/^Rendu des PDF/i.test(m)) return 'Contrôle visuel des documents…';
  if (/^(Copie des fichiers|Comparaison des deux copies)/i.test(m)) return 'Enregistrement des fichiers…';
  if (/^(Mise en forme du résultat|Calcul du score)/i.test(m)) return 'Finalisation…';
  if (/^(Commande|Outil|Lecture de|Écriture de|Modification de|Recherche dans|Mise à jour du plan|Chargement du skill|Démarrage)/i.test(m) || !m) {
    if (previous && !/^Démarrage/.test(previous)) return previous;
    return task === 'generate' ? 'Rédaction à partir de ton profil…' : task === 'interview' ? 'Préparation de la trame…' : task === 'evaluate' ? 'Analyse de l’annonce et du profil…' : 'Réflexion…';
  }
  return m.length > 90 ? m.slice(0, 88) + '…' : m;
}
