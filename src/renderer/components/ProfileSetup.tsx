import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { BookUser, CheckCircle2, ChevronDown, ChevronRight, ExternalLink, FileUp, ListChecks, MessageCircleQuestion, RefreshCw, Save, Trash2 } from 'lucide-react';
import type { ProfileComposite, ProfileInfo, ProfileQuestion, ProfileSource, Settings } from '@shared/types';
import { api } from '../api';
import { Modal } from './Modals';
import { Callout, formatDate, formatDateTime } from './ui';

const KIND_LABEL: Record<ProfileSource['kind'], string> = {
  obsidian: 'Fiche Obsidian',
  document: 'Document importé',
  questionnaire: 'Questionnaire',
};

const TOPIC_ORDER: ProfileQuestion['topic'][] = ['identite', 'experience', 'competences', 'formation', 'langues', 'mobilite', 'motivation', 'logistique', 'autre'];
const TOPIC_LABEL: Record<ProfileQuestion['topic'], string> = {
  identite: 'Identité et contact',
  experience: 'Expériences',
  competences: 'Compétences',
  formation: 'Formation et certifications',
  langues: 'Langues',
  mobilite: 'Mobilité et disponibilité',
  motivation: 'Motivation et positionnement',
  logistique: 'Logistique (préavis, salaire, contrat)',
  autre: 'Autres',
};

function iconClass(src: ProfileSource): string {
  const ext = src.path.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'docx' || ext === 'doc' || ext === 'rtf') return 'docx';
  if (ext === 'pdf') return 'pdf';
  return 'md';
}

function iconText(src: ProfileSource): string {
  if (src.kind === 'questionnaire') return 'Q/R';
  const ext = src.path.split('.').pop()?.toUpperCase() ?? '';
  return ext.slice(0, 4) || 'DOC';
}

function kChars(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)} k car.` : `${n} car.`;
}

function kib(text: string): string {
  const bytes = new TextEncoder().encode(text).length;
  return `${(bytes / 1024).toFixed(bytes >= 10240 ? 0 : 1)} Ko`;
}

/** One imported document or questionnaire row: label, kind, size, date, enabled switch, remove. */
function SourceRow({ src, busy, onToggle, onRemove }: { src: ProfileSource; busy: boolean; onToggle: (on: boolean) => void; onRemove: () => void }) {
  return (
    <div className="file" style={{ opacity: src.enabled ? 1 : 0.55 }}>
      <div className={`ficon ${iconClass(src)}`}>{iconText(src)}</div>
      <div style={{ minWidth: 0 }}>
        <div className="fname" title={src.label}>
          {src.label}
        </div>
        <div className="fpath" title={src.path}>
          {KIND_LABEL[src.kind]} · {kChars(src.chars)} · {src.kind === 'questionnaire' ? 'mis à jour' : 'importé'} le {formatDate(src.imported_at)}
          {!src.enabled && ' · ignoré'}
        </div>
      </div>
      <div className="factions" style={{ alignItems: 'center' }}>
        {src.kind === 'questionnaire' && (
          <button className="btn sm ghost" title="Ouvrir le fichier du questionnaire" onClick={() => void api.openPath(src.text_path)}>
            <ExternalLink size={12} />
          </button>
        )}
        <label className="switch" title={src.enabled ? 'Transmis à Claude' : 'Non transmis à Claude'}>
          <input type="checkbox" checked={src.enabled} disabled={busy} onChange={(e) => onToggle(e.target.checked)} />
        </label>
        <button className="btn sm ghost" title="Retirer cette source (le fichier d’origine n’est pas touché)" disabled={busy} onClick={onRemove}>
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  );
}

export function ProfileSetup({ settings, selectedJobId, onSettingsChanged, onClose }: { settings: Settings; selectedJobId: string | null; onSettingsChanged: () => Promise<void>; onClose: () => void }) {
  const [obsidian, setObsidian] = useState<ProfileInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importOk, setImportOk] = useState<string | null>(null);

  const [asking, setAsking] = useState(false);
  const [askMessage, setAskMessage] = useState('');
  const [askError, setAskError] = useState<string | null>(null);
  const [questions, setQuestions] = useState<ProfileQuestion[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [savedSource, setSavedSource] = useState<ProfileSource | null>(null);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [composite, setComposite] = useState<ProfileComposite | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const sources = settings.profile_sources ?? [];
  const documents = sources.filter((s) => s.kind === 'document');
  const questionnaire = sources.find((s) => s.kind === 'questionnaire') ?? null;
  const hasAnySource = !!obsidian?.exists || sources.some((s) => s.enabled);
  const answeredCount = useMemo(() => Object.values(answers).filter((a) => a.trim()).length, [answers]);

  useEffect(() => {
    void api.getProfile().then((p) => setObsidian({ ...p, content: '' }));
  }, [settings.profile_path]);

  useEffect(() => {
    return api.onProgress((e) => {
      if (e.task !== 'questions') return;
      if (e.type === 'status') setAskMessage(e.message);
      if (e.type === 'log') setAskMessage(e.line);
    });
  }, []);

  const loadPreview = async () => {
    setPreviewLoading(true);
    try {
      setComposite(await api.getProfileComposite());
    } finally {
      setPreviewLoading(false);
    }
  };
  useEffect(() => {
    if (previewOpen) void loadPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewOpen, settings.profile_sources, settings.profile_path]);

  const importDocument = async () => {
    setBusy(true);
    setImportError(null);
    setImportOk(null);
    try {
      const src = await api.importProfileDocument();
      if (src) {
        await onSettingsChanged();
        setImportOk(`« ${src.label} » importé (${kChars(src.chars)}).`);
      }
    } catch (e) {
      setImportError((e as Error).message.split('\n')[0]);
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (id: string, on: boolean) => {
    setBusy(true);
    try {
      await api.toggleProfileSource(id, on);
      await onSettingsChanged();
    } finally {
      setBusy(false);
    }
  };

  const remove = async (src: ProfileSource) => {
    const what = src.kind === 'questionnaire' ? 'le questionnaire de la liste des sources (le fichier des réponses est conservé)' : `« ${src.label} » des sources (le fichier d’origine n’est pas touché)`;
    if (!window.confirm(`Retirer ${what} ?`)) return;
    setBusy(true);
    try {
      await api.removeProfileSource(src.id);
      await onSettingsChanged();
    } finally {
      setBusy(false);
    }
  };

  const ask = async () => {
    setAsking(true);
    setAskError(null);
    setSavedSource(null);
    setAskMessage('Démarrage…');
    try {
      const qs = await api.askProfileQuestions(selectedJobId);
      setQuestions(qs);
      setAnswers({});
    } catch (e) {
      setAskError((e as Error).message.split('\n')[0]);
    } finally {
      setAsking(false);
      setAskMessage('');
    }
  };

  const saveAnswers = async () => {
    if (!questions) return;
    const payload = questions.filter((q) => answers[q.id]?.trim()).map((q) => ({ question: q.question, answer: answers[q.id].trim(), topic: q.topic }));
    if (!payload.length) return;
    setSaving(true);
    try {
      const src = await api.saveQuestionnaire(payload);
      await onSettingsChanged();
      setSavedSource(src);
      const remaining = questions.filter((q) => !answers[q.id]?.trim());
      setQuestions(remaining.length ? remaining : null);
      setAnswers({});
    } catch (e) {
      setAskError((e as Error).message.split('\n')[0]);
    } finally {
      setSaving(false);
    }
  };

  const grouped = useMemo(() => {
    if (!questions) return [];
    return TOPIC_ORDER.map((t) => ({ topic: t, items: questions.filter((q) => q.topic === t) })).filter((g) => g.items.length);
  }, [questions]);

  return (
    <Modal
      title="Profil : sources des faits sur toi"
      onClose={onClose}
      wide
      footer={
        <button className="btn primary" onClick={onClose}>
          Fermer
        </button>
      }
    >
      {!hasAnySource && obsidian && (
        <Callout kind="info">
          <strong>Aucune source de profil pour l’instant.</strong> ApplyDesk a besoin de faits vrais sur toi pour évaluer une annonce et écrire un dossier. Trois façons, cumulables : (1) lier ta fiche profil Obsidian dans les réglages (facultatif), (2) importer ton CV ou n’importe quel document (.docx, .pdf, .txt, .md, .rtf), (3) répondre aux questions ci-dessous. Tout est relu à chaque évaluation.
        </Callout>
      )}

      {/* ---------------------------------------------------------- 1. sources */}
      <h3 style={{ margin: '14px 0 8px' }}>
        <BookUser size={14} style={{ verticalAlign: -2, marginRight: 6 }} />
        Sources du profil
      </h3>
      <div className="file">
        <div className="ficon md">OBS</div>
        <div style={{ minWidth: 0 }}>
          <div className="fname">Fiche profil Obsidian {obsidian ? obsidian.exists ? <span className="chip ok">présente</span> : <span className="chip warn">introuvable</span> : <span className="chip">…</span>}</div>
          <div className="fpath" title={settings.profile_path}>
            {obsidian?.exists ? `${(obsidian.size / 1024).toFixed(0)} Ko · modifiée le ${obsidian.mtime ? formatDateTime(obsidian.mtime) : '?'} · ` : 'Facultative : l’app fonctionne sans coffre Obsidian · '}
            {settings.profile_path || '(aucun chemin)'}
          </div>
        </div>
        <div className="factions">
          {obsidian?.exists && (
            <button className="btn sm" onClick={() => void api.openInObsidian(settings.profile_path)}>
              <ExternalLink size={12} /> Ouvrir dans Obsidian
            </button>
          )}
        </div>
      </div>
      {documents.map((src) => (
        <SourceRow key={src.id} src={src} busy={busy} onToggle={(on) => void toggle(src.id, on)} onRemove={() => void remove(src)} />
      ))}
      {questionnaire && <SourceRow src={questionnaire} busy={busy} onToggle={(on) => void toggle(questionnaire.id, on)} onRemove={() => void remove(questionnaire)} />}
      <div className="row" style={{ margin: '10px 0 4px', flexWrap: 'wrap' }}>
        <button className="btn" disabled={busy} onClick={() => void importDocument()}>
          {busy ? <span className="spinner" /> : <FileUp size={13} />} Importer un CV ou un document
        </button>
        <span className="muted small">.docx, .pdf, .txt, .md, .rtf — converti en texte et relu à chaque évaluation. Réimporter le même fichier remplace l’ancienne version.</span>
      </div>
      {importError && <Callout kind="bad">{importError}</Callout>}
      {importOk && <Callout kind="ok">{importOk}</Callout>}
      {!obsidian?.exists && settings.profile_path && (
        <p className="muted small" style={{ marginTop: 6 }}>
          La fiche Obsidian est une source parmi d’autres : si tu n’utilises pas Obsidian, ignore cette ligne (ou change le chemin dans les réglages, ⌘,).
        </p>
      )}

      {/* ---------------------------------------------------------- 2. questions */}
      <h3 style={{ margin: '22px 0 8px' }}>
        <MessageCircleQuestion size={14} style={{ verticalAlign: -2, marginRight: 6 }} />
        Compléter par questions
      </h3>
      <p className="muted small" style={{ marginBottom: 10 }}>
        Claude relit tes sources{selectedJobId ? ' et l’annonce sélectionnée' : ''} et te pose 8 à 15 questions précises sur ce qui manque pour écrire une candidature vraie et différenciée (dates, chiffres, niveaux réels, ce que tu ne veux <em>pas</em> revendiquer). Tes réponses sont datées et conservées comme source du profil ; en cas de contradiction, la plus récente prime. Un appel Claude sans outil (Sonnet, ≈ 0,1–0,3 $ avec la clé API, ou décompté de l’abonnement) ; rien n’est lancé tant que tu ne cliques pas.
      </p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button className="btn primary" disabled={asking || saving} onClick={() => void ask()}>
          {asking ? <span className="spinner" /> : <ListChecks size={13} />} {selectedJobId ? 'Poser les questions pour l’annonce sélectionnée' : 'Poser les questions'}
        </button>
        {asking && <span className="muted small">{askMessage || 'Claude prépare les questions…'}</span>}
        {!asking && questions && (
          <button className="btn sm ghost" onClick={() => void ask()}>
            <RefreshCw size={12} /> Nouvelles questions
          </button>
        )}
      </div>
      {askError && (
        <div style={{ marginTop: 8 }}>
          <Callout kind="bad">{askError}</Callout>
        </div>
      )}
      {savedSource && (
        <div style={{ marginTop: 8 }}>
          <Callout kind="ok">
            Réponses enregistrées : <strong>{savedSource.label}</strong>. Elles seront transmises à la prochaine évaluation, génération ou préparation d’entretien.
          </Callout>
        </div>
      )}
      {grouped.length > 0 && (
        <div style={{ marginTop: 12 }}>
          {grouped.map((g) => (
            <div key={g.topic} className="section">
              <h4 style={{ margin: '14px 0 6px' }}>{TOPIC_LABEL[g.topic]}</h4>
              {g.items.map((q) => (
                <div className="field" key={q.id}>
                  <label>{q.question}</label>
                  <textarea rows={2} placeholder={q.placeholder || 'Ta réponse (laisse vide pour passer)'} value={answers[q.id] ?? ''} onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))} />
                  {q.why && <span className="help">{q.why}</span>}
                </div>
              ))}
            </div>
          ))}
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" disabled={saving || answeredCount === 0} onClick={() => void saveAnswers()}>
              {saving ? <span className="spinner" /> : <Save size={13} />} Enregistrer les réponses {answeredCount > 0 ? `(${answeredCount})` : ''}
            </button>
            <span className="muted small">Les questions laissées vides ne sont pas enregistrées ; tu pourras y revenir.</span>
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------- 3. preview */}
      <h3 style={{ margin: '22px 0 8px' }}>
        <button className="btn sm ghost" style={{ padding: '2px 6px' }} onClick={() => setPreviewOpen((o) => !o)}>
          {previewOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        Aperçu du profil transmis à Claude
      </h3>
      {previewOpen && (
        <div>
          {previewLoading && !composite && <p className="muted small">Assemblage…</p>}
          {composite && (
            <>
              <div className="row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
                {composite.sources.length === 0 && <span className="chip warn">aucune source active</span>}
                {composite.sources.map((s) => (
                  <span key={s.id} className={`chip ${s.kind === 'obsidian' ? 'accent' : ''}`} title={s.text_path}>
                    <CheckCircle2 size={12} /> {s.label}
                  </span>
                ))}
                <span className="muted small">
                  {composite.text ? `${kib(composite.text)} · ${composite.sources.length} source${composite.sources.length > 1 ? 's' : ''}` : 'vide'} · fichier : {composite.composite_path}
                </span>
                <button className="btn sm ghost" disabled={previewLoading} onClick={() => void loadPreview()} title="Réassembler">
                  <RefreshCw size={12} />
                </button>
              </div>
              {composite.text ? (
                <div className="md" style={{ maxHeight: 420, overflow: 'auto', padding: '4px 10px', border: '1px solid var(--border)', borderRadius: 10 }}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{composite.text}</ReactMarkdown>
                </div>
              ) : (
                <Callout kind="warn">Rien à transmettre : active au moins une source ci-dessus.</Callout>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
