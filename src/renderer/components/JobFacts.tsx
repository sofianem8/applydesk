import { useState, type ReactNode } from 'react';
import { Award, Briefcase, Building2, Calendar, Euro, Globe, Languages, MapPin } from 'lucide-react';
import type { EvaluationMeta } from '@shared/types';

interface Fact {
  key: string;
  icon: ReactNode;
  label: string;
  value: string;
  tone?: 'warn' | 'accent';
  wide?: boolean;
}

const clean = (v: string | null | undefined) => (v ?? '').trim();

/**
 * Key facts of a posting as a grid of equal tiles. Long values (contract wording, salary scale, language
 * requirements) are clamped to two lines; a click on a tile shows the whole text.
 */
export function JobFacts({ meta }: { meta: EvaluationMeta }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const facts: Fact[] = [
    { key: 'location', icon: <MapPin size={13} />, label: 'Lieu', value: clean(meta.location) },
    { key: 'contract', icon: <Briefcase size={13} />, label: 'Contrat', value: clean(meta.contract) },
    { key: 'seniority', icon: <Award size={13} />, label: 'Niveau', value: clean(meta.seniority) },
    { key: 'company_type', icon: <Building2 size={13} />, label: 'Employeur', value: clean(meta.company_type) },
    { key: 'remote', icon: <Globe size={13} />, label: 'Télétravail', value: clean(meta.remote) },
    { key: 'languages', icon: <Languages size={13} />, label: 'Langues', value: meta.languages_required.map((l) => l.trim()).filter(Boolean).join(' · ') },
  ];
  if (clean(meta.deadline)) facts.push({ key: 'deadline', icon: <Calendar size={13} />, label: 'Date limite', value: clean(meta.deadline), tone: 'warn' });
  if (clean(meta.salary_stated)) facts.push({ key: 'salary', icon: <Euro size={13} />, label: 'Rémunération annoncée', value: clean(meta.salary_stated), tone: 'accent', wide: true });

  const shown = facts.filter((f) => f.value && f.value.toLowerCase() !== 'non précisé' && f.value !== '—');
  const missing = facts.filter((f) => !shown.includes(f)).map((f) => f.label.toLowerCase());
  if (!shown.length) return null;

  return (
    <div className="job-facts">
      {shown.map((f) => {
        const isOpen = open.has(f.key);
        return (
          <button
            key={f.key}
            type="button"
            className={`fact ${f.tone ?? ''} ${f.wide ? 'wide' : ''} ${isOpen ? 'open' : ''}`}
            onClick={() => toggle(f.key)}
            title={isOpen ? 'Réduire' : f.value}
          >
            <span className="fact-label">
              {f.icon}
              {f.label}
            </span>
            <span className="fact-value">{f.value}</span>
          </button>
        );
      })}
      {missing.length > 0 && <span className="fact-missing">Non précisé dans l’annonce : {missing.join(', ')}</span>}
    </div>
  );
}
