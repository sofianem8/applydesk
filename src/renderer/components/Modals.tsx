import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { BellRing, Bot, BriefcaseBusiness, CheckCircle2, ExternalLink, FolderOpen, RefreshCw, Stethoscope, X, XCircle } from 'lucide-react';
import type { EnvCheck, ProfileInfo, Settings } from '@shared/types';
import { api } from '../api';
import { Callout, cleanError, formatDateTime } from './ui';

export function Modal({ title, onClose, children, footer, wide, nav, className }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean; nav?: React.ReactNode; className?: string }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''} ${className ?? ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} title="Fermer (Échap)" aria-label="Fermer">
            <X size={16} />
          </button>
        </div>
        {nav ? (
          <div className="settings-layout">
            <div className="settings-nav">{nav}</div>
            <div className="modal-body">{children}</div>
          </div>
        ) : (
          <div className="modal-body">{children}</div>
        )}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

const MODELS = [
  { value: 'opus', label: 'Opus (recommandé : qualité)' },
  { value: 'sonnet', label: 'Sonnet (rapide, moins cher)' },
  { value: 'fable', label: 'Fable (le plus avancé, si disponible)' },
];

type SettingsSection = 'modeles' | 'poste' | 'alerte' | 'chemins' | 'env';
const SETTINGS_SECTIONS: Array<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
  { id: 'modeles', label: 'Claude et sources', icon: <Bot size={15} /> },
  { id: 'poste', label: 'Poste actuel', icon: <BriefcaseBusiness size={15} /> },
  { id: 'alerte', label: 'Alertes', icon: <BellRing size={15} /> },
  { id: 'chemins', label: 'Dossiers et fichiers', icon: <FolderOpen size={15} /> },
  { id: 'env', label: 'Environnement', icon: <Stethoscope size={15} /> },
];

export function SettingsModal({ settings, onSave, onClose }: { settings: Settings; onSave: (s: Settings) => Promise<void>; onClose: () => void }) {
  const [s, setS] = useState<Settings>(settings);
  const [env, setEnv] = useState<EnvCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [alertTest, setAlertTest] = useState<{ busy: boolean; msg: string; ok: boolean } | null>(null);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => ({ ...p, [k]: v }));
  const [section, setSection] = useState<SettingsSection>(() => {
    try {
      const v = localStorage.getItem('applydesk.settings.section') as SettingsSection | null;
      return v && SETTINGS_SECTIONS.some((x) => x.id === v) ? v : 'modeles';
    } catch {
      return 'modeles';
    }
  });
  const pickSection = (id: SettingsSection) => {
    setSection(id);
    try {
      localStorage.setItem('applydesk.settings.section', id);
    } catch {
      /* préférence non mémorisée */
    }
  };
  const dirty = JSON.stringify(s) !== JSON.stringify(settings);
  const envIssues = env ? [env.claude.ok, env.auth.logged_in, env.python.ok && env.python.docx, env.soffice.ok, env.skill].filter((ok) => !ok).length : 0;

  const check = async () => {
    setChecking(true);
    try {
      setEnv(await api.checkEnv());
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => {
    void check();
  }, []);

  const pathField = (k: keyof Settings, label: string, help: string, kind: 'folder' | 'file') => (
    <div className="field" key={k}>
      <label>{label}</label>
      <div className="field-row">
        <input value={String(s[k])} onChange={(e) => set(k, e.target.value as never)} spellCheck={false} />
        <button
          className="btn sm"
          onClick={async () => {
            const p = kind === 'folder' ? await api.pickFolder(String(s[k])) : await api.pickFile(String(s[k]));
            if (p) set(k, p as never);
          }}
        >
          <FolderOpen size={12} /> Choisir
        </button>
      </div>
      <span className="help">{help}</span>
    </div>
  );

  return (
    <Modal
      title="Réglages"
      className="settings"
      onClose={() => {
        if (!dirty || window.confirm('Fermer sans enregistrer les changements ?')) onClose();
      }}
      nav={SETTINGS_SECTIONS.map((x) => (
        <button key={x.id} className={`nav-item ${section === x.id ? 'active' : ''}`} onClick={() => pickSection(x.id)}>
          {x.icon}
          <span>{x.label}</span>
          {x.id === 'env' && envIssues > 0 && <span className="nav-badge">{envIssues}</span>}
        </button>
      ))}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Annuler
          </button>
          <button
            className="btn primary"
            disabled={saving || !dirty}
            onClick={async () => {
              setSaving(true);
              try {
                await onSave(s);
                onClose();
              } finally {
                setSaving(false);
              }
            }}
          >
            Enregistrer
          </button>
        </>
      }
    >
      {section === 'env' && (
        <div>
        <h3>Environnement</h3>
        <p className="section-lead">Ce dont ApplyDesk a besoin pour fonctionner sur ce Mac.</p>
        {env ? (
          <div className="env-grid">
            <EnvRow ok={env.claude.ok} label="Claude Code (CLI)" detail={env.claude.ok ? `${env.claude.version} — ${env.claude.path}` : 'Introuvable : installe Claude Code ou indique le chemin ci-dessous'} />
            <EnvRow ok={env.auth.logged_in} label="Accès Claude" detail={env.auth.detail} />
            <EnvRow ok={env.python.ok && env.python.docx} label="Python 3 + python-docx" detail={env.python.path ?? 'python3 introuvable'} />
            <EnvRow ok={env.soffice.ok} label="LibreOffice (PDF)" detail={env.soffice.path ?? 'soffice introuvable : pas de PDF'} />
            <EnvRow ok={env.skill} label="Skill candidature-ats" detail={s.skill_path} />
            <EnvRow ok={env.profile} label="Fiche profil Obsidian" detail={s.profile_path} />
            <EnvRow ok={env.session_folder} label="Dossier Candidatures (Documents)" detail={s.session_candidatures_path} />
          </div>
        ) : (
          <p className="muted small">Vérification…</p>
        )}
        <div className="row" style={{ margin: '8px 0 18px' }}>
          <button className="btn sm" onClick={() => void check()} disabled={checking}>
            <RefreshCw size={12} /> Revérifier
          </button>
          {env && !env.auth.logged_in && (
            <button className="btn sm primary" onClick={() => void api.loginClaude()}>
              Se connecter à Claude
            </button>
          )}
          <span className="muted small">« Se connecter » ouvre le Terminal : autorise dans le navigateur, puis colle le code affiché dans le Terminal et valide ; reviens ici et clique « Revérifier ».</span>
        </div>

      </div>
      )}
      {section === 'modeles' && (
        <div>
        <h3>Claude et sources</h3>
        <p className="section-lead">Modèles utilisés, connexion et sources lues pendant une évaluation.</p>
        <div className="grid-2">
          <div className="field">
            <label>Évaluation</label>
            <select value={s.model_eval} onChange={(e) => set('model_eval', e.target.value)}>
              {MODELS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Génération CV + lettre</label>
            <select value={s.model_gen} onChange={(e) => set('model_gen', e.target.value)}>
              {MODELS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Questions sur un poste</label>
            <select value={s.model_chat || 'sonnet'} onChange={(e) => set('model_chat', e.target.value)}>
              {MODELS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Remplissage des formulaires (Postuler avec Claude)</label>
            <select value={s.model_apply || 'sonnet'} onChange={(e) => set('model_apply', e.target.value)}>
              {MODELS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label>Authentification Claude</label>
          <select value={s.auth_mode} onChange={(e) => set('auth_mode', e.target.value as Settings['auth_mode'])}>
            <option value="auto">Automatique (clé API du shell si définie, sinon connexion Claude)</option>
            <option value="subscription">Abonnement Claude (ignorer la clé API, utiliser la session « claude »)</option>
            <option value="api_key">Clé API ANTHROPIC_API_KEY (facturation au jeton)</option>
          </select>
          <span className="help">Le mode abonnement nécessite d’être connecté : lance <code>claude</code> dans un terminal une fois. Le mode clé API consomme le crédit de console.anthropic.com.</span>
        </div>
        <label className="switch field" style={{ flexDirection: 'row' }}>
          <input type="checkbox" checked={s.web_search} onChange={(e) => set('web_search', e.target.checked)} />
          <span>
            Autoriser quelques recherches web pour les fourchettes de salaire <span className="help">(plus long, plus fiable)</span>
          </span>
        </label>
        <label className="switch field" style={{ flexDirection: 'row' }}>
          <input type="checkbox" checked={s.use_library} onChange={(e) => set('use_library', e.target.checked)} />
          <span>
            Chercher dans la bibliothèque Obsidian les livres en lien avec le poste <span className="help">(dossier « Bibliothèque/Fiches de lecture », statut réel conservé)</span>
          </span>
        </label>
        <label className="switch field" style={{ flexDirection: 'row' }}>
          <input type="checkbox" checked={s.use_projects} onChange={(e) => set('use_projects', e.target.checked)} />
          <span>
            Chercher dans le coffre les projets qui renforcent la candidature <span className="help">(dossiers ci-dessous, un projet = un sous-dossier ou une note)</span>
          </span>
        </label>
        {s.use_projects && (
          <div className="field">
            <label>Dossiers du coffre à parcourir (séparés par des virgules)</label>
            <input value={s.project_folders} onChange={(e) => set('project_folders', e.target.value)} />
            <span className="help">Un sous-dossier listé à part (ex. « Clients/Projet X ») est découpé en projets à son propre niveau.</span>
          </div>
        )}
        <label className="switch field" style={{ flexDirection: 'row' }}>
          <input type="checkbox" checked={s.write_vault_notes} onChange={(e) => set('write_vault_notes', e.target.checked)} />
          <span>
            Écrire les évaluations et le suivi dans le coffre Obsidian <span className="help">(« Évaluation du poste.md » et « 🎯 Suivi des Candidatures.md »)</span>
          </span>
        </label>

      </div>
      )}
      {section === 'alerte' && (
        <div>
        <h3>Alertes</h3>
        <p className="section-lead">Être prévenu sur le téléphone et la montre.</p>
        <label className="switch field" style={{ flexDirection: 'row' }}>
          <input type="checkbox" checked={!!s.alert_enabled} onChange={(e) => set('alert_enabled', e.target.checked)} />
          <span>
            Prévenir quand une offre est compatible <span className="help">(les notifications du Mac n’arrivent pas sur l’iPhone ni sur l’Apple Watch : l’alerte passe par l’iPhone)</span>
          </span>
        </label>
        {s.alert_enabled && (
          <>
            <div className="grid-2">
              <div className="field">
                <label>Score minimal (%)</label>
                <input type="number" min={0} max={100} value={s.alert_min_score} onChange={(e) => set('alert_min_score', Number(e.target.value))} />
              </div>
              <div className="field">
                <label>Canal</label>
                <select value={s.alert_channel} onChange={(e) => set('alert_channel', e.target.value as Settings['alert_channel'])}>
                  <option value="mail">E-mail à moi-même (app Mail)</option>
                  <option value="ntfy">ntfy (notification push)</option>
                </select>
              </div>
            </div>
            <label className="switch field" style={{ flexDirection: 'row' }}>
              <input type="checkbox" checked={!!s.alert_score_only} onChange={(e) => set('alert_score_only', e.target.checked)} />
              <span>
                Sur le score seul <span className="help">(quel que soit l’avis de l’évaluation ; décoché : seulement si elle conseille de postuler)</span>
              </span>
            </label>
            {!s.alert_score_only && (
              <label className="switch field" style={{ flexDirection: 'row' }}>
                <input type="checkbox" checked={!!s.alert_conditional} onChange={(e) => set('alert_conditional', e.target.checked)} />
                <span>Aussi pour « Postuler sous conditions »</span>
              </label>
            )}
            {s.alert_channel === 'mail' ? (
              <div className="field">
                <label>Adresse (compte configuré dans Mail)</label>
                <input value={s.alert_mail_to} onChange={(e) => set('alert_mail_to', e.target.value)} placeholder="moi@exemple.fr" spellCheck={false} />
                <span className="help">Envoyé de cette adresse à elle-même. Active les notifications de cette boîte dans Mail (ou Outlook) sur l’iPhone : la montre les reprend.</span>
              </div>
            ) : (
              <div className="grid-2">
                <div className="field">
                  <label>Sujet ntfy</label>
                  <input value={s.alert_ntfy_topic} onChange={(e) => set('alert_ntfy_topic', e.target.value)} placeholder="applydesk-xxxxxxxx" spellCheck={false} />
                  <span className="help">Nom difficile à deviner (quiconque le connaît lit les alertes). Installe ntfy sur l’iPhone et abonne-toi à ce sujet.</span>
                </div>
                <div className="field">
                  <label>Serveur (facultatif)</label>
                  <input value={s.alert_ntfy_server} onChange={(e) => set('alert_ntfy_server', e.target.value)} placeholder="https://ntfy.sh" spellCheck={false} />
                </div>
              </div>
            )}
            {s.alert_channel === 'ntfy' && (
              <label className="switch field" style={{ flexDirection: 'row' }}>
                <input type="checkbox" checked={!!s.alert_mail_replies} onChange={(e) => set('alert_mail_replies', e.target.checked)} />
                <span>
                  Aussi les réponses de recruteurs reçues par e-mail <span className="help">(repérées par « Courrier des recruteurs »)</span>
                </span>
              </label>
            )}
            <div className="row" style={{ marginBottom: 8 }}>
              <button
                className="btn sm"
                disabled={alertTest?.busy}
                onClick={async () => {
                  setAlertTest({ busy: true, msg: 'Envoi…', ok: true });
                  try {
                    await api.testAlert(s);
                    setAlertTest({ busy: false, msg: 'Alerte de test envoyée : regarde ton téléphone.', ok: true });
                  } catch (e) {
                    setAlertTest({ busy: false, msg: cleanError(e), ok: false });
                  }
                }}
              >
                Envoyer une alerte de test
              </button>
              {alertTest && <span className={alertTest.ok ? 'muted small' : 'small'} style={alertTest.ok ? undefined : { color: 'var(--red)' }}>{alertTest.msg}</span>}
            </div>
            <span className="help">Une seule alerte par offre, après l’évaluation (manuelle ou par la veille).</span>
          </>
        )}

      </div>
      )}
      {section === 'poste' && (
        <div>
        <h3>Poste actuel</h3>
        <p className="section-lead">Sert de point de comparaison dans chaque évaluation.</p>
        <div className="grid-2">
          <div className="field">
            <label>Intitulé et employeur</label>
            <input value={s.current_job_label} onChange={(e) => set('current_job_label', e.target.value)} />
          </div>
          <div className="field">
            <label>Salaire brut annuel (k€)</label>
            <input type="number" value={s.current_salary_keur} onChange={(e) => set('current_salary_keur', Number(e.target.value))} />
          </div>
        </div>
        <div className="field">
          <label>Précisions (avantages, télétravail, perspectives, objectif)</label>
          <textarea value={s.current_job_notes} onChange={(e) => set('current_job_notes', e.target.value)} />
        </div>
        <div className="field">
          <label>Règles de véracité</label>
          <textarea
            value={s.truth_rules ?? ''}
            onChange={(e) => set('truth_rules', e.target.value)}
            placeholder="Ex. : Scrum : formation suivie, jamais « certifié ». SQL : niveau opérationnel, pas expert."
          />
          <span className="help">Ce que Claude ne doit jamais surévaluer ou revendiquer. Prioritaire sur le reste de l’évaluation ; reste sur cet ordinateur.</span>
        </div>

      </div>
      )}
      {section === 'chemins' && (
        <div>
        <h3>Dossiers et fichiers</h3>
        <p className="section-lead">Où lire le profil et où ranger les candidatures.</p>
        {pathField('vault_path', 'Coffre Obsidian', 'Racine du coffre (sert au lien obsidian://).', 'folder')}
        {pathField('profile_path', 'Fiche profil', 'Source unique de vérité, relue à chaque évaluation.', 'file')}
        {pathField('strategy_note_path', 'Note de stratégie (salaires, où postuler)', 'Transmise à Claude pour calibrer les packages.', 'file')}
        {pathField('vault_candidatures_path', 'Dossier Candidatures (coffre)', 'Un sous-dossier par candidature.', 'folder')}
        {pathField('session_candidatures_path', 'Dossier Candidatures (Documents)', 'Copie des Word et PDF hors du coffre, un sous-dossier par candidature.', 'folder')}
      <label className="switch field" style={{ flexDirection: 'row' }}>
        <input type="checkbox" checked={!!s.trash_folders_on_close} onChange={(e) => set('trash_folders_on_close', e.target.checked)} />
        <span>
          Mettre le dossier de candidature à la corbeille quand l’annonce est supprimée, refusée ou abandonnée <span className="help">(coffre et Documents ; récupérable dans la Corbeille)</span>
        </span>
      </label>
        {pathField('skill_path', 'Skill candidature-ats', 'Dossier contenant SKILL.md et scripts/.', 'folder')}
        {pathField('claude_path', 'Exécutable claude (facultatif)', 'Laisser vide pour le détecter via le PATH du shell.', 'file')}
        {pathField('signature_image', 'Image de signature (lettres)', 'PNG ou JPG de ta signature manuscrite, insérée entre la formule de politesse et ton nom. Vide ou introuvable = pas de signature.', 'file')}
      </div>
      )}
    </Modal>
  );
}

function EnvRow({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <div className="env">
      {ok ? <CheckCircle2 size={15} className="ok" /> : <XCircle size={15} className="bad" />}
      <div style={{ minWidth: 0 }}>
        <div>{label}</div>
        <small title={detail}>{detail}</small>
      </div>
    </div>
  );
}

export function ProfileModal({ onClose }: { onClose: () => void }) {
  const [p, setP] = useState<ProfileInfo | null>(null);
  useEffect(() => {
    void api.getProfile().then(setP);
  }, []);
  return (
    <Modal
      title="Fiche profil (source de vérité)"
      onClose={onClose}
      wide
      footer={
        <>
          {p?.exists && (
            <button className="btn" onClick={() => void api.openInObsidian(p.path)}>
              <ExternalLink size={13} /> Ouvrir dans Obsidian
            </button>
          )}
          <button className="btn primary" onClick={onClose}>
            Fermer
          </button>
        </>
      }
    >
      {!p && <p className="muted">Chargement…</p>}
      {p && !p.exists && <Callout kind="bad">Fiche introuvable : {p.path}</Callout>}
      {p && p.exists && (
        <>
          <Callout kind="info">
            Dernière modification le {p.mtime ? formatDateTime(p.mtime) : '?'} · {(p.size / 1024).toFixed(0)} Ko · relue à chaque évaluation. Modifie-la dans Obsidian : l’application ne l’édite jamais.
          </Callout>
          <div className="md">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{p.content}</ReactMarkdown>
          </div>
        </>
      )}
    </Modal>
  );
}
