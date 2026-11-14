// « Postuler avec Claude »: opens the posting in an ApplyDesk browser window and lets Claude fill the application form.
// Claude Code runs headless (claude -p) in a multi-turn session (stream-json on stdin). Its only tools are the page tools
// of that window, served by an MCP stdio script that forwards to a loopback HTTP server here (per-run token).
// The candidate signs in himself, answers what Claude cannot know, ticks the consents and clicks the final submit button.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { app, BrowserWindow, ipcMain, Notification } from 'electron';
import type { ApplyReportState, ApplySession, GeneratedFile, Job } from '@shared/types';
import { getShellEnv, resolveClaude } from '../env';
import { getJob, getSettings, loadState, runsDir, upsertJob } from '../store';
import { writeTrackingNote } from '../vault';
import { composeProfile, extractWithPython } from '../profile';
import { explainError } from '../claude';
import { fill, template, userNotesBlock } from '../pipelines';
import { ApplyBrowser, BROWSER_TOOLS, type ToolResult } from './browser';

interface Run {
  session: ApplySession;
  token: string;
  browser: ApplyBrowser | null;
  child: ChildProcess | null;
  files: Map<string, string>;   // key -> absolute path
  log: fs.WriteStream | null;
}

const runs = new Map<string, Run>();
let server: http.Server | null = null;
let port = 0;
let getWin: () => BrowserWindow | null = () => null;

function sessions(): ApplySession[] {
  return Array.from(runs.values()).map((r) => r.session);
}

function emit(): void {
  const w = getWin();
  if (w && !w.isDestroyed()) w.webContents.send('apply', sessions());
}

function patch(run: Run, p: Partial<ApplySession>): void {
  Object.assign(run.session, p);
  emit();
}

function step(run: Run, line: string): void {
  run.session.steps = [...run.session.steps, line].slice(-60);
  emit();
}

function notify(title: string, body: string): void {
  if (Notification.isSupported()) new Notification({ title, body }).show();
}

function scriptPath(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'scripts', 'apply-browser-mcp.mjs') : path.join(app.getAppPath(), 'resources', 'scripts', 'apply-browser-mcp.mjs');
}

/** The dossier files Claude may upload, from the latest generation that produced any. */
function dossierFiles(job: Job): Array<{ key: string; label: string; path: string }> {
  const gen = job.generations.find((g) => g.result?.files?.length);
  if (!gen?.result) return [];
  const out: Array<{ key: string; label: string; path: string }> = [];
  const pick = (f: GeneratedFile) => [f.path_session, f.path_vault].find((p) => p && fs.existsSync(p)) ?? null;
  for (const f of gen.result.files) {
    if (f.kind !== 'cv' && f.kind !== 'letter') continue;
    if (f.format !== 'pdf' && f.format !== 'docx') continue;
    const p = pick(f);
    if (!p) continue;
    const key = `${f.kind}_${f.format}`;
    if (out.some((o) => o.key === key)) continue;
    out.push({ key, label: `${f.kind === 'cv' ? 'CV' : 'Lettre de motivation'} (${f.format.toUpperCase()}) — ${path.basename(p)}`, path: p });
  }
  return out;
}

const json = (res: http.ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

const text = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

function describe(name: string, args: Record<string, unknown>): string {
  const v = (k: string) => String(args[k] ?? '').slice(0, 70);
  switch (name) {
    case 'page_snapshot':
      return 'Lecture du formulaire';
    case 'page_text':
      return 'Lecture du texte de la page';
    case 'screenshot':
      return 'Capture de la page';
    case 'fill':
      return `Saisie : ${v('value')}`;
    case 'type_text':
      return `Frappe : ${v('text')}`;
    case 'select_option':
      return `Choix : ${v('option')}`;
    case 'set_checked':
      return args.checked ? 'Case cochée' : 'Case décochée';
    case 'click':
      return 'Clic';
    case 'press_key':
      return `Touche ${v('key')}`;
    case 'upload_file':
      return `Dépôt du fichier ${v('file')}`;
    case 'navigate':
      return `Ouverture de ${v('url')}`;
    case 'wait':
      return 'Attente de la page';
    default:
      return name;
  }
}

async function callTool(run: Run, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const b = run.browser;
  if (!b || !b.alive) return text('La fenêtre de candidature a été fermée par le candidat : termine le tour (état blocked).', true);
  const s = (k: string) => String(args[k] ?? '');
  try {
    switch (name) {
      case 'page_snapshot':
        return text(JSON.stringify(await b.snapshot()));
      case 'page_text':
        return text(await b.text());
      case 'screenshot':
        return { content: [{ type: 'image', data: await b.screenshot(), mimeType: 'image/jpeg' }] };
      case 'fill':
        return text(await b.fill(s('ref'), s('value')));
      case 'type_text':
        return text(await b.typeText(s('ref'), s('text')));
      case 'select_option':
        return text(await b.select(s('ref'), s('option')));
      case 'set_checked':
        return text(await b.check(s('ref'), args.checked === true));
      case 'click': {
        const r = await b.click(s('ref'));
        if (r.startsWith('Refusé')) step(run, 'Bouton d’envoi final laissé au candidat');
        return text(r);
      }
      case 'press_key':
        return text(await b.pressKey(s('key')));
      case 'upload_file': {
        const p = run.files.get(s('file'));
        if (!p) return text(`Fichier inconnu « ${s('file')} ». Fichiers disponibles : ${Array.from(run.files.keys()).join(', ') || 'aucun'}.`, true);
        const r = await b.upload(s('ref'), p);
        if (r === 'ok') patch(run, { uploaded: Array.from(new Set([...run.session.uploaded, path.basename(p)])) });
        return text(r);
      }
      case 'navigate':
        return text(await b.navigate(s('url')));
      case 'wait': {
        const sec = Math.max(1, Math.min(10, Number(args.seconds) || 2));
        await new Promise((r) => setTimeout(r, sec * 1000));
        return text('ok');
      }
      default:
        return text(`Outil inconnu : ${name}`, true);
    }
  } catch (e) {
    return text(`Erreur : ${(e as Error).message}`, true);
  }
}

function ensureServer(): Promise<void> {
  if (server) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const token = String(req.headers['x-token'] ?? '');
      const run = Array.from(runs.values()).find((r) => r.token && r.token === token);
      if (!run) return json(res, 403, { content: [{ type: 'text', text: 'Jeton invalide.' }], isError: true });
      if (req.method === 'GET' && req.url === '/tools') return json(res, 200, { tools: BROWSER_TOOLS });
      if (req.method === 'POST' && req.url === '/call') {
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (c: string) => {
          body += c;
          if (body.length > 1_000_000) req.destroy();
        });
        req.on('end', async () => {
          let parsed: { name?: string; arguments?: Record<string, unknown> } = {};
          try {
            parsed = JSON.parse(body);
          } catch {
            /* empty */
          }
          const name = String(parsed.name ?? '');
          const args = parsed.arguments ?? {};
          step(run, describe(name, args));
          json(res, 200, await callTool(run, name, args));
        });
        return;
      }
      json(res, 404, { content: [{ type: 'text', text: 'Inconnu.' }], isError: true });
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      server = srv;
      port = (srv.address() as { port: number }).port;
      resolve();
    });
  });
}

/** The JSON report Claude ends each turn with (last ```json block, or last {...} holding "state"). */
function parseReport(t: string): { state: ApplyReportState; message: string; filled: ApplySession['filled']; missing: ApplySession['missing']; consents: string[] } | null {
  const blocks = Array.from(t.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)).map((m) => m[1]);
  const brace = t.lastIndexOf('{"state"');
  if (brace >= 0) blocks.push(t.slice(brace));
  for (const raw of blocks.reverse()) {
    try {
      const o = JSON.parse(raw.trim()) as Record<string, unknown>;
      const states: ApplyReportState[] = ['login_required', 'needs_input', 'ready_to_submit', 'blocked'];
      if (!states.includes(o.state as ApplyReportState)) continue;
      const arr = (v: unknown) => (Array.isArray(v) ? v : []);
      return {
        state: o.state as ApplyReportState,
        message: String(o.message ?? ''),
        filled: arr(o.filled).map((x) => ({ field: String((x as Record<string, unknown>).field ?? ''), value: String((x as Record<string, unknown>).value ?? '') })),
        missing: arr(o.missing).map((x) => (typeof x === 'string' ? { question: x, note: '' } : { question: String((x as Record<string, unknown>).question ?? ''), note: String((x as Record<string, unknown>).note ?? '') })),
        consents: arr(o.consents).map(String),
      };
    } catch {
      /* next */
    }
  }
  return null;
}

const STATE_TITLES: Record<ApplyReportState, string> = {
  login_required: 'Connecte-toi dans la fenêtre de candidature',
  needs_input: 'Claude a besoin de réponses',
  ready_to_submit: 'Formulaire rempli : relis et envoie',
  blocked: 'Claude est bloqué',
};

function sendUser(run: Run, content: string): void {
  const child = run.child;
  // writableEnded : après « Arrêter », stdin est fermé mais le processus peut vivre encore quelques secondes
  if (!child || !child.stdin || child.stdin.destroyed || child.stdin.writableEnded) throw new Error('La session Claude est terminée : relance « Postuler avec Claude ».');
  child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
  patch(run, { phase: 'working' });
  run.browser?.setStatusTitle('ApplyDesk — Claude remplit le formulaire…');
}

async function buildPrompt(job: Job, files: Array<{ key: string; label: string; path: string }>): Promise<string> {
  const settings = getSettings();
  const composite = composeProfile(settings);
  if (!composite.text.trim()) throw new Error('Aucune source de profil : lie la fiche Obsidian, importe un CV ou réponds au questionnaire (menu Profil).');
  const ev = job.evaluations[0]?.evaluation;
  const gen = job.generations.find((g) => g.result)?.result ?? null;
  const letterFile = files.find((f) => f.key === 'letter_docx') ?? files.find((f) => f.key === 'letter_pdf');
  let letter = '(lettre non lisible : t’en tenir au mail d’accompagnement et au profil)';
  if (letterFile) letter = (await extractWithPython(letterFile.path).catch(() => '')).trim().slice(0, 8000) || letter;
  const email = gen?.cover_email ? `Objet : ${gen.cover_email.subject}\n\n${gen.cover_email.body}` : '(aucun)';
  return fill(template('apply'), {
    TITLE: job.title || ev?.meta.title || '',
    COMPANY: job.company || ev?.meta.company || '',
    URL: job.source_url,
    LANG: gen?.lang ?? 'fr',
    FILES: files.length ? files.map((f) => `- ${f.key} : ${f.label}`).join('\n') : '(aucun fichier : le dossier n’a pas été généré)',
    COVER_EMAIL: email,
    LETTER: letter,
    NOTES: userNotesBlock(job),
    TRUTH_RULES: settings.truth_rules?.trim() || '(aucune règle particulière : s’en tenir strictement au profil)',
    PROFILE: composite.text.slice(0, 80000),
    POSTING: job.posting.slice(0, 12000),
  });
}

async function startClaude(run: Run, job: Job): Promise<void> {
  const settings = getSettings();
  const claudePath = resolveClaude(settings);
  if (!claudePath) throw new Error('Claude Code introuvable : installe-le ou indique son chemin dans les réglages.');
  const runDir = path.join(runsDir(), `apply-${job.id}-${Date.now()}`);
  fs.mkdirSync(runDir, { recursive: true });
  const prompt = await buildPrompt(job, run.session.files);
  fs.writeFileSync(path.join(runDir, 'prompt.md'), prompt, 'utf8');
  run.log = fs.createWriteStream(path.join(runDir, 'events.jsonl'));
  run.log.on('error', () => undefined); // journal de confort : une erreur d'écriture ne doit pas faire tomber l'application
  const mcpConfig = {
    mcpServers: {
      applydesk: {
        type: 'stdio',
        command: process.execPath,
        args: [scriptPath()],
        env: { ELECTRON_RUN_AS_NODE: '1', APPLYDESK_TOOLS_PORT: String(port), APPLYDESK_TOOLS_TOKEN: run.token },
      },
    },
  };
  const mcpPath = path.join(runDir, 'mcp.json');
  fs.writeFileSync(mcpPath, JSON.stringify(mcpConfig), 'utf8');
  const env = { ...getShellEnv() };
  if (settings.auth_mode === 'subscription') delete env.ANTHROPIC_API_KEY;
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--model', settings.model_apply || 'sonnet',
    '--no-session-persistence',
    '--strict-mcp-config',
    '--mcp-config', mcpPath,
    // Only the window's page tools; every built-in tool (shell, files, web) is switched off.
    '--tools', '',
    '--allowedTools', 'mcp__applydesk',
    '--max-budget-usd', '10',
  ];
  const child = spawn(claudePath, args, { cwd: runDir, env, stdio: ['pipe', 'pipe', 'pipe'] });
  run.child = child;
  let buffer = '';
  let stderr = '';
  let lastText = '';
  let costBase = 0;

  const onEvent = (ev: Record<string, unknown>) => {
    run.log?.write(JSON.stringify(ev) + '\n');
    if (ev.type === 'assistant') {
      const msg = ev.message as { content?: Array<Record<string, unknown>> } | undefined;
      for (const block of msg?.content ?? []) if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) lastText = block.text;
    } else if (ev.type === 'result') {
      const cost = typeof ev.total_cost_usd === 'number' ? (ev.total_cost_usd as number) : null;
      if (cost !== null) costBase = cost;
      const resultText = typeof ev.result === 'string' ? (ev.result as string) : lastText;
      if (ev.is_error) {
        patch(run, { phase: 'error', error: explainError(resultText), cost_usd: costBase });
        return;
      }
      const rep = parseReport(resultText) ?? parseReport(lastText);
      const url = run.browser?.currentUrl() ?? run.session.url;
      if (rep) {
        patch(run, { phase: 'waiting_user', report: rep.state, message: rep.message, filled: rep.filled.length ? rep.filled : run.session.filled, missing: rep.missing, consents: rep.consents, url, cost_usd: costBase });
        run.browser?.setStatusTitle(`ApplyDesk — ${STATE_TITLES[rep.state]}`);
        notify(`Candidature ${job.company || job.title}`, `${STATE_TITLES[rep.state]}. ${rep.message}`.slice(0, 200));
      } else {
        patch(run, { phase: 'waiting_user', report: 'blocked', message: resultText.slice(0, 1500) || 'Claude s’est arrêté sans compte rendu.', url, cost_usd: costBase });
      }
    }
  };

  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    buffer += chunk;
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      try {
        onEvent(JSON.parse(line));
      } catch {
        /* not json */
      }
    }
  });
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (c: string) => {
    stderr = (stderr + c).slice(-4000);
  });
  child.on('error', (err) => patch(run, { phase: 'error', error: `Impossible de lancer claude : ${err.message}` }));
  child.on('close', () => {
    run.child = null;
    run.log?.end();
    if (run.session.phase === 'working' || run.session.phase === 'starting') patch(run, { phase: 'error', error: explainError(stderr || lastText || 'claude s’est arrêté sans résultat.') });
    else if (run.session.phase !== 'error') patch(run, { phase: 'ended' });
  });
  child.stdin?.on('error', () => undefined);
  child.stdin?.write(JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } }) + '\n');
  patch(run, { phase: 'working' });
}

async function start(jobId: string): Promise<ApplySession> {
  const existing = runs.get(jobId);
  // « starting » : un premier appel prépare encore la fenêtre ; un second (double clic) lancerait un deuxième claude
  // dont la session, remplacée dans la table, ne serait plus jamais arrêtée.
  if (existing && (existing.child || existing.session.phase === 'starting')) {
    existing.browser?.focus();
    return existing.session;
  }
  const job = getJob(jobId);
  if (!/^https?:\/\//i.test(job.source_url.trim())) throw new Error('Renseigne d’abord le lien de l’offre (onglet Annonce) : Claude part de cette page.');
  const files = dossierFiles(job);
  if (!files.length) throw new Error('Aucun CV ni lettre trouvés sur le disque pour cette annonce : génère le dossier d’abord.');
  await ensureServer();
  const run: Run = {
    token: crypto.randomBytes(24).toString('hex'),
    browser: null,
    child: null,
    files: new Map(files.map((f) => [f.key, f.path])),
    log: null,
    session: {
      job_id: jobId,
      phase: 'starting',
      report: null,
      message: '',
      url: job.source_url.trim(),
      steps: [],
      filled: [],
      missing: [],
      consents: [],
      uploaded: [],
      files,
      window_open: true,
      cost_usd: null,
      started_at: new Date().toISOString(),
      error: null,
    },
  };
  runs.set(jobId, run);
  // Tout ce qui suit reste dans le try : une session ne doit jamais rester bloquée en « starting ».
  try {
    const reuse = existing?.browser?.alive ? existing.browser : null;
    run.browser =
      reuse ??
      new ApplyBrowser(
        job.source_url.trim(),
        `ApplyDesk — Candidature ${job.company || job.title}`,
        () => {
          const r = runs.get(jobId);
          if (!r) return;
          r.browser = null;
          patch(r, { window_open: false });
          if (r.child) stop(jobId);
        },
        (u) => {
          const r = runs.get(jobId);
          if (r) patch(r, { url: u });
        },
      );
    if (reuse) void reuse.navigate(job.source_url.trim());
    // Give the page a moment before Claude reads it.
    await new Promise((r) => setTimeout(r, 2500));
    if (!run.browser?.alive) throw new Error('La fenêtre de candidature a été fermée avant le démarrage.');
    await startClaude(run, job);
  } catch (e) {
    patch(run, { phase: 'error', error: (e as Error).message });
  }
  return run.session;
}

function stop(jobId: string, immediate = false): ApplySession | null {
  const run = runs.get(jobId);
  if (!run) return null;
  const child = run.child;
  if (child) {
    try {
      child.stdin?.end();
    } catch {
      /* closed */
    }
    const kill = () => {
      if (!child.killed && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    };
    // À la fermeture de l'application, le délai de grâce ne s'écoulerait jamais : arrêt immédiat, sans orphelin.
    if (immediate) kill();
    else setTimeout(kill, 3000);
  }
  patch(run, { phase: run.session.phase === 'error' ? 'error' : 'ended' });
  return run.session;
}

export function startApplyFeature(win: () => BrowserWindow | null): void {
  getWin = win;
  ipcMain.handle('apply:start', (_e, jobId: string) => start(jobId));
  ipcMain.handle('apply:continue', (_e, jobId: string, message: string) => {
    const run = runs.get(jobId);
    if (!run) throw new Error('Aucune candidature en cours pour cette annonce.');
    const extra = typeof message === 'string' ? message.trim() : '';
    sendUser(
      run,
      [
        'Le candidat a repris la main puis te la rend.',
        extra ? `Ses réponses / consignes (faits à utiliser tels quels) :\n${extra}` : 'Il ne donne pas de précision supplémentaire (il s’est par exemple connecté ou a corrigé un champ).',
        'Relis la page (page_snapshot) avant d’agir : elle a pu changer. Continue, puis termine le tour par le compte rendu JSON.',
      ].join('\n\n'),
    );
    return run.session;
  });
  ipcMain.handle('apply:stop', (_e, jobId: string) => stop(jobId));
  ipcMain.handle('apply:sent', (_e, jobId: string) => {
    stop(jobId);
    const job = getJob(jobId);
    const fresh = upsertJob({ ...job, status: 'envoye' });
    try {
      writeTrackingNote(getSettings(), loadState().jobs);
    } catch {
      /* non bloquant */
    }
    return fresh;
  });
  ipcMain.handle('apply:show', (_e, jobId: string) => runs.get(jobId)?.browser?.focus());
  ipcMain.handle('apply:sessions', () => sessions());
  app.on('before-quit', () => {
    for (const id of runs.keys()) stop(id, true);
  });
}
