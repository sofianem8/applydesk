import { useEffect, useMemo, useState } from 'react';
import { BookUser, MessageSquarePlus, RefreshCw, Save, Trash2, Wand2 } from 'lucide-react';
import type { Answer, Job } from '@shared/types';
import { Callout, Card } from './ui';

const SOURCE_LABEL: Record<Answer['source'], string> = {
  exigence: 'Exigence',
  mot_cle: 'Mot-clé ATS',
  evaluation: 'Évaluation',
  generation: 'Dossier (à vérifier)',
  projet: 'Projet du coffre',
  libre: 'Précision libre',
};

function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/**
 * Open points raised by the latest evaluation / generation / selected projects, merged with the answers already
 * stored on the job. Answers survive re-evaluations: matching is done on the question text.
 */
function collectOpenPoints(job: Job): Answer[] {
  const now = new Date().toISOString();
  const existing = new Map(job.answers.map((a) => [a.question.trim(), a]));
  const out: Answer[] = [];
  const push = (source: Answer['source'], question: string) => {
    const q = question.trim();
    if (!q) return;
    const prev = existing.get(q);
    if (prev) {
      out.push(prev);
      existing.delete(q);
    } else out.push({ id: newId(), source, question: q, answer: '', to_profile: true, created_at: now, updated_at: now });
  };
  const ev = job.evaluations[0]?.evaluation;
  for (const q of ev?.pitch.questions_for_user ?? []) push('evaluation', q);
  for (const p of ev?.projects ?? []) if (job.projects_selected.includes(p.path) && p.to_verify) push('projet', `${p.name} : ${p.to_verify}`);
  const gen = job.generations.find((g) => g.result);
  for (const q of gen?.result?.to_verify ?? []) push('generation', q);
  // answers whose question is no longer raised (older runs, free text) stay visible
  for (const a of existing.values()) out.push(a);
  return out;
}

export function PrecisionsView({
  job,
  busy,
  onSaveNotes,
  onSave,
  onReevaluate,
  onGoGenerate,
}: {
  job: Job;
  busy: boolean;
  onSaveNotes: (notes: string) => Promise<void>;
  onSave: (answers: Answer[]) => Promise<void>;
  onReevaluate: () => void;
  onGoGenerate: () => void;
}) {
  const [notes, setNotes] = useState(job.notes);
  useEffect(() => setNotes(job.notes), [job.id, job.notes]);
  const initial = useMemo(() => collectOpenPoints(job), [job]);
  const [rows, setRows] = useState<Answer[]>(initial);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setRows(initial);
    setDirty(false);
  }, [initial]);

  const update = (id: string, patch: Partial<Answer>) => {
    setRows((r) => r.map((a) => (a.id === id ? { ...a, ...patch, updated_at: new Date().toISOString() } : a)));
    setDirty(true);
  };
  const save = async () => {
    setSaving(true);
    try {
      await onSave(rows.filter((a) => a.answer.trim() || a.source === 'libre'));
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };
  const answered = rows.filter((a) => a.answer.trim());
  const open = rows.filter((a) => !a.answer.trim() && a.source !== 'libre');

  return (
    <div>
      <Card title="Précisions libres" icon={<MessageSquarePlus size={15} />} hint="Tout ce que l’annonce ou la fiche ne disent pas et que Claude doit savoir">
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => notes !== job.notes && void onSaveNotes(notes)}
          placeholder="Ex. : j’ai un contact interne, le salaire évoqué en appel RH est de…, j’ai pratiqué tel outil sur tel projet, je ne veux pas mentionner…"
          style={{ width: '100%', minHeight: 110, padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border-2)', background: 'var(--card)', resize: 'vertical', userSelect: 'text', lineHeight: 1.5 }}
        />
        <span className="help">Enregistré automatiquement en quittant le champ. Transmis tel quel avec la fiche profil ; aucun calcul n’est relancé tant que tu n’appuies pas sur un bouton de relance.</span>
      </Card>

      <Card title="Réponses aux points soulevés" icon={<MessageSquarePlus size={15} />} hint="Exigences, mots-clés, questions de l’évaluation, « à vérifier » du dossier">
        <Callout kind="info">
          Tes réponses sont enregistrées localement et transmises à Claude seulement quand tu relances une évaluation, une génération ou une préparation d’entretien (aucun appel automatique). Elles priment sur « absent de la fiche ». Les réponses marquées « Dans la fiche » sont aussi écrites, datées, dans la fiche profil Obsidian à chaque enregistrement : tu n’as plus à les retaper pour les annonces suivantes. Décoche celles qui ne valent que pour cette annonce ; la ligne correspondante est alors retirée de la fiche.
        </Callout>
        <div className="row" style={{ marginBottom: 10 }}>
          <span className="chip">
            {answered.length} répondu{answered.length > 1 ? 's' : ''}
          </span>
          <span className={`chip ${open.length ? 'warn' : 'ok'}`}>{open.length ? `${open.length} en attente` : 'Rien en attente'}</span>
          <div className="spacer" />
          <button className="btn sm" onClick={() => setRows((r) => [...r, { id: newId(), source: 'libre', question: '', answer: '', to_profile: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }])}>
            <MessageSquarePlus size={12} /> Ajouter une précision
          </button>
          <button className="btn sm primary" disabled={!dirty || saving} onClick={() => void save()}>
            <Save size={12} /> {saving ? 'Enregistrement…' : dirty ? 'Enregistrer' : 'Enregistré'}
          </button>
        </div>

        {rows.length === 0 && <p className="muted small">Aucun point soulevé pour l’instant : évalue l’annonce ou génère le dossier, les questions apparaîtront ici.</p>}
        {rows.map((a) => (
          <div key={a.id} style={{ padding: '12px 0', borderTop: '1px solid var(--border)' }}>
            <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
              <span className={`tag ${a.source === 'libre' ? '' : 'must'}`} style={{ marginTop: 4 }}>
                {SOURCE_LABEL[a.source]}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                {a.source === 'libre' ? (
                  <input value={a.question} placeholder="Sujet de la précision (ex. : préavis, outil pratiqué, mission non listée)" onChange={(e) => update(a.id, { question: e.target.value })} style={{ width: '100%', padding: '6px 9px', borderRadius: 8, border: '1px solid var(--border-2)', background: 'var(--card)', fontWeight: 600 }} />
                ) : (
                  <div style={{ fontWeight: 600, userSelect: 'text' }}>{a.question}</div>
                )}
                <textarea className="field" value={a.answer} placeholder="Ta réponse, telle que Claude doit la prendre en compte…" onChange={(e) => update(a.id, { answer: e.target.value })} style={{ width: '100%', minHeight: 54, marginTop: 6, padding: '7px 9px', borderRadius: 8, border: '1px solid var(--border-2)', background: 'var(--card)', resize: 'vertical', userSelect: 'text' }} />
              </div>
              <div className="row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                <button
                  className={`btn sm ${a.to_profile ? 'primary' : ''}`}
                  disabled={busy}
                  aria-pressed={a.to_profile}
                  title={a.to_profile ? 'Écrite dans la fiche profil Obsidian à l’enregistrement. Clique pour la retirer de la fiche.' : 'Valable pour cette annonce seulement : n’est pas écrite dans la fiche profil. Clique pour l’y ajouter.'}
                  onClick={() => update(a.id, { to_profile: !a.to_profile })}
                >
                  <BookUser size={12} /> {a.to_profile ? 'Dans la fiche' : 'Hors fiche'}
                </button>
                {(a.source === 'libre' || a.answer) && (
                  <button className="btn sm ghost danger" title="Supprimer" onClick={() => { setRows((r) => r.filter((x) => x.id !== a.id)); setDirty(true); }}>
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </Card>

      <Card title="Appliquer les précisions" icon={<RefreshCw size={15} />}>
        <p className="small" style={{ marginBottom: 12 }}>
          Enregistre d’abord, puis relance : l’évaluation recalculera le score et les exigences avec tes réponses ; le dossier sera réécrit en les intégrant (CV, lettre, mail).
        </p>
        <div className="row">
          <button className="btn" disabled={busy || dirty || !job.posting.trim()} onClick={onReevaluate}>
            <RefreshCw size={14} /> Ré-évaluer avec ces précisions
          </button>
          <button className="btn primary" disabled={busy || dirty} onClick={onGoGenerate}>
            <Wand2 size={14} /> Corriger le dossier (CV, lettre, mail)
          </button>
          {dirty && <span className="muted small">Enregistre les réponses avant de relancer.</span>}
        </div>
      </Card>
    </div>
  );
}
