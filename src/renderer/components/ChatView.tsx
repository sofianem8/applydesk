import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Copy, Globe, MessagesSquare, Send, Square, Trash2 } from 'lucide-react';
import type { ChatMessage, Job, ProgressEvent } from '@shared/types';
import { api } from '../api';
import { Callout, Card, formatDateTime, formatDuration } from './ui';

const STARTERS = [
  'Quels sont mes trois meilleurs arguments pour ce poste ?',
  'Quels écarts un recruteur va-t-il relever, et comment y répondre ?',
  'À quoi ressemble probablement une journée type dans ce poste ?',
  'Que sait-on de cet employeur (culture, actualité, réputation) ?',
  'Rédige un court message LinkedIn au recruteur.',
];

const WEB_KEY = 'applydesk.chat.web';

function readWeb(): boolean {
  try {
    return localStorage.getItem(WEB_KEY) === '1';
  } catch {
    return false;
  }
}

/** « Questions » tab: a conversation with Claude about one job, with the posting, profile and evaluation as context. */
export function ChatView({ job, onJobChanged, onError }: { job: Job; onJobChanged: (j: Job) => void; onError: (msg: string) => void }) {
  const [input, setInput] = useState('');
  const [web, setWeb] = useState(readWeb);
  const [pending, setPending] = useState<{ question: string; status: string; startedAt: number } | null>(null);
  const [, setTick] = useState(0);
  const endRef = useRef<HTMLDivElement | null>(null);
  const messages = job.chat ?? [];
  const lastAnswer = [...messages].reverse().find((m) => m.role === 'assistant');

  // A different job resets the pending state shown here (the run itself keeps going in main).
  useEffect(() => setPending(null), [job.id]);

  useEffect(
    () =>
      api.onProgress((e: ProgressEvent) => {
        if (e.task !== 'chat' || e.jobId !== job.id || e.type !== 'status') return;
        setPending((p) => (p ? { ...p, status: e.message } : p));
      }),
    [job.id],
  );

  useEffect(() => {
    if (!pending) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [pending]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, pending?.question]);

  const toggleWeb = () => {
    setWeb((w) => {
      try {
        localStorage.setItem(WEB_KEY, w ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !w;
    });
  };

  const ask = async (text: string) => {
    const q = text.trim();
    if (!q || pending) return;
    setInput('');
    setPending({ question: q, status: web ? 'Recherche…' : 'Réflexion…', startedAt: Date.now() });
    try {
      onJobChanged(await api.askJob(job.id, q, { web }));
    } catch (e) {
      const msg = (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '').split('\n')[0];
      setInput(q);
      if (!/^Annulé/.test(msg)) onError(msg);
    } finally {
      setPending(null);
    }
  };

  const clear = async () => {
    if (!window.confirm('Effacer toute la conversation sur cette annonce ?')) return;
    onJobChanged(await api.updateJob(job.id, { chat: [] }));
  };

  return (
    <Card
      title="Questions à l’IA"
      icon={<MessagesSquare size={15} />}
      hint="Pose n’importe quelle question sur ce poste : Claude a sous les yeux l’annonce, ton profil, l’évaluation et tes précisions"
      actions={
        messages.length > 0 && (
          <button className="btn sm ghost" disabled={!!pending} onClick={() => void clear()} title="Effacer la conversation">
            <Trash2 size={12} /> Effacer
          </button>
        )
      }
    >
      {!job.posting.trim() && <Callout kind="info">L’annonce est vide : colle-la dans l’onglet Annonce pour des réponses précises.</Callout>}
      <div className="chat">
        {messages.length === 0 && !pending && (
          <div className="chat-empty">
            <p className="muted small">Quelques idées pour commencer :</p>
            <div className="chat-chips">
              {STARTERS.map((s) => (
                <button key={s} className="chat-chip" onClick={() => void ask(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <Bubble key={m.id} m={m} />
        ))}
        {pending && (
          <>
            <div className="chat-msg user">
              <div className="chat-bubble">{pending.question}</div>
            </div>
            <div className="chat-msg assistant">
              <div className="chat-bubble chat-pending">
                <span className="spinner" /> {pending.status} <span className="muted small">{formatDuration(Date.now() - pending.startedAt)}</span>
                <button className="btn sm ghost" onClick={() => void api.cancelAsk(job.id)}>
                  <Square size={11} /> Arrêter
                </button>
              </div>
            </div>
          </>
        )}
        {!pending && lastAnswer?.followups && lastAnswer.followups.length > 0 && messages[messages.length - 1]?.id === lastAnswer.id && (
          <div className="chat-chips">
            {lastAnswer.followups.map((f) => (
              <button key={f} className="chat-chip" onClick={() => void ask(f)}>
                {f}
              </button>
            ))}
          </div>
        )}
        <div ref={endRef} />
      </div>
      <div className="chat-input">
        <textarea
          placeholder="Ta question sur ce poste… (Entrée pour envoyer, Maj+Entrée pour aller à la ligne)"
          value={input}
          rows={2}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void ask(input);
            }
          }}
        />
        <div className="row" style={{ gap: 8 }}>
          <button className={`btn sm ${web ? 'active-toggle' : 'ghost'}`} onClick={toggleWeb} title="Autoriser Claude à chercher sur le web (employeur, salaires, actualité). Plus lent et un peu plus coûteux.">
            <Globe size={12} /> Web {web ? 'activé' : 'désactivé'}
          </button>
          <div className="spacer" />
          <button className="btn primary" disabled={!input.trim() || !!pending} onClick={() => void ask(input)}>
            <Send size={14} /> Envoyer
          </button>
        </div>
      </div>
    </Card>
  );
}

function Bubble({ m }: { m: ChatMessage }) {
  if (m.role === 'user') {
    return (
      <div className="chat-msg user">
        <div className="chat-bubble">{m.text}</div>
      </div>
    );
  }
  const isUrl = (s: string) => /^https?:\/\//.test(s);
  return (
    <div className="chat-msg assistant">
      <div className="chat-bubble">
        <div className="md">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>
            {m.text}
          </ReactMarkdown>
        </div>
        {m.sources && m.sources.length > 0 && (
          <div className="chat-sources">
            {m.sources.map((s) =>
              isUrl(s) ? (
                <a key={s} href={s} target="_blank" rel="noreferrer" className="chip">
                  {s.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48)}
                </a>
              ) : (
                <span key={s} className="chip">
                  {s}
                </span>
              ),
            )}
          </div>
        )}
        <div className="chat-meta">
          <span>
            {formatDateTime(m.created_at)}
            {m.model ? ` · ${m.model}` : ''}
            {m.web ? ' · web' : ''}
            {typeof m.cost_usd === 'number' ? ` · ${m.cost_usd.toFixed(2)} $` : ''}
          </span>
          <button className="btn sm ghost" onClick={() => void navigator.clipboard.writeText(m.text)} title="Copier la réponse (Markdown)">
            <Copy size={11} /> Copier
          </button>
        </div>
      </div>
    </div>
  );
}
