import { useEffect, useState } from 'react';
import { ClipboardPaste, Link2, Sparkles, StickyNote, Trash2 } from 'lucide-react';
import type { Job } from '@shared/types';
import { Card } from './ui';

export function PostingView({
  job,
  busy,
  onSave,
  onEvaluate,
  onDelete,
}: {
  job: Job;
  busy: boolean;
  onSave: (patch: { posting?: string; source_url?: string; notes?: string; title?: string; company?: string }) => void;
  onEvaluate: () => void;
  onDelete: () => void;
}) {
  const [posting, setPosting] = useState(job.posting);
  const [url, setUrl] = useState(job.source_url);
  const [notes, setNotes] = useState(job.notes);
  const [title, setTitle] = useState(job.title);
  const [company, setCompany] = useState(job.company);

  useEffect(() => {
    setPosting(job.posting);
    setUrl(job.source_url);
    setNotes(job.notes);
    setTitle(job.title);
    setCompany(job.company);
  }, [job.id, job.posting, job.source_url, job.notes, job.title, job.company]);

  const dirty = posting !== job.posting || url !== job.source_url || notes !== job.notes || title !== job.title || company !== job.company;
  const save = () => {
    if (dirty) onSave({ posting, source_url: url, notes, title, company });
  };
  const words = posting.trim() ? posting.trim().split(/\s+/).length : 0;
  const hasEval = job.evaluations.length > 0;

  const pasteFromClipboard = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) setPosting(t);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div>
      <Card
        title="Texte de l’annonce"
        icon={<ClipboardPaste size={15} />}
        actions={
          <span className="muted small">
            {words} mot{words > 1 ? 's' : ''}
            {dirty ? ' · modifié' : ''}
          </span>
        }
      >
        <textarea
          className="posting"
          placeholder="Colle ici le texte complet de l’offre d’emploi (titre, missions, profil recherché, avantages)…"
          value={posting}
          onChange={(e) => setPosting(e.target.value)}
          onBlur={save}
          spellCheck={false}
        />
        <div className="row" style={{ marginTop: 12, gap: 10 }}>
          {!posting && (
            <button className="btn" onClick={() => void pasteFromClipboard()}>
              <ClipboardPaste size={14} /> Coller depuis le presse-papiers
            </button>
          )}
          <div className="spacer" />
          <button
            className="btn primary lg"
            disabled={busy || !posting.trim()}
            onClick={() => {
              save();
              onEvaluate();
            }}
          >
            <Sparkles size={16} /> {hasEval ? 'Ré-évaluer le poste' : 'Évaluer le poste'}
          </button>
        </div>
      </Card>

      <Card title="Contexte" icon={<StickyNote size={15} />} hint="Facultatif : Claude déduit l’entreprise et le poste du texte">
        <div className="grid-2">
          <div className="field">
            <label>Entreprise</label>
            <input value={company} onChange={(e) => setCompany(e.target.value)} onBlur={save} placeholder="Déduite de l’annonce si vide" />
          </div>
          <div className="field">
            <label>Intitulé du poste</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={save} placeholder="Déduit de l’annonce si vide" />
          </div>
        </div>
        <div className="field">
          <label>
            <Link2 size={12} style={{ verticalAlign: -2 }} /> Lien de l’annonce
          </label>
          <input value={url} onChange={(e) => setUrl(e.target.value)} onBlur={save} placeholder="https://…" />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>Précisions libres (aussi dans l’onglet Précisions)</label>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={save} placeholder="Ex. : contact interne, salaire évoqué, ce que je sais de l’équipe, faits récents à prendre en compte…" />
          <span className="help">Ces notes sont transmises à Claude avec la fiche profil. Un fait durable a plutôt sa place dans la fiche Obsidian.</span>
        </div>
      </Card>

      <div className="row" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
        <button className="btn ghost danger sm" onClick={onDelete}>
          <Trash2 size={13} /> Supprimer cette annonce
        </button>
      </div>
    </div>
  );
}
