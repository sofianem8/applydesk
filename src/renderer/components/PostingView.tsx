import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ClipboardPaste, Eye, Link2, Pencil, Sparkles, StickyNote, Trash2 } from 'lucide-react';
import type { Job, PlainSummary } from '@shared/types';
import { Callout, Card } from './ui';

/** Pasted posting text is plain text: keep its single line breaks when shown as Markdown. */
function toMarkdown(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/([^\n])\n(?=[^\n])/g, '$1  \n');
}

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
  const [editing, setEditing] = useState(!job.posting);

  useEffect(() => {
    setPosting(job.posting);
    setUrl(job.source_url);
    setNotes(job.notes);
    setTitle(job.title);
    setCompany(job.company);
    setEditing(!job.posting);
  }, [job.id, job.posting, job.source_url, job.notes, job.title, job.company]);

  const dirty = posting !== job.posting || url !== job.source_url || notes !== job.notes || title !== job.title || company !== job.company;
  const save = () => {
    if (dirty) onSave({ posting, source_url: url, notes, title, company });
  };
  const words = posting.trim() ? posting.trim().split(/\s+/).length : 0;
  const hasEval = job.evaluations.length > 0;
  const summary: PlainSummary | undefined = job.evaluations[0]?.evaluation.meta.plain_summary;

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
      {summary && <SummaryCard summary={summary} />}
      {!summary && hasEval && (
        <Callout kind="info">Résumé simple absent de cette évaluation : clique sur « Ré-évaluer le poste » pour le générer.</Callout>
      )}

      <Card
        title="Texte de l’annonce"
        icon={<ClipboardPaste size={15} />}
        actions={
          <span className="row" style={{ gap: 10 }}>
            <span className="muted small">
              {words} mot{words > 1 ? 's' : ''}
              {dirty ? ' · modifié' : ''}
            </span>
            {editing ? (
              <button
                className="btn sm"
                onClick={() => {
                  save();
                  setEditing(false);
                }}
              >
                <Eye size={13} /> Aperçu
              </button>
            ) : (
              <button className="btn sm" onClick={() => setEditing(true)}>
                <Pencil size={13} /> Modifier
              </button>
            )}
          </span>
        }
      >
        {editing ? (
          <textarea
            className="posting"
            placeholder="Colle ici le texte complet de l’offre d’emploi (titre, missions, profil recherché, avantages)…"
            value={posting}
            onChange={(e) => setPosting(e.target.value)}
            onBlur={save}
            spellCheck={false}
          />
        ) : posting.trim() ? (
          <div className="md posting-md" onDoubleClick={() => setEditing(true)} title="Double-clique pour modifier">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{toMarkdown(posting)}</ReactMarkdown>
          </div>
        ) : (
          <p className="muted">Aucun texte pour l’instant.</p>
        )}
        {editing && <span className="help">Markdown accepté : titres (#), listes (-), gras (**texte**). L’aperçu le met en forme.</span>}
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

function SummaryCard({ summary }: { summary: PlainSummary }) {
  return (
    <Card title="En bref" icon={<Sparkles size={15} />} className="plain-summary">
      <p className="ps-lead">{summary.in_short}</p>
      <div className="grid-2">
        <div className="ps-block">
          <h4>Missions</h4>
          <ul>
            {summary.missions.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </div>
        <div className="ps-block">
          <h4>Contact avec les clients</h4>
          <p>{summary.client_contact}</p>
          <h4>Équipe</h4>
          <p>{summary.team}</p>
        </div>
      </div>
      {summary.watch_outs.length > 0 && (
        <div className="ps-block">
          <h4>Points d’attention</h4>
          <ul>
            {summary.watch_outs.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
