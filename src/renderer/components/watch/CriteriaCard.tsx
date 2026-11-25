import { useEffect, useState } from 'react';
import { Save, Target } from 'lucide-react';
import type { WatchCriteria } from '@shared/types';
import { DEFAULT_SCHEDULE_HOURS, formatHours } from '@shared/schedule';
import { Callout, Card, Segmented } from '../ui';

const INTERVALS = [1, 3, 6, 12, 24];
const HOURS = Array.from({ length: 24 }, (_, h) => h);

function toList(s: string): string[] {
  return s
    .split(/[,\n;]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function CriteriaCard({ criteria, onSave }: { criteria: WatchCriteria; onSave: (c: WatchCriteria) => Promise<void> }) {
  const [c, setC] = useState<WatchCriteria>(criteria);
  const [include, setInclude] = useState(criteria.keywords_include.join(', '));
  const [exclude, setExclude] = useState(criteria.keywords_exclude.join(', '));
  const [locations, setLocations] = useState(criteria.locations.join(', '));
  const [reminders, setReminders] = useState((criteria.reminder_days ?? [7, 2]).join(', '));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (dirty) return;
    setC(criteria);
    setInclude(criteria.keywords_include.join(', '));
    setExclude(criteria.keywords_exclude.join(', '));
    setLocations(criteria.locations.join(', '));
    setReminders((criteria.reminder_days ?? [7, 2]).join(', '));
  }, [criteria, dirty]);

  const set = <K extends keyof WatchCriteria>(k: K, v: WatchCriteria[K]) => {
    setC((p) => ({ ...p, [k]: v }));
    setDirty(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      await onSave({
        ...c,
        keywords_include: toList(include),
        keywords_exclude: toList(exclude),
        locations: toList(locations),
        min_score: Math.min(90, Math.max(40, Math.round(c.min_score))),
        precheck_min: Math.min(90, Math.max(0, Math.round(c.precheck_min ?? 0))),
        max_auto_per_day: Math.max(0, Math.round(c.max_auto_per_day)),
        reminder_days: [...new Set(reminders.split(/[,;\s]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 90))].sort((a, b) => b - a),
        schedule_hours: [...new Set(c.schedule_hours ?? [])].sort((a, b) => a - b),
      });
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      title="Ce que je recherche"
      icon={<Target size={15} />}
      collapseKey="watch.criteria"
      hint={dirty ? 'Modifications non enregistrées' : undefined}
      actions={
        <button className="btn sm primary" disabled={!dirty || saving} onClick={() => void save()}>
          <Save size={12} /> {saving ? 'Enregistrement…' : 'Enregistrer les critères'}
        </button>
      }
    >
      <div className="field">
        <label>Description libre (postes, niveau, secteurs, contraintes)</label>
        <textarea value={c.description} onChange={(e) => set('description', e.target.value)} rows={4} placeholder="Ex. : chef de projet data ou consultant IA à Lyon, junior à confirmé, télétravail partiel…" />
        <span className="help">Sert au tri par Claude : les nouvelles offres sont comparées à ce texte avant toute évaluation complète.</span>
      </div>
      <div className="grid-2">
        <div className="field">
          <label>Mots-clés favorables (séparés par des virgules)</label>
          <input
            value={include}
            onChange={(e) => {
              setInclude(e.target.value);
              setDirty(true);
            }}
            placeholder="data, IA, automatisation…"
          />
          <span className="help">Indices pour le tri ; règle de secours quand Claude est indisponible (titre ou extrait contenant un de ces termes = correspondance).</span>
        </div>
        <div className="field">
          <label>Mots-clés à exclure (séparés par des virgules)</label>
          <input
            value={exclude}
            onChange={(e) => {
              setExclude(e.target.value);
              setDirty(true);
            }}
            placeholder="Senior Manager, Tax, Stage…"
          />
          <span className="help">Un titre contenant l’un de ces termes est écarté sans appel à Claude.</span>
        </div>
      </div>
      <div className="grid-2">
        <div className="field">
          <label>Lieux acceptés</label>
          <input
            value={locations}
            onChange={(e) => {
              setLocations(e.target.value);
              setDirty(true);
            }}
            placeholder="Lyon, Paris, télétravail"
          />
        </div>
        <div className="field">
          <label>Seuil de génération automatique : score ≥ {c.min_score} / 100</label>
          <input type="range" min={40} max={90} step={1} value={c.min_score} onChange={(e) => set('min_score', Number(e.target.value))} />
          <span className="help">En dessous du seuil, l’offre est évaluée et affichée, mais aucun dossier n’est produit.</span>
        </div>
      </div>

      <label className="switch field" style={{ flexDirection: 'row' }}>
        <input type="checkbox" checked={c.auto_evaluate} onChange={(e) => set('auto_evaluate', e.target.checked)} />
        <span>
          Évaluer automatiquement les offres qui correspondent <span className="help">(sinon elles attendent dans « Offres trouvées » et tu lances l’évaluation à la main)</span>
        </span>
      </label>
      <div className="field">
        <label>Pré-contrôle avant l’évaluation automatique : {(c.precheck_min ?? 0) > 0 ? `score estimé ≥ ${c.precheck_min} / 100` : 'désactivé'}</label>
        <input type="range" min={0} max={90} step={5} value={c.precheck_min ?? 0} disabled={!c.auto_evaluate} onChange={(e) => set('precheck_min', Number(e.target.value))} />
        <span className="help">
          Le tri ne voit que l’intitulé et un court extrait. Avant chaque évaluation automatique, le texte entier de l’offre est lu face à ton profil (langues exigées, années demandées, spécialité) et son score est estimé : en dessous de ce seuil, l’offre reste dans « Offres trouvées » avec la raison, sans évaluation ni annonce créée. 0 = tout évaluer comme avant.
        </span>
      </div>
      <label className="switch field" style={{ flexDirection: 'row' }}>
        <input type="checkbox" checked={c.auto_generate} disabled={!c.auto_evaluate} onChange={(e) => set('auto_generate', e.target.checked)} />
        <span>
          Générer le CV et la lettre quand le score atteint le seuil <span className="help">(skill candidature-ats, fichiers déposés dans le coffre et le dossier Candidatures des Documents)</span>
        </span>
      </label>
      <label className="switch field" style={{ flexDirection: 'row' }}>
        <input type="checkbox" checked={c.with_email} disabled={!c.auto_generate} onChange={(e) => set('with_email', e.target.checked)} />
        <span>Rédiger aussi le mail d’accompagnement</span>
      </label>

      <div className="grid-3">
        <div className="field">
          <label>Langue du dossier</label>
          <Segmented<WatchCriteria['generate_lang']>
            value={c.generate_lang}
            options={[
              { value: 'auto', label: 'Selon l’annonce' },
              { value: 'fr', label: 'Français' },
              { value: 'en', label: 'Anglais' },
            ]}
            onChange={(v) => set('generate_lang', v)}
          />
        </div>
        <div className="field">
          <label>Fréquence des vérifications</label>
          <Segmented<WatchCriteria['schedule_mode']>
            value={c.schedule_mode ?? 'times'}
            options={[
              { value: 'times', label: 'Heures fixes' },
              { value: 'interval', label: 'Intervalle' },
            ]}
            onChange={(v) => set('schedule_mode', v)}
          />
          {(c.schedule_mode ?? 'times') === 'interval' && (
            <select value={c.interval_hours} onChange={(e) => set('interval_hours', Number(e.target.value))} style={{ marginTop: 6 }}>
              {INTERVALS.map((h) => (
                <option key={h} value={h}>
                  {h === 1 ? 'Toutes les heures' : h === 24 ? 'Une fois par jour' : `Toutes les ${h} heures`}
                </option>
              ))}
            </select>
          )}
          <span className="help">Tant que l’application est ouverte, et seulement après une première vérification lancée à la main (« Vérifier maintenant »).</span>
        </div>
        <div className="field">
          <label>Évaluations automatiques par jour (max.)</label>
          <input type="number" min={0} max={50} value={c.max_auto_per_day} onChange={(e) => set('max_auto_per_day', Number(e.target.value))} />
          <span className="help">Garde-fou de coût : au-delà, les correspondances attendent le lendemain.</span>
        </div>
        <div className="field">
          <label>Rappels avant la date limite (jours)</label>
          <input
            value={reminders}
            onChange={(e) => {
              setReminders(e.target.value);
              setDirty(true);
            }}
            placeholder="7, 2"
          />
          <span className="help">Notification quand une offre retenue (non ignorée, candidature pas encore envoyée) arrive à J-n de sa date limite. Vide = aucun rappel.</span>
        </div>
      </div>
      {(c.schedule_mode ?? 'times') === 'times' && (
        <div className="field">
          <label>Heures de vérification</label>
          <div className="hour-picker">
            <div className="hour-strip" role="group" aria-label="Heures de vérification">
              {HOURS.map((h) => {
                const on = (c.schedule_hours ?? []).includes(h);
                const night = h < 7 || h > 21;
                return (
                  <button
                    key={h}
                    type="button"
                    className={`hour-cell${on ? ' on' : ''}${night ? ' night' : ''}`}
                    aria-pressed={on}
                    title={`${h} h`}
                    onClick={() => set('schedule_hours', on ? (c.schedule_hours ?? []).filter((x) => x !== h) : [...(c.schedule_hours ?? []), h].sort((a, b) => a - b))}
                  >
                    {h}
                  </button>
                );
              })}
            </div>
            <button type="button" className="btn sm ghost" style={{ flex: 'none' }} onClick={() => set('schedule_hours', [...DEFAULT_SCHEDULE_HOURS])}>
              Par défaut
            </button>
          </div>
          <span className="help">
            {(c.schedule_hours ?? []).length
              ? `Vérification à ${formatHours(c.schedule_hours)} (heure locale). Un créneau manqué app fermée est rattrapé une fois à la réouverture.`
              : 'Aucune heure cochée : pas de vérification automatique.'}
          </span>
        </div>
      )}
      <Callout kind="info">
        Coût indicatif : tri des nouvelles offres (Sonnet, sans outil) quelques centimes par vérification, plus la lecture de la page des offres retenues (objet, conditions, date limite ; quelques centimes) ; le pré-contrôle de chaque offre avant son évaluation automatique (≈ 0,30 $) ; chaque évaluation ≈ 1–2 $ ; chaque dossier ≈ 2–4 $ avec la clé API, ou décompté du quota de l’abonnement. Garde-fous : rien ne tourne tout seul avant ta première vérification à la main ; les offres déjà en ligne au premier passage sur un site sont enregistrées sans tri ; seules les correspondances publiées depuis moins de 30 jours (ou sans date) sont évaluées automatiquement, les plus anciennes attendent ton clic ; plafond quotidien de {c.max_auto_per_day} évaluation(s) (un échec ne compte pas). Avec les deux cases cochées, l’app lance seule ces évaluations et les dossiers correspondants tant qu’elle est ouverte ; décoche-les pour ne rien dépenser sans ton accord.
      </Callout>
    </Card>
  );
}
