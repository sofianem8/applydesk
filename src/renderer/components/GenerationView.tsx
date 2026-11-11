import { useState } from 'react';
import { BookOpen, Copy, ExternalLink, FileText, FolderGit2, FolderOpen, Languages, Mail, Palette, Wand2 } from 'lucide-react';
import type { GenerateOptions, GenerationRun, Job } from '@shared/types';
import { api } from '../api';
import { Callout, Card, Segmented, formatDateTime, formatDuration } from './ui';
import { ApplyCard } from './ApplyCard';

type ThemeChoice = 'brand' | 'default';

export function GenerationView({ job, busy, onGenerate, onJobChanged }: { job: Job; busy: boolean; onGenerate: (lang: 'fr' | 'en', options: GenerateOptions) => void; onJobChanged: (j: Job) => void }) {
  const ev = job.evaluations[0];
  const defaultLang: 'fr' | 'en' = ev?.evaluation.meta.posting_language === 'fr' ? 'fr' : 'en';
  const [lang, setLang] = useState<'fr' | 'en'>(defaultLang);
  const brandHex = ev?.evaluation.meta.brand_color_hex ?? null;
  const [themeChoice, setThemeChoice] = useState<ThemeChoice>(brandHex ? 'brand' : 'default');
  const [hex, setHex] = useState(brandHex ?? '#1F3A5F');
  const [instructions, setInstructions] = useState('');
  const [emailWanted, setEmailWanted] = useState(false);
  const [emailLang, setEmailLang] = useState<'fr' | 'en'>(defaultLang);
  const last = job.generations[0];
  const hexOk = /^#?[0-9a-fA-F]{6}$/.test(hex.trim());
  const theme: string | { accent: string; name?: string } = themeChoice === 'brand' ? { accent: hex.trim().startsWith('#') ? hex.trim() : `#${hex.trim()}`, name: ev?.evaluation.meta.company } : themeChoice;
  const selectedReading = (ev?.evaluation.reading ?? []).filter((r) => job.reading_selected.includes(r.title));
  const selectedProjects = (ev?.evaluation.projects ?? []).filter((p) => job.projects_selected.includes(p.path));

  return (
    <div>
      <Card title="Générer le CV et la lettre" icon={<Wand2 size={15} />} hint="Skill candidature-ats, mise en page ATS, mots-clés de l’annonce, sans rien inventer">
        {!ev && <Callout kind="info">Sans évaluation préalable, Claude analysera l’annonce lui-même avant d’écrire. Évalue d’abord pour un dossier plus ciblé.</Callout>}
        <div className="row wrap" style={{ gap: 18, alignItems: 'flex-end' }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>
              <Languages size={12} style={{ verticalAlign: -2 }} /> Langue des documents
            </label>
            <Segmented value={lang} options={[{ value: 'en', label: 'English' }, { value: 'fr', label: 'Français' }]} onChange={setLang} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>
              <Palette size={12} style={{ verticalAlign: -2 }} /> Thème
            </label>
            <div className="row">
              <Segmented value={themeChoice} options={[{ value: 'brand', label: 'Couleurs de l’entreprise' }, { value: 'default', label: 'Bleu marine' }]} onChange={setThemeChoice} />
              {themeChoice === 'brand' && (
                <span className="row" style={{ gap: 6 }}>
                  <input type="color" value={hexOk ? (hex.startsWith('#') ? hex : `#${hex}`) : '#1F3A5F'} onChange={(e) => setHex(e.target.value)} style={{ width: 34, height: 30, padding: 2, border: '1px solid var(--border-2)', borderRadius: 8, background: 'var(--card)' }} title="Couleur principale de la charte" />
                  <input value={hex} onChange={(e) => setHex(e.target.value)} style={{ width: 90, padding: '6px 8px', borderRadius: 8, border: `1px solid ${hexOk ? 'var(--border-2)' : 'var(--red)'}`, background: 'var(--card)', fontFamily: 'var(--mono)', fontSize: 12 }} />
                </span>
              )}
            </div>
            {themeChoice === 'brand' && <span className="help">{brandHex ? `Couleur détectée à l’évaluation : ${brandHex}. ${ev?.evaluation.meta.brand_color_note ?? ''}` : 'Aucune couleur détectée à l’évaluation : renseigne le code de la charte, ou choisis Bleu marine.'} Le moteur garde le texte lisible : couleur sur les filets, sur les titres seulement si elle contraste assez.</span>}
          </div>
          <div className="spacer" />
          <button className="btn primary lg" disabled={busy || !job.posting.trim() || (themeChoice === 'brand' && !hexOk)} onClick={() => onGenerate(lang, { theme, instructions, cover_email: { wanted: emailWanted, lang: emailLang } })}>
            <Wand2 size={16} /> Générer CV + lettre
          </button>
        </div>
        <div className="row wrap" style={{ marginTop: 14, gap: 14 }}>
          <label className="switch">
            <input type="checkbox" checked={emailWanted} onChange={(e) => setEmailWanted(e.target.checked)} />
            <span>
              <Mail size={12} style={{ verticalAlign: -2 }} /> Rédiger aussi le mail d’accompagnement
            </span>
          </label>
          {emailWanted && <Segmented value={emailLang} options={[{ value: 'en', label: 'English' }, { value: 'fr', label: 'Français' }]} onChange={setEmailLang} />}
          {emailWanted && <span className="help">Message court (90 à 150 mots) pour l’e-mail ou le champ « message » du portail, enregistré en .md à côté du CV.</span>}
        </div>
        {ev && ev.evaluation.projects?.length > 0 && (
          <div className="small" style={{ marginTop: 12 }}>
            <FolderGit2 size={12} style={{ verticalAlign: -2 }} /> Projets du coffre retenus : {selectedProjects.length ? selectedProjects.map((p) => p.name).join(' · ') : 'aucun (coche-les dans l’onglet Évaluation)'}
          </div>
        )}
        {ev && ev.evaluation.reading?.length > 0 && (
          <div className="small" style={{ marginTop: 12 }}>
            <BookOpen size={12} style={{ verticalAlign: -2 }} /> Lectures retenues pour le CV : {selectedReading.length ? selectedReading.map((r) => r.title).join(' · ') : 'aucune (coche-les dans l’onglet Évaluation)'}
          </div>
        )}
        <div className="field" style={{ marginTop: 14, marginBottom: 0 }}>
          <label>Consignes particulières (facultatif)</label>
          <textarea placeholder="Ex. : insister sur l’avant-vente, mentionner la disponibilité au 1er mars, viser le niveau Senior…" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
        </div>
      </Card>

      {job.generations.some((g) => g.result) && <ApplyCard job={job} onJobChanged={onJobChanged} />}

      {job.generations.map((g, idx) => (
        <GenerationResultCard key={g.id} run={g} isLatest={idx === 0} />
      ))}
      {!last && (
        <Card>
          <p className="muted small">Aucun dossier généré pour cette annonce. Les fichiers Word et PDF seront déposés dans le coffre Obsidian et dans le dossier Candidatures des Documents.</p>
        </Card>
      )}
    </div>
  );
}

function GenerationResultCard({ run, isLatest }: { run: GenerationRun; isLatest: boolean }) {
  const r = run.result;
  const [showLog, setShowLog] = useState(false);
  if (!r) {
    return (
      <Card title={`Tentative du ${formatDateTime(run.created_at)}`} icon={<FileText size={15} />}>
        <Callout kind="bad">
          <b>Échec de la génération.</b>
          <pre style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0', fontFamily: 'var(--mono)', fontSize: 11 }}>{run.error}</pre>
        </Callout>
        {run.log.length > 0 && (
          <>
            <button className="btn sm ghost" onClick={() => setShowLog(!showLog)}>
              {showLog ? 'Masquer' : 'Afficher'} le journal ({run.log.length})
            </button>
            {showLog && (
              <div className="log">
                {run.log.map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            )}
          </>
        )}
      </Card>
    );
  }
  const trueKw = r.keyword_coverage.filter((k) => k.true_for_profile);
  const found = trueKw.filter((k) => k.in_cv || k.in_letter).length;
  const rate = trueKw.length ? Math.round((100 * found) / trueKw.length) : 0;
  const pagesOk = (r.pages.cv ?? 0) <= 2 && (r.pages.letter ?? 0) <= 1;
  return (
    <Card
      title={`Dossier ${r.lang === 'fr' ? 'en français' : 'en anglais'} — ${formatDateTime(run.created_at)}`}
      icon={<FileText size={15} />}
      actions={
        <span className="muted small">
          {formatDuration(run.duration_ms)}
          {run.cost_usd != null ? ` · ${run.cost_usd.toFixed(2)} $` : ''} · {run.model}
          {isLatest ? ' · dernier' : ''}
        </span>
      }
    >
      <div className="stats" style={{ marginBottom: 14 }}>
        <div className="stat">
          <div className="k">CV</div>
          <div className="v" style={{ color: (r.pages.cv ?? 0) <= 2 ? 'var(--green)' : 'var(--red)' }}>
            {r.pages.cv ?? '?'}
            <small>page(s)</small>
          </div>
        </div>
        <div className="stat">
          <div className="k">Lettre</div>
          <div className="v" style={{ color: (r.pages.letter ?? 0) <= 1 ? 'var(--green)' : 'var(--red)' }}>
            {r.pages.letter ?? '?'}
            <small>page(s)</small>
          </div>
        </div>
        <div className="stat">
          <div className="k">Mots-clés repris</div>
          <div className="v" style={{ color: rate >= 80 ? 'var(--green)' : rate >= 60 ? 'var(--amber)' : 'var(--red)' }}>
            {rate}
            <small>%</small>
          </div>
        </div>
        <div className="stat">
          <div className="k">Dossier</div>
          <div className="v" style={{ fontSize: 12, fontWeight: 500, lineHeight: 1.3, marginTop: 6 }}>
            {r.folder}
          </div>
        </div>
      </div>
      {!pagesOk && <Callout kind="bad">Le CV doit tenir sur 2 pages et la lettre sur 1 : relance une génération avec la consigne « raccourcir ».</Callout>}
      {r.notes && <Callout kind="info">{r.notes}</Callout>}

      {r.cover_email && <CoverEmailCard email={r.cover_email} />}

      <h3 className="small muted" style={{ margin: '14px 0 4px' }}>
        Fichiers
      </h3>
      {r.files.filter((f) => f.kind === 'cv' || f.kind === 'letter').map((f, i) => {
        const p = f.path_session ?? f.path_vault;
        return (
          <div className="file" key={i}>
            <div className={`ficon ${f.format}`}>{f.format.toUpperCase()}</div>
            <div style={{ minWidth: 0 }}>
              <div className="fname">{f.label}</div>
              <div className="fpath" title={p ?? ''}>
                {p ?? 'chemin inconnu'}
              </div>
            </div>
            <div className="factions">
              {p && (
                <button className="btn sm" onClick={() => void api.openPath(p)}>
                  <ExternalLink size={12} /> Ouvrir
                </button>
              )}
              {f.path_session && (
                <button className="btn sm ghost" title="Afficher dans le Finder (dossier Candidatures des Documents)" onClick={() => void api.revealPath(f.path_session!)}>
                  <FolderOpen size={12} />
                </button>
              )}
              {f.path_vault && (
                <button className="btn sm ghost" title="Afficher dans le Finder (coffre Obsidian)" onClick={() => void api.revealPath(f.path_vault!)}>
                  <FolderOpen size={12} /> coffre
                </button>
              )}
            </div>
          </div>
        );
      })}

      <div className="grid-2" style={{ marginTop: 18 }}>
        <div>
          <h3 className="small muted" style={{ marginBottom: 6 }}>
            À vérifier avant d’envoyer
          </h3>
          {r.to_verify.length === 0 && <p className="muted small">Rien à vérifier.</p>}
          {r.to_verify.map((t, i) => (
            <label className="check" key={i}>
              <input type="checkbox" />
              <span>{t}</span>
            </label>
          ))}
          {r.gaps_stated.length > 0 && (
            <>
              <h3 className="small muted" style={{ margin: '14px 0 6px' }}>
                Manques assumés dans la lettre
              </h3>
              <ul className="plist neutral">
                {r.gaps_stated.map((g, i) => (
                  <li key={i}>• {g}</li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div>
          <h3 className="small muted" style={{ marginBottom: 6 }}>
            Couverture des mots-clés
          </h3>
          <div className="cov-grid">
            <div className="h">Mot-clé</div>
            <div className="h">CV</div>
            <div className="h">Lettre</div>
            {r.keyword_coverage.map((k, i) => (
              <KeywordRow key={i} k={k} />
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}

function CoverEmailCard({ email }: { email: NonNullable<GenerationRun['result']>['cover_email'] & object }) {
  const [copied, setCopied] = useState(false);
  const text = `${email.subject}\n\n${email.body}`;
  const copy = async (t: string) => {
    try {
      await navigator.clipboard.writeText(t);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };
  return (
    <div className="stat" style={{ marginTop: 14, padding: 14 }}>
      <div className="row between" style={{ marginBottom: 8 }}>
        <div className="k" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Mail size={12} /> Mail d’accompagnement ({email.lang === 'fr' ? 'français' : 'anglais'})
        </div>
        <div className="row">
          <button className="btn sm" onClick={() => void copy(email.subject)}>
            <Copy size={12} /> Objet
          </button>
          <button className="btn sm primary" onClick={() => void copy(text)}>
            <Copy size={12} /> {copied ? 'Copié' : 'Copier le mail'}
          </button>
          {(email.path_session ?? email.path_vault) && (
            <button className="btn sm ghost" onClick={() => void api.openPath((email.path_session ?? email.path_vault)!)}>
              <ExternalLink size={12} /> .md
            </button>
          )}
        </div>
      </div>
      <div style={{ fontWeight: 600, marginBottom: 6, userSelect: 'text' }}>{email.subject}</div>
      <div style={{ whiteSpace: 'pre-wrap', userSelect: 'text', lineHeight: 1.5 }}>{email.body}</div>
    </div>
  );
}

function KeywordRow({ k }: { k: { keyword: string; in_cv: boolean; in_letter: boolean; true_for_profile: boolean } }) {
  return (
    <>
      <div className={k.true_for_profile ? '' : 'false'} title={k.true_for_profile ? '' : 'Absent du profil : volontairement non repris'}>
        {k.keyword}
      </div>
      <div className={k.in_cv ? 'y' : 'n'}>{k.in_cv ? '✓' : '—'}</div>
      <div className={k.in_letter ? 'y' : 'n'}>{k.in_letter ? '✓' : '—'}</div>
    </>
  );
}
