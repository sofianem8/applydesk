import { useState } from 'react';
import {
  ArrowLeftRight,
  BadgeEuro,
  Bot,
  CheckCircle2,
  Circle,
  CircleDashed,
  Crosshair,
  Gauge,
  HelpCircle,
  ListChecks,
  Minus,
  Plus,
  Scale,
  Sparkles,
  Tags,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import type { Answer, EvaluationRun, ReqKind, ReqStatus } from '@shared/types';
import { BookOpen, FolderGit2, Pencil, RefreshCw } from 'lucide-react';
import { Callout, Card, scoreColor } from './ui';

function Ring({ value, label }: { value: number; label: string }) {
  const r = 56;
  const c = 2 * Math.PI * r;
  const color = scoreColor(value);
  return (
    <div className="ring">
      <svg width="132" height="132" viewBox="0 0 132 132">
        <circle cx="66" cy="66" r={r} fill="none" stroke="rgba(127,127,127,0.18)" strokeWidth="10" />
        <circle cx="66" cy="66" r={r} fill="none" stroke={color} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(c * value) / 100} ${c}`} style={{ transition: 'stroke-dasharray 0.6s ease' }} />
      </svg>
      <div className="val">
        <div>
          <b style={{ color }}>{value}</b>
          <br />
          <span>{label}</span>
        </div>
      </div>
    </div>
  );
}

const LIKELIHOOD = { mentionne: 'mentionné', probable: 'probable', possible: 'possible', peu_probable: 'peu probable' } as const;
const eur = (n: number | undefined | null) => (typeof n === 'number' && n > 0 ? `${Math.round(n).toLocaleString('fr-FR')} €` : '—');

const REQ_ICON: Record<ReqStatus, typeof CheckCircle2> = { covered: CheckCircle2, partial: CircleDashed, missing: XCircle };
const REQ_LABEL: Record<ReqStatus, string> = { covered: 'Couvert', partial: 'Partiel', missing: 'Manquant' };
const RECO_LABEL = { postuler: 'Postuler', postuler_sous_conditions: 'Postuler sous conditions', passer: 'Passer' } as const;
const RECO_KIND = { postuler: 'ok', postuler_sous_conditions: 'warn', passer: 'bad' } as const;
const AI_LABEL = { menace: 'Menacé par l’IA', augmente: 'Augmenté par l’IA', mixte: 'Exposition mixte' } as const;
const AI_KIND = { menace: 'bad', augmente: 'ok', mixte: 'warn' } as const;

/** Inline precision editor used under a requirement or a keyword. Saves locally only: no model call until the user re-evaluates. */
function PrecisionBox({ label, existing, onSave, onClose }: { label: string; existing: string; onSave: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState(existing);
  return (
    <div style={{ marginTop: 6, padding: 10, borderRadius: 10, background: 'var(--accent-soft)' }} onClick={(e) => e.stopPropagation()}>
      <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>
        Précision pour « {label} »
      </div>
      <textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Ce que la fiche ne dit pas : ce que tu as réellement fait, le niveau, le contexte… (enregistré localement, pris en compte à la prochaine ré-évaluation)"
        style={{ width: '100%', minHeight: 60, padding: '7px 9px', borderRadius: 8, border: '1px solid var(--border-2)', background: 'var(--card)', resize: 'vertical', userSelect: 'text' }}
      />
      <div className="row" style={{ marginTop: 6, justifyContent: 'flex-end' }}>
        <button className="btn sm ghost" onClick={onClose}>
          Annuler
        </button>
        <button className="btn sm primary" onClick={() => { onSave(text.trim()); onClose(); }}>
          Enregistrer
        </button>
      </div>
    </div>
  );
}

export function EvaluationView({
  run,
  readingSelected,
  onToggleReading,
  projectsSelected,
  onToggleProject,
  answers,
  onSaveAnswer,
  onReevaluate,
  busy,
}: {
  run: EvaluationRun;
  readingSelected: string[];
  onToggleReading: (title: string, on: boolean) => void;
  projectsSelected: string[];
  onToggleProject: (path: string, on: boolean) => void;
  answers: Answer[];
  onSaveAnswer: (source: Answer['source'], question: string, answer: string) => void;
  onReevaluate: () => void;
  busy: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);   // key "req:<text>" or "kw:<keyword>"
  const findAnswer = (source: Answer['source'], question: string) => answers.find((a) => a.source === source && a.question === question && a.answer.trim());
  const pendingSince = answers.filter((a) => a.answer.trim() && a.updated_at > run.created_at).length;
  const ev = run.evaluation;
  const d = run.derived;
  const [kindFilter, setKindFilter] = useState<ReqKind | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<ReqStatus | 'all'>('all');
  const reqs = ev.requirements.filter((r) => (kindFilter === 'all' || r.kind === kindFilter) && (statusFilter === 'all' || r.status === statusFilter));
  const counts = { covered: 0, partial: 0, missing: 0 } as Record<ReqStatus, number>;
  for (const r of ev.requirements) counts[r.status]++;

  return (
    <div>
      {pendingSince > 0 && (
        <Callout kind="warn">
          <div className="row" style={{ gap: 10 }}>
            <span style={{ flex: 1 }}>
              <b>{pendingSince} précision{pendingSince > 1 ? 's' : ''}</b> ajoutée{pendingSince > 1 ? 's' : ''} depuis cette évaluation. Rien n’est recalculé automatiquement : relance quand tu as fini.
            </span>
            <button className="btn sm primary" disabled={busy} onClick={onReevaluate}>
              <RefreshCw size={12} /> Ré-évaluer avec les précisions
            </button>
          </div>
        </Callout>
      )}
      <Card title="Compatibilité et verdict" icon={<Gauge size={15} />}>
        <div className="score-hero">
          <Ring value={d.overall} label="compatibilité" />
          <div>
            <p className="verdict">{ev.score.verdict_line}</p>
            <div className="stats">
              <div className="stat">
                <div className="k">Chance d’entretien</div>
                <div className="v" style={{ color: scoreColor(ev.score.interview_chance) }}>
                  ~{Math.round(ev.score.interview_chance)}
                  <small>%</small>
                </div>
              </div>
              <div className="stat">
                <div className="k">Indispensables</div>
                <div className="v">
                  {d.must_coverage}
                  <small>%</small>
                </div>
              </div>
              <div className="stat">
                <div className="k">Souhaités</div>
                <div className="v">
                  {d.nice_coverage}
                  <small>%</small>
                </div>
              </div>
              <div className="stat">
                <div className="k">Mots-clés ATS</div>
                <div className="v">
                  {d.keyword_coverage}
                  <small>%</small>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div style={{ marginTop: 18 }}>
          <Callout kind={RECO_KIND[ev.pitch.recommendation]}>
            <b>{RECO_LABEL[ev.pitch.recommendation]}</b> — {ev.pitch.recommendation_reason}
            <div className="small" style={{ marginTop: 4 }}>
              Niveau visé : {ev.pitch.target_level}
            </div>
          </Callout>
        </div>
      </Card>

      <Card title="Score détaillé" icon={<Crosshair size={15} />} hint="Moyenne pondérée des dimensions">
        <div className="dims">
          {ev.score.dimensions.map((dim) => (
            <div className="dim" key={dim.key}>
              <span className="label">
                {dim.label} <span className="muted small">× {dim.weight}</span>
              </span>
              <span className="num" style={{ color: scoreColor(dim.score) }}>
                {Math.round(dim.score)}
              </span>
              <div className="bar">
                <i style={{ width: `${dim.score}%`, background: scoreColor(dim.score) }} />
              </div>
              <span className="comment">{dim.comment}</span>
            </div>
          ))}
        </div>
      </Card>

      <Card
        title="Exigences de l’annonce"
        icon={<ListChecks size={15} />}
        actions={
          <div className="req-filters">
            {(['all', 'must', 'nice'] as const).map((k) => (
              <span key={k} className={`chip ${kindFilter === k ? 'on' : ''}`} onClick={() => setKindFilter(k)}>
                {k === 'all' ? 'Toutes' : k === 'must' ? 'Indispensables' : 'Souhaitées'}
              </span>
            ))}
            {(['covered', 'partial', 'missing'] as const).map((s) => (
              <span key={s} className={`chip ${statusFilter === s ? 'on' : ''}`} onClick={() => setStatusFilter(statusFilter === s ? 'all' : s)}>
                {REQ_LABEL[s]} {counts[s]}
              </span>
            ))}
          </div>
        }
      >
        {reqs.map((r, i) => {
          const Icon = REQ_ICON[r.status];
          const key = `req:${r.text}`;
          const existing = findAnswer('exigence', r.text);
          return (
            <div className="req" key={i}>
              <Icon size={17} className={`icon ${r.status}`} />
              <span className="text">{r.text}</span>
              <span className="tags">
                <span className={`tag ${r.kind}`}>{r.kind === 'must' ? 'Indispensable' : 'Souhaité'}</span>
                <span className="tag" title="Poids">
                  ×{r.weight}
                </span>
                <button className="icon-btn" style={{ width: 24, height: 24 }} title="Ajouter une précision sur cette exigence" onClick={() => setEditing(editing === key ? null : key)}>
                  <Pencil size={13} />
                </button>
              </span>
              <span className="evidence">
                {r.evidence}
                {existing && (
                  <span style={{ display: 'block', marginTop: 4, color: 'var(--accent)' }}>
                    <Pencil size={11} style={{ verticalAlign: -1 }} /> Ta précision : {existing.answer}
                  </span>
                )}
                {editing === key && <PrecisionBox label={r.text} existing={existing?.answer ?? ''} onSave={(t) => onSaveAnswer('exigence', r.text, t)} onClose={() => setEditing(null)} />}
              </span>
            </div>
          );
        })}
        {reqs.length === 0 && <p className="muted small">Aucune exigence pour ce filtre.</p>}
      </Card>

      <Card title="Mots-clés ATS" icon={<Tags size={15} />} hint="Verts : vrais pour le profil. Barrés : absents. Clique un mot-clé pour préciser (ex. : outil pratiqué mais absent de la fiche).">
        <div className="kw-wrap">
          {ev.keywords.map((k, i) => {
            const existing = findAnswer('mot_cle', k.keyword);
            return (
              <span key={i} className={`kw ${k.in_profile ? 'in' : 'out'}`} title={(k.note ? k.note + ' — ' : '') + 'cliquer pour préciser'} style={{ cursor: 'default', outline: existing ? '2px solid var(--accent)' : undefined }} onClick={() => setEditing(editing === `kw:${k.keyword}` ? null : `kw:${k.keyword}`)}>
                {k.keyword}
                <span className="cat">{k.category}</span>
                {existing && <Pencil size={10} />}
              </span>
            );
          })}
        </div>
        {editing?.startsWith('kw:') && (
          <PrecisionBox label={editing.slice(3)} existing={findAnswer('mot_cle', editing.slice(3))?.answer ?? ''} onSave={(t) => onSaveAnswer('mot_cle', editing.slice(3), t)} onClose={() => setEditing(null)} />
        )}
        {answers.filter((a) => a.source === 'mot_cle' && a.answer.trim()).length > 0 && (
          <ul className="plist neutral" style={{ marginTop: 10 }}>
            {answers.filter((a) => a.source === 'mot_cle' && a.answer.trim()).map((a) => (
              <li key={a.id}>
                <Pencil size={12} />
                <span>
                  <b>{a.question}</b> — {a.answer}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Packages probables" icon={<BadgeEuro size={15} />}>
        <Callout kind="warn">{ev.packages.note}</Callout>
        <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Étape</th>
              <th>Rôle</th>
              <th className="num">Brut annuel</th>
              <th className="num">Brut mensuel</th>
              <th className="num">Net mensuel</th>
              <th className="num">Net après impôt</th>
              <th>Fiabilité</th>
            </tr>
          </thead>
          <tbody>
            {ev.packages.rows.map((p, i) => (
              <tr key={i}>
                <td className="strong">
                  {p.step}
                  <div className="sub">{p.role}</div>
                </td>
                <td className="sub" style={{ maxWidth: 220 }}>
                  {p.net_monthly_estimate}
                  <div>{p.source}</div>
                </td>
                <td className="num">
                  {p.gross_annual_min_keur}–{p.gross_annual_max_keur} k€
                  {p.months === 13 && <div className="sub">sur 13 mois</div>}
                </td>
                <td className="num">{eur(p.gross_monthly_eur)}</td>
                <td className="num">{eur(p.net_monthly_eur)}</td>
                <td className="num strong">{eur(p.net_after_tax_monthly_eur)}</td>
                <td>
                  <span className={`rel ${p.reliability}`}>{p.reliability}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>
          Mensuels calculés au milieu de la fourchette : brut ÷ nombre de mois, net après cotisations sociales, puis après impôt sur le revenu (personne seule, barème du pays de l’offre). Estimations à confirmer avec un simulateur officiel.
        </p>
        {ev.packages.benefits && ev.packages.benefits.length > 0 && (
          <>
            <h3 className="small muted" style={{ margin: '16px 0 6px' }}>
              Avantages probables
            </h3>
            <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Avantage</th>
                  <th>Probabilité</th>
                  <th>Détail</th>
                  <th className="num">Valeur / an</th>
                </tr>
              </thead>
              <tbody>
                {ev.packages.benefits.map((b, i) => (
                  <tr key={i}>
                    <td className="strong">{b.item}</td>
                    <td>
                      <span className={`rel ${b.likelihood === 'mentionne' || b.likelihood === 'probable' ? 'bonne' : b.likelihood === 'possible' ? 'moyenne' : 'faible'}`}>{LIKELIHOOD[b.likelihood]}</span>
                    </td>
                    <td>{b.detail}</td>
                    <td className="num">{b.value_eur_year != null ? eur(b.value_eur_year) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            {ev.packages.total_package_note && <div className="quote" style={{ marginTop: 10 }}>{ev.packages.total_package_note}</div>}
          </>
        )}
      </Card>

      {ev.comparison.decision && ev.comparison.decision.length > 0 && (
        <Card title="Critères de décision" icon={<Scale size={15} />} hint="Salaire, vitesse de progression, contenu technique">
          <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Critère</th>
                <th>Cette offre</th>
                <th>Poste actuel</th>
                <th>Avantage</th>
              </tr>
            </thead>
            <tbody>
              {ev.comparison.decision.map((d, i) => (
                <tr key={i}>
                  <td className="strong">{d.label}</td>
                  <td>
                    {d.offer}
                    {d.comment && <div className="small muted" style={{ marginTop: 4 }}>{d.comment}</div>}
                  </td>
                  <td>{d.current}</td>
                  <td className={`adv-${d.advantage}`}>{d.advantage === 'offer' ? 'Offre' : d.advantage === 'current' ? 'Actuel' : 'Égal'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </Card>
      )}

      <Card title="Comparaison avec le poste actuel" icon={<ArrowLeftRight size={15} />} hint={ev.comparison.current_job_label}>
        <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Critère</th>
              <th>Cette offre</th>
              <th>Poste actuel</th>
              <th>Avantage</th>
            </tr>
          </thead>
          <tbody>
            {ev.comparison.criteria.map((c, i) => (
              <tr key={i}>
                <td className="strong">{c.criterion}</td>
                <td>{c.offer}</td>
                <td>{c.current}</td>
                <td className={`adv-${c.advantage}`}>{c.advantage === 'offer' ? 'Offre' : c.advantage === 'current' ? 'Actuel' : 'Égal'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </Card>

      <Card title="Trajectoire par paliers de 2 ans" icon={<TrendingUp size={15} />}>
        <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Horizon</th>
              <th>Si je rejoins</th>
              <th className="num">k€ brut</th>
              <th>Si je reste</th>
              <th className="num">k€ brut</th>
            </tr>
          </thead>
          <tbody>
            {ev.comparison.trajectory.map((t, i) => (
              <tr key={i}>
                <td className="strong">{t.horizon}</td>
                <td>{t.if_join_role}</td>
                <td className="num">{t.if_join_pay_keur}</td>
                <td>{t.if_stay_role}</td>
                <td className="num">{t.if_stay_pay_keur}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <div className="grid-2" style={{ marginTop: 14 }}>
          <div>
            <h3 className="small muted" style={{ marginBottom: 6 }}>
              Portes de sortie si je rejoins
            </h3>
            <ul className="plist neutral">
              {ev.comparison.exits_if_join.map((x, i) => (
                <li key={i}>
                  <Circle size={8} /> {x}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="small muted" style={{ marginBottom: 6 }}>
              Portes de sortie si je reste
            </h3>
            <ul className="plist neutral">
              {ev.comparison.exits_if_stay.map((x, i) => (
                <li key={i}>
                  <Circle size={8} /> {x}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Card>

      <div className="grid-2 section">
        <Card title="Avantages" icon={<Plus size={15} />}>
          <ul className="plist pros">
            {ev.comparison.pros.map((x, i) => (
              <li key={i}>
                <CheckCircle2 size={14} /> {x}
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Inconvénients" icon={<Minus size={15} />}>
          <ul className="plist cons">
            {ev.comparison.cons.map((x, i) => (
              <li key={i}>
                <XCircle size={14} /> {x}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title="Avis" icon={<Scale size={15} />}>
        <div className={ev.comparison.prestige ? 'grid-2' : ''} style={{ marginBottom: 14 }}>
          {ev.comparison.prestige && (
            <div className="stat">
              <div className="k">Prestige (ancien critère)</div>
              <div className="v stars">
                {'★'.repeat(Math.round(ev.comparison.prestige.score))}
                <span style={{ opacity: 0.3 }}>{'★'.repeat(5 - Math.round(ev.comparison.prestige.score))}</span>
              </div>
              <div className="small" style={{ marginTop: 4 }}>
                {ev.comparison.prestige.comment}
              </div>
            </div>
          )}
          <div className="stat">
            <div className="k">Exposition à l’IA</div>
            <div className="v" style={{ fontSize: 15 }}>
              <span className={`chip ${AI_KIND[ev.comparison.ai_exposure.status]}`}>
                <Bot size={13} /> {AI_LABEL[ev.comparison.ai_exposure.status]}
              </span>
            </div>
            <div className="small" style={{ marginTop: 6 }}>
              {ev.comparison.ai_exposure.comment}
            </div>
          </div>
        </div>
        <div className="quote">{ev.comparison.verdict}</div>
      </Card>

      <div className="grid-2 section">
        <Card title="Différenciateurs à vendre" icon={<Sparkles size={15} />} hint="Vrais et vérifiables">
          <ul className="plist pros">
            {ev.pitch.differentiators.map((x, i) => (
              <li key={i}>
                <Sparkles size={14} /> {x}
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Manques à dire franchement" icon={<CircleDashed size={15} />}>
          <ul className="plist cons">
            {ev.pitch.gaps_to_state.map((x, i) => (
              <li key={i}>
                <CircleDashed size={14} /> {x}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {ev.projects && ev.projects.length > 0 && (
        <Card title="Projets de ton coffre en lien avec le poste" icon={<FolderGit2 size={15} />} hint="Coche pour les utiliser dans le CV et la lettre">
          <Callout kind="info">
            Chaque projet est cité à son statut réel et selon sa confidentialité : <b>public</b> tel quel, <b>à anonymiser</b> sans nom de client ni détail interne, <b>interne</b> non citable. Un projet personnel reste présenté comme personnel.
          </Callout>
          {ev.projects.map((p, i) => {
            const on = projectsSelected.includes(p.path);
            return (
              <label className="check" key={i} style={{ alignItems: 'flex-start' }}>
                <input type="checkbox" checked={on} disabled={p.confidentiality === 'interne'} onChange={(e) => onToggleProject(p.path, e.target.checked)} />
                <span style={{ flex: 1 }}>
                  <span className="row wrap" style={{ gap: 6 }}>
                    <b>{p.name}</b>
                    <span className="chip">{p.kind}</span>
                    <span className={`chip ${p.confidentiality === 'public' ? 'ok' : p.confidentiality === 'anonymiser' ? 'warn' : 'bad'}`}>{p.confidentiality === 'anonymiser' ? 'à anonymiser' : p.confidentiality}</span>
                    <span className="chip">pertinence {p.relevance}/5</span>
                    <span className="muted small">{p.path}</span>
                  </span>
                  <span className="small" style={{ display: 'block', marginTop: 3 }}>
                    {p.why}
                  </span>
                  <span className="small" style={{ display: 'block', marginTop: 2, fontStyle: 'italic' }}>
                    {p.proof_line}
                  </span>
                  {p.to_verify && (
                    <span className="small muted" style={{ display: 'block', marginTop: 2 }}>
                      À vérifier : {p.to_verify}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </Card>
      )}

      {ev.reading && ev.reading.length > 0 && (
        <Card title="Lectures de ta bibliothèque en lien avec le poste" icon={<BookOpen size={15} />} hint="Coche pour les faire figurer sur le CV">
          <Callout kind="info">
            Chaque ligne du CV doit être défendable en entretien : coche un livre <b>lu</b> ou <b>en cours</b> sans hésiter ; coche un livre <b>non commencé</b> seulement si tu le commences avant d’envoyer (il sera alors présenté comme « en cours de lecture »).
          </Callout>
          {ev.reading.map((r, i) => {
            const on = readingSelected.includes(r.title);
            return (
              <label className="check" key={i} style={{ alignItems: 'flex-start' }}>
                <input type="checkbox" checked={on} onChange={(e) => onToggleReading(r.title, e.target.checked)} />
                <span style={{ flex: 1 }}>
                  <span className="row wrap" style={{ gap: 6 }}>
                    <b>{r.title}</b>
                    <span className="muted">— {r.author}</span>
                    <span className={`chip ${r.status === 'lu' ? 'ok' : r.status === 'en cours' ? 'accent' : 'warn'}`}>{r.status}</span>
                    <span className="chip">pertinence {r.relevance}/5</span>
                  </span>
                  <span className="small" style={{ display: 'block', marginTop: 3 }}>
                    {r.why}
                  </span>
                  <span className="small muted" style={{ display: 'block', marginTop: 2, fontStyle: 'italic' }}>
                    {r.cv_line}
                  </span>
                </span>
              </label>
            );
          })}
        </Card>
      )}

      <Card title="À confirmer avant de postuler" icon={<HelpCircle size={15} />} hint="Faits que la fiche profil ne contient pas">
        <ul className="plist neutral">
          {ev.pitch.questions_for_user.map((x, i) => (
            <li key={i}>
              <HelpCircle size={14} /> {x}
            </li>
          ))}
          {ev.pitch.questions_for_user.length === 0 && <li className="muted">Rien à confirmer.</li>}
        </ul>
      </Card>
    </div>
  );
}
