import { useState } from 'react';
import { BookOpen, CheckSquare, ChevronDown, ChevronRight, ClipboardList, Eye, ExternalLink, HelpCircle, Languages, MessageSquare, Mic, Target } from 'lucide-react';
import type { InterviewPrep, InterviewQuestion, InterviewRun, Job } from '@shared/types';
import { api } from '../api';
import { Callout, Card, Segmented, formatDateTime, formatDuration } from './ui';

const CAT: Record<InterviewQuestion['category'], string> = {
  presentation: 'Présentation',
  motivation: 'Motivation',
  parcours: 'Parcours',
  technique: 'Technique',
  comportementale: 'Comportementale',
  manques: 'Points faibles',
  cas_pratique: 'Cas pratique',
  culture: 'Culture et équipe',
  logistique: 'Logistique',
};

const LIKELIHOOD: Record<InterviewPrep['use_cases'][number]['likelihood'], string> = {
  probable: 'Probable',
  possible: 'Possible',
};

export function InterviewView({ job, busy, onPrepare }: { job: Job; busy: boolean; onPrepare: (lang: 'fr' | 'en', notes: string) => void }) {
  const ev = job.evaluations[0];
  const [lang, setLang] = useState<'fr' | 'en'>(ev?.evaluation.meta.posting_language === 'fr' ? 'fr' : 'en');
  const [notes, setNotes] = useState('');
  const last = job.interviews[0];
  return (
    <div>
      <Card title="Préparer l’entretien" icon={<Mic size={15} />} hint="Trame de présentation, questions probables avec réponses suggérées, cas pratiques et exercices probables, sujets à réviser, attentes du jury, écarts à assumer, questions à poser">
        {!ev && <Callout kind="info">Sans évaluation, la préparation se fera à partir de l’annonce et de la fiche seules. Évalue d’abord pour une trame plus ciblée (écarts, projets, lectures).</Callout>}
        <div className="row wrap" style={{ gap: 18, alignItems: 'flex-end' }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>
              <Languages size={12} style={{ verticalAlign: -2 }} /> Langue de l’entretien
            </label>
            <Segmented value={lang} options={[{ value: 'fr', label: 'Français' }, { value: 'en', label: 'English' }]} onChange={setLang} />
          </div>
          <div className="spacer" />
          <button className="btn primary lg" disabled={busy || !job.posting.trim()} onClick={() => onPrepare(lang, notes)}>
            <Mic size={16} /> Préparer la trame
          </button>
        </div>
        <div className="field" style={{ marginTop: 14, marginBottom: 0 }}>
          <label>Ce que tu sais de l’entretien (facultatif)</label>
          <textarea placeholder="Ex. : 45 min en visio avec la manager de la practice et une RH, deuxième étape après un appel RH, un cas pratique annoncé, nom des interlocuteurs…" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </Card>

      {job.interviews.map((run, i) => (
        <InterviewRunCard key={run.id} run={run} isLatest={i === 0} />
      ))}
      {!last && (
        <Card>
          <p className="muted small">Aucune trame préparée. Le résultat sera aussi écrit dans le coffre (« Préparation entretien.md » dans le dossier de la candidature).</p>
        </Card>
      )}
    </div>
  );
}

function InterviewRunCard({ run, isLatest }: { run: InterviewRun; isLatest: boolean }) {
  const p = run.prep;
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [filter, setFilter] = useState<InterviewQuestion['category'] | 'all'>('all');
  const qs = p.questions.filter((q) => filter === 'all' || q.category === filter);
  const cats = [...new Set(p.questions.map((q) => q.category))];
  return (
    <>
      <Card
        title={`Trame du ${formatDateTime(run.created_at)} (${run.lang === 'fr' ? 'français' : 'anglais'})`}
        icon={<Target size={15} />}
        actions={
          <span className="row">
            <span className="muted small">
              {formatDuration(run.duration_ms)}
              {run.cost_usd != null ? ` · ${run.cost_usd.toFixed(2)} $` : ''} · {run.model}
              {isLatest ? ' · dernière' : ''}
            </span>
            {run.vault_note_path && (
              <button className="btn sm" onClick={() => void api.openInObsidian(run.vault_note_path!)}>
                <ExternalLink size={12} /> Obsidian
              </button>
            )}
          </span>
        }
      >
        <Callout kind="info">
          <b>Format probable :</b> {p.format_guess}
        </Callout>
        <h3 className="small muted" style={{ margin: '12px 0 6px' }}>
          Messages clés
        </h3>
        <ul className="plist pros">
          {p.pitch.key_messages.map((m, i) => (
            <li key={i}>
              <CheckSquare size={14} /> {m}
            </li>
          ))}
        </ul>
        <div className="grid-2" style={{ marginTop: 14 }}>
          <div className="stat" style={{ padding: 14 }}>
            <div className="k">Présentation en 30 secondes</div>
            <p style={{ marginTop: 6, userSelect: 'text', lineHeight: 1.55 }}>{p.pitch.elevator_30s}</p>
          </div>
          <div className="stat" style={{ padding: 14 }}>
            <div className="k">Présentation en 2 minutes</div>
            {p.pitch.presentation_2min.map((para, i) => (
              <p key={i} style={{ marginTop: 6, userSelect: 'text', lineHeight: 1.55 }}>
                {para}
              </p>
            ))}
          </div>
        </div>
      </Card>

      <Card
        title="Questions probables"
        icon={<MessageSquare size={15} />}
        actions={
          <div className="req-filters">
            <span className={`chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>
              Toutes {p.questions.length}
            </span>
            {cats.map((c) => (
              <span key={c} className={`chip ${filter === c ? 'on' : ''}`} onClick={() => setFilter(filter === c ? 'all' : c)}>
                {CAT[c]} {p.questions.filter((q) => q.category === c).length}
              </span>
            ))}
          </div>
        }
      >
        {qs.map((q) => {
          const idx = p.questions.indexOf(q);
          const isOpen = !!open[idx];
          return (
            <div className="req" key={idx} style={{ gridTemplateColumns: '22px 1fr auto', cursor: 'default' }} onClick={() => setOpen({ ...open, [idx]: !isOpen })}>
              {isOpen ? <ChevronDown size={16} className="icon" style={{ color: 'var(--text-3)' }} /> : <ChevronRight size={16} className="icon" style={{ color: 'var(--text-3)' }} />}
              <span className="text">{q.question}</span>
              <span className="tags">
                <span className="tag">{CAT[q.category]}</span>
                <span className="tag" title="Difficulté">
                  {'●'.repeat(Math.round(q.difficulty))}
                  {'○'.repeat(3 - Math.round(q.difficulty))}
                </span>
              </span>
              {isOpen && (
                <span className="evidence" style={{ color: 'var(--text)' }} onClick={(e) => e.stopPropagation()}>
                  <span className="muted small" style={{ display: 'block', marginBottom: 6 }}>
                    Ce que cherche le recruteur : {q.why_asked}
                  </span>
                  <span className="quote" style={{ display: 'block', whiteSpace: 'pre-wrap' }}>
                    {q.suggested_answer}
                  </span>
                  {q.proof_points.length > 0 && (
                    <span className="small" style={{ display: 'block', marginTop: 6 }}>
                      <b>Preuves :</b> {q.proof_points.join(' · ')}
                    </span>
                  )}
                  {q.pitfalls && (
                    <span className="small" style={{ display: 'block', marginTop: 4, color: 'var(--amber)' }}>
                      <b>Pièges :</b> {q.pitfalls}
                    </span>
                  )}
                </span>
              )}
            </div>
          );
        })}
      </Card>

      <UseCasesCard useCases={p.use_cases ?? []} />
      <TopicsCard topics={p.topics_to_prepare ?? []} />
      <ExpectationsCard expectations={p.expectations ?? []} />

      <div className="grid-2 section">
        <Card title="Écarts à assumer" icon={<HelpCircle size={15} />}>
          {p.gap_handling.length === 0 && <p className="muted small">Aucun écart notable.</p>}
          {p.gap_handling.map((g, i) => (
            <div key={i} style={{ padding: '8px 0', borderTop: i ? '1px solid var(--border)' : 0, userSelect: 'text' }}>
              <b>{g.gap}</b>
              <div className="small" style={{ marginTop: 3 }}>
                {g.response}
              </div>
            </div>
          ))}
        </Card>
        <Card title="Questions à poser" icon={<MessageSquare size={15} />}>
          <ul className="plist neutral">
            {p.questions_to_ask.map((q, i) => (
              <li key={i}>
                <HelpCircle size={14} />
                <span>
                  {q.question} <span className="muted small">({q.purpose})</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="grid-2 section">
        <Card title={p.case_exercise.likely ? 'Cas pratique probable' : 'Cas pratique'} icon={<Target size={15} />}>
          <p style={{ userSelect: 'text' }}>{p.case_exercise.description}</p>
          {p.case_exercise.likely && (
            <p className="small" style={{ marginTop: 8, userSelect: 'text' }}>
              <b>Méthode :</b> {p.case_exercise.approach}
            </p>
          )}
        </Card>
        <Card title="Rémunération et logistique" icon={<Target size={15} />}>
          <ul className="plist neutral">
            {p.salary_and_logistics.expected_questions.map((q, i) => (
              <li key={i}>
                <HelpCircle size={14} /> {q}
              </li>
            ))}
          </ul>
          <h3 className="small muted" style={{ margin: '10px 0 4px' }}>
            Positions suggérées
          </h3>
          <ul className="plist pros">
            {p.salary_and_logistics.suggested_positions.map((q, i) => (
              <li key={i}>
                <CheckSquare size={14} /> {q}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title="Conclure et préparer" icon={<CheckSquare size={15} />}>
        <div className="quote" style={{ marginBottom: 12 }}>
          {p.closing}
        </div>
        {p.checklist.map((c, i) => (
          <label className="check" key={i}>
            <input type="checkbox" />
            <span>{c}</span>
          </label>
        ))}
      </Card>
    </>
  );
}

function UseCasesCard({ useCases }: { useCases: InterviewPrep['use_cases'] }) {
  return (
    <Card title="Cas pratiques et exercices probables" icon={<ClipboardList size={15} />} hint="Formats d’exercice plausibles pour ce type d’employeur et ce poste, ce que les évaluateurs regardent, comment s’y préparer">
      {useCases.length === 0 && <p className="muted small">Aucun exercice probable identifié pour ce poste.</p>}
      {useCases.map((u, i) => (
        <div key={i} style={{ padding: '10px 0', borderTop: i ? '1px solid var(--border)' : 0, userSelect: 'text' }}>
          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <b>{u.title}</b>
            <span className={`chip ${u.likelihood === 'probable' ? 'warn' : ''}`} title="Probabilité de cet exercice">
              {LIKELIHOOD[u.likelihood] ?? u.likelihood}
            </span>
          </div>
          <p className="small" style={{ marginTop: 4, lineHeight: 1.5 }}>
            {u.description}
          </p>
          <div className="grid-2" style={{ marginTop: 8 }}>
            <div className="stat" style={{ padding: 12 }}>
              <div className="k">Ce qui est attendu</div>
              <p className="small" style={{ marginTop: 4, lineHeight: 1.5 }}>
                {u.what_is_expected}
              </p>
            </div>
            <div className="stat" style={{ padding: 12 }}>
              <div className="k">Comment préparer</div>
              <p className="small" style={{ marginTop: 4, lineHeight: 1.5 }}>
                {u.how_to_prepare}
              </p>
            </div>
          </div>
        </div>
      ))}
    </Card>
  );
}

function TopicsCard({ topics }: { topics: InterviewPrep['topics_to_prepare'] }) {
  return (
    <Card title="Sujets à réviser" icon={<BookOpen size={15} />} hint="Tirés des exigences de l’annonce et des écarts du profil : pourquoi le sujet va sortir, quoi réviser exactement">
      {topics.length === 0 && <p className="muted small">Aucun sujet à réviser identifié.</p>}
      {topics.length > 0 && (
        <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Sujet</th>
              <th>Pourquoi</th>
              <th>Quoi réviser</th>
            </tr>
          </thead>
          <tbody>
            {topics.map((t, i) => (
              <tr key={i}>
                <td className="strong" style={{ userSelect: 'text' }}>
                  {t.topic}
                </td>
                <td className="small" style={{ userSelect: 'text' }}>
                  {t.why}
                </td>
                <td className="small" style={{ userSelect: 'text' }}>
                  {t.what_to_review}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </Card>
  );
}

function ExpectationsCard({ expectations }: { expectations: string[] }) {
  return (
    <Card title="Ce que le jury attend" icon={<Eye size={15} />} hint="Attentes du jury pour ce grade et ce rôle : autonomie, posture client, profondeur technique, chiffres, écarts">
      {expectations.length === 0 && <p className="muted small">Aucune attente explicitée.</p>}
      {expectations.length > 0 && (
        <ul className="plist neutral">
          {expectations.map((e, i) => (
            <li key={i} style={{ userSelect: 'text' }}>
              <Eye size={14} />
              <span>{e}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
