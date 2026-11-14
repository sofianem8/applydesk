import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { getShellEnv } from './env';

export interface ClaudeRunOptions {
  claudePath: string;
  prompt: string;
  schema: object;
  model: string;
  cwd: string;
  tools?: string[] | null;    // null/undefined: default tool set; [] : no tools
  allowedTools?: string[];    // permission allow-list (e.g. "Bash(python3 *)"); other calls are refused by the CLI
  authMode?: 'auto' | 'subscription' | 'api_key';
  addDirs?: string[];
  maxBudgetUsd?: number;
  onStatus?: (message: string) => void;
  onLog?: (line: string) => void;
  register?: (child: ChildProcess) => void;
}

export interface ClaudeRunResult<T> {
  output: T;
  cost_usd: number | null;
  duration_ms: number;
  session_id: string | null;
  raw_result: string;
}

/** Processus claude encore vivants, pour ne laisser aucun orphelin quand l'application quitte. */
const liveChildren = new Set<ChildProcess>();

/** Arrête tous les processus claude en cours (appelé à la fermeture de l'application). */
export function killAllClaude(): void {
  for (const child of liveChildren) {
    try {
      child.kill('SIGTERM');
    } catch {
      /* déjà terminé */
    }
  }
  liveChildren.clear();
}

export class ClaudeError extends Error {
  constructor(message: string, public readonly details?: string) {
    super(message);
  }
}

function describeToolUse(name: string, input: Record<string, unknown>): string {
  const base = (p: unknown) => (typeof p === 'string' ? path.basename(p) : '');
  switch (name) {
    case 'Read':
      return `Lecture de ${base(input.file_path)}`;
    case 'Write':
      return `Écriture de ${base(input.file_path)}`;
    case 'Edit':
    case 'MultiEdit':
      return `Modification de ${base(input.file_path)}`;
    case 'Bash': {
      const cmd = String(input.command ?? '').replace(/\s+/g, ' ').trim();
      if (/build_ats_docs\.py/.test(cmd)) return 'Construction du CV et de la lettre (.docx, .pdf)';
      if (/ats_keyword_check\.py/.test(cmd)) return 'Vérification des mots-clés ATS';
      if (/\bcp\b|\brsync\b/.test(cmd)) return 'Copie des fichiers dans les deux dossiers';
      if (/\bcmp\b/.test(cmd)) return 'Comparaison des deux copies';
      if (/pymupdf|get_pixmap/.test(cmd)) return 'Rendu des PDF pour contrôle visuel';
      return `Commande : ${cmd.slice(0, 90)}${cmd.length > 90 ? '…' : ''}`;
    }
    case 'Skill':
      return `Chargement du skill ${String(input.skill ?? '')}`;
    case 'WebSearch':
      return `Recherche web : ${String(input.query ?? '').slice(0, 80)}`;
    case 'WebFetch':
      return `Consultation : ${String(input.url ?? '').slice(0, 80)}`;
    case 'Glob':
    case 'Grep':
      return 'Recherche dans les fichiers';
    case 'StructuredOutput':
      return 'Mise en forme du résultat';
    case 'TodoWrite':
      return 'Mise à jour du plan';
    default:
      return `Outil ${name}`;
  }
}

/** Turns the CLI's terse error text into an actionable French message. */
export function explainError(detail: string): string {
  if (/credit balance is too low/i.test(detail)) {
    return 'Crédit API Anthropic épuisé. Recharge le crédit sur console.anthropic.com, ou passe en mode « Abonnement Claude » dans les réglages (puis lance `claude` dans un terminal pour te connecter).';
  }
  if (/oauth|authenticate|not logged in|login/i.test(detail)) {
    return 'Session Claude expirée ou absente : lance `claude` dans un terminal et connecte-toi, puis relance.';
  }
  if (/rate limit|overloaded|529/i.test(detail)) {
    return 'Claude est saturé ou limité pour le moment : réessaie dans quelques minutes.';
  }
  if (/budget/i.test(detail)) {
    return 'Budget maximal de l’exécution atteint avant la fin : relance, ou choisis un modèle moins coûteux.';
  }
  return `Claude a renvoyé une erreur : ${detail.slice(0, 300)}`;
}

/**
 * Runs the Claude Code CLI in print mode with stream-json output and a JSON schema, streaming status lines.
 * The prompt goes through stdin (it can hold the whole profile sheet).
 * Permissions: only the tools named in `allowedTools` are pre-approved (scoped allow-list, no blanket bypass);
 * anything else is refused by the CLI, which keeps the headless run inside the skill's own scripts.
 */
export function runClaude<T>(opts: ClaudeRunOptions): Promise<ClaudeRunResult<T>> {
  const env = { ...getShellEnv() };
  if (opts.authMode === 'subscription') delete env.ANTHROPIC_API_KEY;
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--json-schema', JSON.stringify(opts.schema),
    '--model', opts.model,
    '--no-session-persistence',
  ];
  if (opts.tools) args.push('--tools', opts.tools.length ? opts.tools.join(',') : '');
  if (opts.allowedTools?.length) args.push('--allowedTools', ...opts.allowedTools);
  for (const d of opts.addDirs ?? []) args.push('--add-dir', d);
  if (opts.maxBudgetUsd) args.push('--max-budget-usd', String(opts.maxBudgetUsd));

  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(opts.claudePath, args, { cwd: opts.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    liveChildren.add(child);
    opts.register?.(child);
    let buffer = '';
    let stderr = '';
    let finished = false;
    let lastAssistantText = '';

    const handleEvent = (ev: Record<string, unknown>) => {
      const type = ev.type as string;
      if (type === 'assistant') {
        const msg = ev.message as { content?: Array<Record<string, unknown>> } | undefined;
        for (const block of msg?.content ?? []) {
          if (block.type === 'tool_use') {
            opts.onStatus?.(describeToolUse(String(block.name), (block.input as Record<string, unknown>) ?? {}));
          } else if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
            lastAssistantText = block.text;
            opts.onLog?.(block.text.trim().slice(0, 400));
          }
        }
      } else if (type === 'result') {
        finished = true;
        const isError = !!ev.is_error;
        const structured = ev.structured_output as T | undefined;
        const cost = typeof ev.total_cost_usd === 'number' ? (ev.total_cost_usd as number) : null;
        const duration = typeof ev.duration_ms === 'number' ? (ev.duration_ms as number) : Date.now() - started;
        if (isError || structured === undefined || structured === null) {
          const detail = typeof ev.result === 'string' ? (ev.result as string) : JSON.stringify(ev).slice(0, 2000);
          reject(
            new ClaudeError(
              isError ? explainError(detail) : 'Claude n’a pas renvoyé de résultat structuré.',
              detail + (lastAssistantText ? `\n\nDernier message : ${lastAssistantText.slice(0, 1500)}` : ''),
            ),
          );
          return;
        }
        resolve({
          output: structured,
          cost_usd: cost,
          duration_ms: duration,
          session_id: (ev.session_id as string) ?? null,
          raw_result: String(ev.result ?? ''),
        });
      }
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        try {
          handleEvent(JSON.parse(line));
        } catch {
          opts.onLog?.(line.slice(0, 300));
        }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (err) => {
      liveChildren.delete(child);
      if (!finished) reject(new ClaudeError(`Impossible de lancer claude : ${err.message}`));
    });
    child.on('close', (code, signal) => {
      liveChildren.delete(child);
      if (finished) return;
      if (buffer.trim()) {
        try {
          handleEvent(JSON.parse(buffer.trim()));
          if (finished) return;
        } catch {
          /* fallthrough */
        }
      }
      // Le CLI peut intercepter SIGTERM et sortir avec un code : child.killed indique que l'arrêt a été demandé ici.
      if (child.killed || signal === 'SIGTERM' || signal === 'SIGKILL') reject(new ClaudeError('Annulé.'));
      else reject(new ClaudeError(`claude s’est arrêté (code ${code}) sans résultat.`, stderr.slice(-3000) || lastAssistantText.slice(-1500)));
    });

    child.stdin.on('error', () => undefined);
    child.stdin.end(opts.prompt);
  });
}
