import { useEffect, useState, type ReactNode } from 'react';
import { AppWindow, CheckCircle2, LogIn, MousePointerClick, Send, Square, TriangleAlert, Upload } from 'lucide-react';
import type { ApplySession, Job } from '@shared/types';
import { api } from '../api';
import { Callout, Card } from './ui';

const REPORT_LABEL: Record<NonNullable<ApplySession['report']>, { kind: 'warn' | 'info' | 'ok' | 'bad'; icon: ReactNode; title: string }> = {
  login_required: { kind: 'info', icon: <LogIn size={14} />, title: 'À toi : connecte-toi dans la fenêtre de candidature' },
  needs_input: { kind: 'warn', icon: <TriangleAlert size={14} />, title: 'Claude a besoin de réponses' },
  ready_to_submit: { kind: 'ok', icon: <CheckCircle2 size={14} />, title: 'Formulaire rempli : relis, coche les consentements et envoie toi-même' },
  blocked: { kind: 'bad', icon: <TriangleAlert size={14} />, title: 'Claude est bloqué' },
};

/** « Postuler avec Claude » : Claude fills the application form in an ApplyDesk browser window. */
export function ApplyCard({ job, onJobChanged }: { job: Job; onJobChanged: (j: Job) => void }) {
  const [session, setSession] = useState<ApplySession | null>(null);
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let alive = true;
    void api.applyGetSessions().then((all) => alive && setSession(all.find((s) => s.job_id === job.id) ?? null));
    const off = api.onApply((all) => setSession(all.find((s) => s.job_id === job.id) ?? null));
    return () => {
      alive = false;
      off();
    };
  }, [job.id]);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    setPending(true);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      setPending(false);
    }
  };

  const hasDossier = job.generations.some((g) => g.result?.files?.length);
  const hasUrl = /^https?:\/\//i.test(job.source_url.trim());
  const live = session && (session.phase === 'starting' || session.phase === 'working' || session.phase === 'waiting_user');
  const working = session?.phase === 'starting' || session?.phase === 'working';
  const rep = session?.report ? REPORT_LABEL[session.report] : null;
  const sent = job.status === 'envoye' || job.status === 'entretien' || job.status === 'offre' || job.status === 'refus';

  return (
    <Card
      title="Postuler avec Claude"
      icon={<MousePointerClick size={15} />}
      hint="Claude remplit le formulaire du site dans une fenêtre d’ApplyDesk. Tu te connectes et tu cliques sur « Envoyer » toi-même."
      actions={session?.cost_usd != null ? <span className="muted small">{session.cost_usd.toFixed(2)} $</span> : undefined}
    >
      {!live && (
        <>
          {!hasUrl && <Callout kind="warn">Ajoute le lien de l’offre dans l’onglet Annonce : Claude part de cette page.</Callout>}
          {!hasDossier && <Callout kind="info">Génère d’abord le CV et la lettre : Claude les dépose dans le formulaire.</Callout>}
          <div className="row wrap" style={{ gap: 12, alignItems: 'center' }}>
            <button className="btn primary lg" disabled={pending || !hasUrl || !hasDossier} onClick={() => void act(() => api.applyStart(job.id))}>
              <MousePointerClick size={16} /> {session ? 'Relancer Claude sur le formulaire' : 'Postuler avec Claude'}
            </button>
            {session?.window_open && (
              <button className="btn" onClick={() => void api.applyShowWindow(job.id)}>
                <AppWindow size={14} /> Afficher la fenêtre
              </button>
            )}
            <span className="small muted" style={{ flex: 1, minWidth: 260 }}>
              La fenêtre s’ouvre sur l’offre. Si le site demande de se connecter, Claude s’arrête et tu te connectes toi-même. Il ne tape jamais de mot de passe, ne coche pas les consentements et ne clique pas sur l’envoi final.
            </span>
          </div>
          {session?.phase === 'error' && session.error && (
            <Callout kind="bad">
              <b>La session s’est arrêtée.</b> {session.error}
            </Callout>
          )}
          {session?.phase === 'ended' && !sent && session.report === 'ready_to_submit' && (
            <div className="row" style={{ marginTop: 12, gap: 10 }}>
              <span className="small">Tu as cliqué sur « Envoyer » dans la fenêtre ?</span>
              <button className="btn sm" onClick={() => void act(async () => onJobChanged(await api.applyMarkSent(job.id)))}>
                <Send size={13} /> Marquer la candidature comme envoyée
              </button>
            </div>
          )}
        </>
      )}

      {live && session && (
        <>
          <div className="row wrap" style={{ gap: 10, marginBottom: 12 }}>
            {working ? (
              <span className="row small" style={{ gap: 8 }}>
                <span className="spinner" /> Claude remplit le formulaire… {session.steps.length ? `(${session.steps[session.steps.length - 1]})` : ''}
              </span>
            ) : (
              <span className="small muted">Claude attend ta réponse.</span>
            )}
            <div className="spacer" />
            {session.window_open && (
              <button className="btn sm" onClick={() => void api.applyShowWindow(job.id)}>
                <AppWindow size={13} /> Afficher la fenêtre
              </button>
            )}
            <button className="btn sm ghost" onClick={() => void act(() => api.applyStop(job.id))}>
              <Square size={12} /> Arrêter Claude
            </button>
          </div>
          <div className="small muted" style={{ marginBottom: 10, wordBreak: 'break-all' }}>
            Page : {session.url}
          </div>

          {rep && !working && (
            <Callout kind={rep.kind}>
              <div className="row" style={{ gap: 6, marginBottom: 4 }}>
                {rep.icon} <b>{rep.title}</b>
              </div>
              {session.message}
            </Callout>
          )}

          {!working && session.missing.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>
                Questions laissées vides
              </div>
              <ul className="small" style={{ margin: '0 0 8px', paddingLeft: 18 }}>
                {session.missing.map((m, i) => (
                  <li key={i}>
                    {m.question}
                    {m.note ? <span className="muted"> ({m.note})</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!working && session.consents.length > 0 && (
            <div style={{ marginTop: 6 }}>
              <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>
                Cases à cocher toi-même (ou à laisser décochées)
              </div>
              <ul className="small" style={{ margin: '0 0 8px', paddingLeft: 18 }}>
                {session.consents.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}

          {!working && session.report !== 'ready_to_submit' && (
            <div className="field" style={{ marginTop: 10, marginBottom: 0 }}>
              <label>{session.missing.length ? 'Tes réponses (Claude les saisit telles quelles)' : 'Message à Claude (facultatif)'}</label>
              <textarea
                placeholder={session.report === 'login_required' ? 'Rien à écrire : connecte-toi dans la fenêtre puis clique sur Continuer.' : 'Ex. : prétentions 52 000 € brut annuel ; disponible au 1er mars ; préavis de 2 mois…'}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
              />
            </div>
          )}

          {!working && (
            <div className="row wrap" style={{ gap: 10, marginTop: 12 }}>
              {session.report !== 'ready_to_submit' ? (
                <button
                  className="btn primary"
                  disabled={pending}
                  onClick={() =>
                    void act(async () => {
                      await api.applyContinue(job.id, reply);
                      setReply('');
                    })
                  }
                >
                  {session.report === 'login_required' ? <LogIn size={14} /> : <Send size={14} />} {session.report === 'login_required' ? 'Je suis connecté, continuer' : 'Continuer'}
                </button>
              ) : (
                <>
                  <button className="btn primary" disabled={pending} onClick={() => void act(async () => onJobChanged(await api.applyMarkSent(job.id)))}>
                    <Send size={14} /> J’ai envoyé la candidature
                  </button>
                  <button className="btn" disabled={pending} onClick={() => void act(() => api.applyContinue(job.id, reply || 'Vérifie encore le formulaire : j’ai corrigé ou ajouté quelque chose.'))}>
                    Faire revérifier par Claude
                  </button>
                </>
              )}
            </div>
          )}

          {(session.filled.length > 0 || session.uploaded.length > 0) && (
            <details style={{ marginTop: 14 }}>
              <summary className="small" style={{ cursor: 'pointer' }}>
                Ce que Claude a saisi ({session.filled.length} champ{session.filled.length > 1 ? 's' : ''}
                {session.uploaded.length ? `, ${session.uploaded.length} fichier${session.uploaded.length > 1 ? 's' : ''}` : ''})
              </summary>
              <table className="tbl small" style={{ marginTop: 8 }}>
                <tbody>
                  {session.uploaded.map((u) => (
                    <tr key={u}>
                      <td>
                        <Upload size={12} style={{ verticalAlign: -2 }} /> Fichier
                      </td>
                      <td>{u}</td>
                    </tr>
                  ))}
                  {session.filled.map((f, i) => (
                    <tr key={i}>
                      <td>{f.field}</td>
                      <td>{f.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
          {session.steps.length > 0 && (
            <details style={{ marginTop: 8 }}>
              <summary className="small muted" style={{ cursor: 'pointer' }}>
                Journal des actions ({session.steps.length})
              </summary>
              <div className="log">
                {session.steps.map((s, i) => (
                  <div key={i}>{s}</div>
                ))}
              </div>
            </details>
          )}
        </>
      )}
      {error && <Callout kind="bad">{error}</Callout>}
    </Card>
  );
}
