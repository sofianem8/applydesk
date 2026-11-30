import { useState } from 'react';
import { AppWindow, Globe, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { WatchFinding, WatchSite } from '@shared/types';
import { Card, formatDateTime } from '../ui';

const ANTI_ROBOT_RE = /anti-robot|captcha|vérification/i;
const KIND_LABELS: Record<WatchSite['kind'], string> = { rss: 'RSS', workday: 'Workday', eightfold: 'Eightfold', generic: 'Page web' };
const KIND_HELP: Record<WatchSite['kind'], string> = {
  rss: 'Flux RSS 2.0 (site public, agrégateurs) : lecture directe.',
  workday: 'Site Workday : https://<tenant>.wd<N>.myworkdayjobs.com/<site>?q=<mots> ; API JSON publique.',
  eightfold: 'Site Eightfold : https://<site>/careers?location=<lieu>&domain=<domaine> ; API JSON publique.',
  generic: 'Toute autre page de résultats : rendue dans une fenêtre cachée, liens d’offres repérés par heuristique.',
};

type Draft = Pick<WatchSite, 'name' | 'url' | 'kind' | 'notes'> & { link_pattern: string; public_sector: boolean; events: boolean; aggregator: boolean; needs_access: boolean };
const EMPTY: Draft = { name: '', url: '', kind: 'generic', notes: '', link_pattern: '', public_sector: false, events: false, aggregator: false, needs_access: false };

function patternError(p: string): string | null {
  if (!p.trim()) return null;
  try {
    new RegExp(p.trim(), 'i');
    return null;
  } catch {
    return 'Expression régulière invalide';
  }
}

function guessKind(url: string): WatchSite['kind'] {
  if (/myworkdayjobs\.com/i.test(url)) return 'workday';
  if (/\/careers\/?\?.*\bdomain=/i.test(url)) return 'eightfold';
  if (/\.rss(\?|$)|\/rss\b|\/feed\b|\.xml(\?|$)/i.test(url)) return 'rss';
  return 'generic';
}

function newSiteId(): string {
  return 'site-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function SiteForm({ draft, onChange, onSubmit, onCancel, submitLabel }: { draft: Draft; onChange: (d: Draft) => void; onSubmit: () => void; onCancel: () => void; submitLabel: string }) {
  const valid = draft.name.trim() && /^https?:\/\//i.test(draft.url.trim()) && !patternError(draft.link_pattern);
  return (
    <div style={{ padding: '10px 0 4px' }}>
      <div className="grid-2">
        <div className="field">
          <label>Nom</label>
          <input value={draft.name} onChange={(e) => onChange({ ...draft, name: e.target.value })} placeholder="Ex. : Cabinet X" />
        </div>
        <div className="field">
          <label>Type</label>
          <select value={draft.kind} onChange={(e) => onChange({ ...draft, kind: e.target.value as WatchSite['kind'] })}>
            {(Object.keys(KIND_LABELS) as WatchSite['kind'][]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
          <span className="help">{KIND_HELP[draft.kind]}</span>
        </div>
      </div>
      <div className="field">
        <label>URL de la liste d’offres</label>
        <input value={draft.url} onChange={(e) => onChange({ ...draft, url: e.target.value, kind: draft.url ? draft.kind : guessKind(e.target.value) })} onBlur={() => onChange({ ...draft, kind: guessKind(draft.url) === 'generic' ? draft.kind : guessKind(draft.url) })} placeholder="https://…" spellCheck={false} />
      </div>
      <div className="field">
        <label>Notes (transmises au tri : statut, conditions, ce qu’il faut vérifier)</label>
        <input value={draft.notes} onChange={(e) => onChange({ ...draft, notes: e.target.value })} placeholder="Ex. : employé de l’État niveau master, ouvert UE" />
      </div>
      {draft.kind === 'generic' && (
        <div className="field">
          <label>Motif des liens d’offres (optionnel, expression régulière)</label>
          <input value={draft.link_pattern} onChange={(e) => onChange({ ...draft, link_pattern: e.target.value })} placeholder="Ex. : /careers/vacancies/\d+ — vide = liens contenant /job/, /offre, /poste…" spellCheck={false} />
          <span className="help" style={patternError(draft.link_pattern) ? { color: 'var(--red)' } : undefined}>
            {patternError(draft.link_pattern) ?? 'Utile quand les liens vers les offres ne contiennent pas « job », « offre » ou « poste ».'}
          </span>
        </div>
      )}
      <label className="row" style={{ gap: 6, margin: '2px 0 10px', cursor: 'pointer' }}>
        <input type="checkbox" checked={draft.public_sector} onChange={(e) => onChange({ ...draft, public_sector: e.target.checked })} />
        <span className="small">Concours / employeur public : relever la date limite, le grade, l’objet et les conditions, et rappeler avant l’échéance</span>
      </label>
      <label className="row" style={{ gap: 6, margin: '-4px 0 10px', cursor: 'pointer' }}>
        <input type="checkbox" checked={draft.events} onChange={(e) => onChange({ ...draft, events: e.target.checked })} />
        <span className="small">Événements de recrutement (journées de recrutement, salons, forums) : relever la date, le lieu et la date limite d’inscription, rappeler avant, ne jamais évaluer comme une offre</span>
      </label>
      <label className="row" style={{ gap: 6, margin: '-4px 0 10px', cursor: 'pointer' }}>
        <input type="checkbox" checked={draft.aggregator} onChange={(e) => onChange({ ...draft, aggregator: e.target.checked })} />
        <span className="small">Agrégateur / site d’annonces (plusieurs employeurs, offres souvent reprises des sites carrières) : l’employeur est lu dans l’annonce et les offres déjà vues ailleurs sont masquées comme doublons</span>
      </label>
      <label className="row" style={{ gap: 6, margin: '-4px 0 10px', cursor: 'pointer' }}>
        <input type="checkbox" checked={draft.needs_access} onChange={(e) => onChange({ ...draft, needs_access: e.target.checked })} />
        <span className="small">À ouvrir à la main : le site demande une vérification anti-robot, des cookies ou une connexion (bouton « Ouvrir », filtre « À ouvrir »)</span>
      </label>
      <div className="row">
        <button className="btn sm primary" disabled={!valid} onClick={onSubmit}>
          {submitLabel}
        </button>
        <button className="btn sm ghost" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </div>
  );
}

export function SitesCard({ sites, findings, busySiteId, running, onSave, onCheck, onOpenInApp }: { sites: WatchSite[]; findings: WatchFinding[]; busySiteId: string | null; running: boolean; onSave: (sites: WatchSite[]) => Promise<void>; onCheck: (siteId: string) => void; onOpenInApp: (siteId: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Draft>(EMPTY);

  const [onlyBlocked, setOnlyBlocked] = useState(false);

  const update = (id: string, patch: Partial<WatchSite>) => void onSave(sites.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  // the human check may block the listing (site.last_error) or only the posting pages (finding.error)
  const antiRobotOf = (s: WatchSite) => (!!s.last_error && ANTI_ROBOT_RE.test(s.last_error)) || findings.some((f) => f.site_id === s.id && !!f.error && ANTI_ROBOT_RE.test(f.error));
  const needsUser = (s: WatchSite) => s.needs_access || antiRobotOf(s);
  const blockedCount = sites.filter((s) => s.enabled && needsUser(s)).length;
  const shown = onlyBlocked ? sites.filter(needsUser) : sites;

  return (
    <Card
      title="Sites surveillés"
      icon={<Globe size={15} />}
      collapseKey="watch.sites"
      hint={sites.length ? `${sites.filter((x) => x.enabled).length} actif(s) sur ${sites.length}` : undefined}
      actions={
        <div className="row" style={{ gap: 6 }}>
          {(blockedCount > 0 || onlyBlocked) && (
            <button
              className={onlyBlocked ? 'btn sm primary' : 'btn sm'}
              title="Sites à ouvrir une fois dans l’app (vérification anti-robot, cookies ou connexion) avant que la veille puisse les lire"
              onClick={() => setOnlyBlocked((v) => !v)}
            >
              <AppWindow size={12} /> {onlyBlocked ? 'Tous les sites' : `À ouvrir (${blockedCount})`}
            </button>
          )}
          <button className="btn sm" onClick={() => setAdding((a) => !a)}>
            <Plus size={12} /> Ajouter un site
          </button>
        </div>
      }
    >
      {adding && (
        <SiteForm
          draft={draft}
          onChange={setDraft}
          submitLabel="Ajouter"
          onCancel={() => {
            setAdding(false);
            setDraft(EMPTY);
          }}
          onSubmit={() => {
            void onSave([...sites, { id: newSiteId(), name: draft.name.trim(), url: draft.url.trim(), kind: draft.kind, notes: draft.notes.trim(), link_pattern: draft.link_pattern.trim() || undefined, public_sector: draft.public_sector || undefined, events: draft.events || undefined, aggregator: draft.aggregator || undefined, needs_access: draft.needs_access || undefined, enabled: true, last_checked_at: null, last_error: null, last_count: 0 }]);
            setAdding(false);
            setDraft(EMPTY);
          }}
        />
      )}
      {sites.length === 0 ? (
        <p className="muted small" style={{ padding: '12px 0' }}>Aucun site surveillé. Ajoute un flux RSS, un site Workday ou n’importe quelle page de résultats.</p>
      ) : (
        <table className="tbl" style={{ width: '100%', tableLayout: 'fixed' }}>
          <colgroup>
            <col style={{ width: 48 }} />
            <col />
            <col style={{ width: 92 }} />
            <col style={{ width: 128 }} />
            <col style={{ width: 62 }} />
            <col style={{ width: 150 }} />
          </colgroup>
          <thead>
            <tr>
              <th />
              <th>Site</th>
              <th>Type</th>
              <th>Dernière vérification</th>
              <th className="num">Offres</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {[...shown].sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' })).map((s) => {
              const antiRobot = antiRobotOf(s);
              return (
                <tr key={s.id} style={{ opacity: s.enabled ? 1 : 0.6 }}>
                  <td>
                    <label className="switch" title={s.enabled ? 'Surveillé' : 'En pause'}>
                      <input type="checkbox" checked={s.enabled} onChange={(e) => update(s.id, { enabled: e.target.checked })} />
                    </label>
                  </td>
                  <td>
                    {editingId === s.id ? (
                      <SiteForm
                        draft={edit}
                        onChange={setEdit}
                        submitLabel="Enregistrer"
                        onCancel={() => setEditingId(null)}
                        onSubmit={() => {
                          update(s.id, { name: edit.name.trim(), url: edit.url.trim(), kind: edit.kind, notes: edit.notes.trim(), link_pattern: edit.link_pattern.trim() || undefined, public_sector: edit.public_sector || undefined, events: edit.events || undefined, aggregator: edit.aggregator || undefined, needs_access: edit.needs_access || undefined });
                          setEditingId(null);
                        }}
                      />
                    ) : (
                      <>
                        <div style={{ fontWeight: 600 }}>{s.name}</div>
                        <a className="sub" href={s.url} target="_blank" rel="noreferrer" title={s.url} style={{ display: 'block', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {truncate(s.url.replace(/^https?:\/\//, ''), 90)}
                        </a>
                        {s.notes && <div className="sub">{s.notes}</div>}
                        {s.last_error && (
                          <div className="small" style={{ color: 'var(--red)', marginTop: 4 }}>
                            {s.last_error}
                          </div>
                        )}
                      </>
                    )}
                  </td>
                  <td>
                    <span className="chip">{KIND_LABELS[s.kind]}</span>
                    {s.public_sector && (
                      <span className="chip accent" title="Concours / employeur public : date limite, grade et objet relevés">
                        Public
                      </span>
                    )}
                    {s.events && (
                      <span className="chip accent" title="Événements de recrutement : date, lieu et inscription relevés, jamais évalués comme des offres">
                        Événements
                      </span>
                    )}
                    {s.aggregator && (
                      <span className="chip" title="Site d’annonces multi-employeurs : doublons avec les sites carrières masqués">
                        Agrégateur
                      </span>
                    )}
                  </td>
                  <td className="sub" style={{ whiteSpace: 'nowrap' }}>{s.last_checked_at ? formatDateTime(s.last_checked_at) : 'jamais'}</td>
                  <td className="num">{s.last_checked_at ? s.last_count : '—'}</td>
                  <td>
                    <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
                      <button className="btn sm" disabled={running} title="Vérifier ce site maintenant" onClick={() => onCheck(s.id)}>
                        {busySiteId === s.id ? <span className="spinner" style={{ width: 12, height: 12 }} /> : <RefreshCw size={12} />} Vérifier
                      </button>
                      {(antiRobot || s.needs_access || s.kind === 'generic') && (
                        <button
                          className={antiRobot || s.needs_access ? 'btn sm primary' : 'btn sm'}
                          title="Ouvre le site dans une fenêtre de l’app (même session que la veille) : passer une vérification anti-robot ou accepter les cookies, puis relancer « Vérifier »"
                          onClick={() => onOpenInApp(s.id)}
                        >
                          <AppWindow size={12} /> {antiRobot || s.needs_access ? 'Ouvrir dans l’app' : 'Ouvrir'}
                        </button>
                      )}
                      <button
                        className="icon-btn"
                        title="Modifier"
                        onClick={() => {
                          setEditingId(s.id);
                          setEdit({ name: s.name, url: s.url, kind: s.kind, notes: s.notes, link_pattern: s.link_pattern ?? '', public_sector: !!s.public_sector, events: !!s.events, aggregator: !!s.aggregator, needs_access: !!s.needs_access });
                        }}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        className="icon-btn"
                        title="Retirer ce site (les offres déjà trouvées restent listées)"
                        onClick={() => {
                          if (window.confirm(`Retirer « ${s.name} » de la veille ?`)) void onSave(sites.filter((x) => x.id !== s.id));
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}
