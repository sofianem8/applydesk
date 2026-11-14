import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EnvCheck, Settings } from '@shared/types';

let shellEnv: Record<string, string> | null = null;

/** Environment of the user's login shell (PATH, ANTHROPIC_API_KEY…), since Finder launches apps with a bare env. */
export function getShellEnv(): Record<string, string> {
  if (shellEnv) return shellEnv;
  const merged: Record<string, string> = { ...(process.env as Record<string, string>) };
  try {
    const r = spawnSync('/bin/zsh', ['-ilc', 'env -0'], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] });
    if (r.status === 0 && r.stdout) {
      for (const kv of r.stdout.split('\0')) {
        const eq = kv.indexOf('=');
        if (eq > 0) merged[kv.slice(0, eq)] = kv.slice(eq + 1);
      }
    }
  } catch {
    /* keep process env */
  }
  const extra = [
    path.join(os.homedir(), '.local/bin'),
    '/usr/local/bin',
    '/opt/homebrew/bin',
    '/Library/Frameworks/Python.framework/Versions/3.14/bin',
    '/Library/Frameworks/Python.framework/Versions/3.13/bin',
    '/Library/Frameworks/Python.framework/Versions/3.12/bin',
    '/usr/bin',
    '/bin',
  ];
  const parts = (merged.PATH ?? '').split(':').filter(Boolean);
  for (const e of extra) if (!parts.includes(e) && fs.existsSync(e)) parts.push(e);
  merged.PATH = parts.join(':');
  // Claude Code refuses to run nested inside another Claude Code session; make sure no such marker leaks in.
  delete merged.CLAUDECODE;
  delete merged.CLAUDE_CODE_ENTRYPOINT;
  shellEnv = merged;
  return merged;
}

export function resetShellEnv(): void {
  shellEnv = null;
}

export function which(bin: string, env = getShellEnv()): string | null {
  for (const dir of (env.PATH ?? '').split(':')) {
    const p = path.join(dir, bin);
    try {
      fs.accessSync(p, fs.constants.X_OK);
      // un dossier du même nom (ex. « claude/ ») est aussi « exécutable » : seul un fichier compte
      if (fs.statSync(p).isFile()) return p;
    } catch {
      /* next */
    }
  }
  return null;
}

export function resolveClaude(settings: Settings): string | null {
  if (settings.claude_path && fs.existsSync(settings.claude_path)) return settings.claude_path;
  return which('claude');
}

export function resolveSoffice(): string | null {
  return which('soffice') ?? (fs.existsSync('/Applications/LibreOffice.app/Contents/MacOS/soffice') ? '/Applications/LibreOffice.app/Contents/MacOS/soffice' : null);
}

export function checkEnv(settings: Settings): EnvCheck {
  const env = getShellEnv();
  const claude = resolveClaude(settings);
  let version: string | null = null;
  if (claude) {
    const r = spawnSync(claude, ['--version'], { encoding: 'utf8', env, timeout: 15000 });
    version = r.status === 0 ? r.stdout.trim() : null;
  }
  const python = which('python3', env);
  let docx = false;
  if (python) {
    const r = spawnSync(python, ['-c', 'import docx'], { env, timeout: 15000 });
    docx = r.status === 0;
  }
  const soffice = resolveSoffice();
  // Which credential will the app's runs use? Mirror runClaude: in subscription mode the API key is removed from the env.
  let auth: EnvCheck['auth'] = { mode: settings.auth_mode, logged_in: false, method: 'none', detail: 'claude introuvable' };
  if (claude) {
    const authEnv = { ...env };
    if (settings.auth_mode === 'subscription') delete authEnv.ANTHROPIC_API_KEY;
    if (settings.auth_mode === 'api_key' && !authEnv.ANTHROPIC_API_KEY) auth.detail = 'ANTHROPIC_API_KEY absente du shell';
    const r = spawnSync(claude, ['auth', 'status'], { encoding: 'utf8', env: authEnv, timeout: 20000 });
    try {
      const j = JSON.parse(r.stdout || '{}') as { loggedIn?: boolean; authMethod?: string; apiKeySource?: string };
      const method = j.authMethod ?? 'none';
      auth = {
        mode: settings.auth_mode,
        logged_in: !!j.loggedIn,
        method,
        detail: j.loggedIn
          ? method === 'api_key'
            ? `clé API (${j.apiKeySource ?? 'env'}) : facturation au jeton`
            : 'abonnement Claude connecté'
          : settings.auth_mode === 'subscription'
            ? 'non connecté : clique « Se connecter à Claude »'
            : 'aucune authentification trouvée',
      };
    } catch {
      auth.detail = (r.stderr || r.stdout || 'état inconnu').trim().slice(0, 200);
    }
  }
  return {
    claude: { path: claude, version, ok: !!claude && !!version },
    auth,
    python: { path: python, ok: !!python, docx },
    soffice: { path: soffice, ok: !!soffice },
    vault: fs.existsSync(settings.vault_path),
    profile: fs.existsSync(settings.profile_path),
    skill: fs.existsSync(path.join(settings.skill_path, 'SKILL.md')),
    session_folder: fs.existsSync(settings.session_candidatures_path),
  };
}
