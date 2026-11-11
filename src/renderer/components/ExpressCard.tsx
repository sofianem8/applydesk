import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, FolderOpen, RefreshCw, RotateCcw, Send, Trash2, Zap } from 'lucide-react';
import type { ExpressRequest, ExpressSettingsPatch, ExpressState } from '@shared/types';
import { api } from '../api';
import { Card, formatDateTime } from './ui';

const STATE_LABEL: Record<ExpressRequest['state'], { text: string; chip: string }> = {
  en_attente: { text: 'En attente', chip: '' },
  en_cours: { text: 'En cours', chip: 'warn' },
  envoye: { text: 'Envoyé', chip: 'ok' },
  icloud: { text: 'Dans iCloud', chip: 'ok' },
  a_verifier: { text: 'À vérifier', chip: 'warn' },
  erreur: { text: 'Échec', chip: 'bad' },
};

const EXAMPLE = `Mail du recruteur : prenom.nom@entreprise.com
Type de poste : Consultant
Langue : FR            (facultatif, anglais par défaut)
Entreprise : …         (facultatif, déduite de l’adresse)
Événement : …          (facultatif)`;

export function ExpressCard({ initial, onOpenJob, onError }: { initial: ExpressState; onOpenJob: (id: string) => void; onError: (msg: string) => void }) {
  const [x, setX] = useState<ExpressState>(initial);
  const [busy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(!initial.enabled);
  const [senders, setSenders] = useState(initial.trigger_senders.join(', '));
  const [from, setFrom] = useState(initial.send_from);
  useEffect(() => api.onExpress(setX), []);

  const guard = async (fn: () => Promise<ExpressState>) => {
    try {
      setX(await fn());
    } catch (e) {
      onError((e as Error).message.split('\n')[0].replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    }
  };
  const save = (patch: ExpressSettingsPatch) => guard(() => api.expressSaveSettings(patch));
  const check = async () => {
    setBusy(true);
    await guard(() => api.expressRunNow());
    setBusy(false);
  };

  const active = x.requests.filter((r) => r.state === 'en_cours' || r.state === 'en_attente').length;
  return (
    <Card
      title="CV express (événements)"
      icon={<Zap size={15} />}
      hint={x.enabled ? `Actif · vérifie toutes les ${x.interval_minutes} min${active ? ` · ${active} en cours` : ''}` : 'Désactivé'}
      actions={
        <button className="btn sm" disabled={busy || x.running || !x.enabled} onClick={() => void check()} title="Cherche tout de suite un nouveau mémo dans tes boîtes">
          {busy || x.running ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <RefreshCw size={12} />} Vérifier
        </button>
      }
    >
      <label className="switch field" style={{ flexDirection: 'row' }}>
        <input type="checkbox" checked={x.enabled} onChange={(e) => void save({ enabled: e.target.checked })} />
        <span>
          Pendant un salon, envoie-toi un mail-mémo : ApplyDesk génère un CV pour ce poste et l’envoie au recruteur depuis ton adresse d’envoi (réglages), avec une copie dans iCloud Drive.{' '}
          <span className="help">Le Mac doit rester allumé, éveillé et ApplyDesk ouvert ; seuls les mémos reçus après l’activation sont traités, et seulement s’ils viennent de tes propres adresses.</span>
        </span>
      </label>
      <pre className="small" style={{ background: 'var(--bg-2, rgba(127,127,127,.08))', padding: '8px 10px', borderRadius: 6, whiteSpace: 'pre-wrap', margin: '4px 0 8px' }}>{EXAMPLE}</pre>
      <p className="help" style={{ marginTop: 0 }}>
        Le mémo est lu en entier par Claude : tu peux aussi écrire librement (« CV en français », « équipe Advisory », le nom du recruteur…). Sans adresse de recruteur, le CV va seulement dans iCloud Drive et dans le mail de confirmation.
      </p>

      <button className="btn sm ghost" style={{ alignSelf: 'flex-start', padding: '0 2px' }} onClick={() => setSettingsOpen((v) => !v)}>
        {settingsOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Réglages
      </button>
      {settingsOpen && (
        <div style={{ paddingLeft: 14, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label className="switch field" style={{ flexDirection: 'row' }}>
            <input type="checkbox" checked={x.auto_send} onChange={(e) => void save({ auto_send: e.target.checked })} />
            <span>
              Envoyer au recruteur sans relecture <span className="help">(décoché : le CV et le mail proposé arrivent seulement chez toi)</span>
            </span>
          </label>
          <label className="switch field" style={{ flexDirection: 'row' }}>
            <input type="checkbox" checked={x.attach_letter} onChange={(e) => void save({ attach_letter: e.target.checked })} />
            <span>Joindre aussi la lettre de motivation</span>
          </label>
          <label className="switch field" style={{ flexDirection: 'row' }}>
            <input type="checkbox" checked={x.confirm_to_self} onChange={(e) => void save({ confirm_to_self: e.target.checked })} />
            <span>
              Me répondre avec le CV et ce qui a été fait <span className="help">(visible sur le téléphone ; objet marqué [ApplyDesk])</span>
            </span>
          </label>
          <div className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="small">Langue par défaut</span>
            <select value={x.lang} onChange={(e) => void save({ lang: e.target.value as ExpressState['lang'] })} style={{ width: 'auto' }}>
              <option value="en">Anglais</option>
              <option value="fr">Français</option>
              <option value="auto">Selon l’entreprise</option>
            </select>
            <span className="small">Modèle</span>
            <select value={x.model} onChange={(e) => void save({ model: e.target.value })} style={{ width: 'auto' }}>
              <option value="">Comme la génération</option>
              <option value="sonnet">Sonnet (plus rapide)</option>
              <option value="opus">Opus</option>
            </select>
          </div>
          <div className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="small">Vérifier toutes les</span>
            <input type="number" min={1} max={60} value={x.interval_minutes} onChange={(e) => void save({ interval_minutes: Number(e.target.value) || 2 })} style={{ width: 56 }} />
            <span className="small">min · au plus</span>
            <input type="number" min={1} max={50} value={x.max_per_day} onChange={(e) => void save({ max_per_day: Number(e.target.value) || 15 })} style={{ width: 56 }} />
            <span className="small">CV par jour</span>
          </div>
          <div className="field">
            <label>Envoyer depuis</label>
            <div className="field-row">
              <input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="vide = la boîte où le mémo est arrivé" spellCheck={false} />
              <button className="btn sm" disabled={from.trim().toLowerCase() === x.send_from} onClick={() => void save({ send_from: from })}>
                Enregistrer
              </button>
            </div>
            <span className="help">Une adresse d’un compte de l’app Mail.</span>
          </div>
          <div className="field">
            <label>Adresses autorisées à envoyer un mémo</label>
            <div className="field-row">
              <input value={senders} onChange={(e) => setSenders(e.target.value)} placeholder="vide = les adresses des boîtes surveillées" spellCheck={false} />
              <button className="btn sm" onClick={() => void save({ trigger_senders: senders.split(/[,;\s]+/).filter(Boolean) })}>
                Enregistrer
              </button>
            </div>
          </div>
          <div className="field">
            <label>Dossier iCloud Drive</label>
            <div className="field-row">
              <input value={x.icloud_dir} readOnly />
              <button
                className="btn sm"
                onClick={() =>
                  void (async () => {
                    const p = await api.pickFolder(x.icloud_dir);
                    if (p) await save({ icloud_dir: p });
                  })()
                }
              >
                Choisir…
              </button>
            </div>
          </div>
        </div>
      )}

      {x.requests.length > 0 && (
        <div style={{ marginTop: 10 }}>
          {x.requests.slice(0, 15).map((r) => (
            <div key={r.id} className="row" style={{ padding: '8px 0', borderTop: '1px solid var(--border)', gap: 10, alignItems: 'flex-start' }}>
              <span className={`chip ${STATE_LABEL[r.state].chip}`} style={{ flex: 'none' }}>
                {r.state === 'en_cours' && <span className="spinner" style={{ width: 10, height: 10, marginRight: 4 }} />}
                {STATE_LABEL[r.state].text}
              </span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <strong>{r.title || 'Poste à préciser'}</strong>
                {r.company && <span> · {r.company}</span>}
                {r.lang && <span className="chip" style={{ marginLeft: 6 }}>{r.lang.toUpperCase()}</span>}
                <div className="small muted">
                  {formatDateTime(r.received_at)} · {r.recruiter_email || 'sans adresse de recruteur'}
                  {r.company_basis && r.company_basis !== 'indiquée dans le mémo' ? ` · entreprise déduite : ${r.company_basis}` : ''}
                  {r.cost_usd ? ` · ${r.cost_usd.toFixed(2)} $` : ''}
                </div>
                <div className="small" style={r.error ? { color: 'var(--red)' } : undefined}>
                  {r.error || r.step}
                </div>
              </div>
              <div className="row" style={{ flex: 'none', gap: 4 }}>
                {r.job_id && (
                  <button className="btn sm ghost" onClick={() => onOpenJob(r.job_id!)} title="Ouvrir le dossier dans ApplyDesk">
                    Dossier
                  </button>
                )}
                {r.icloud_dir && (
                  <button className="icon-btn" title="Afficher dans iCloud Drive" onClick={() => void api.revealPath(r.icloud_dir!)}>
                    <FolderOpen size={14} />
                  </button>
                )}
                {(r.state === 'a_verifier' || (r.state === 'icloud' && r.recruiter_email)) && (
                  <button className="btn sm primary" title={`Envoyer le CV et le mail tels quels à ${r.recruiter_email}`} onClick={() => void guard(() => api.expressSendNow(r.id))}>
                    <Send size={12} /> Envoyer
                  </button>
                )}
                {r.state === 'erreur' && (
                  <button className="icon-btn" title="Relancer" onClick={() => void guard(() => api.expressRetry(r.id))}>
                    <RotateCcw size={14} />
                  </button>
                )}
                {r.state !== 'en_cours' && (
                  <button className="icon-btn" title="Retirer de la liste (le dossier reste)" onClick={() => void guard(() => api.expressDismiss(r.id))}>
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
