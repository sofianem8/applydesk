// Microsoft sign-in for the mailbox watch: OAuth 2.0 authorization code + PKCE, public client (no secret), loopback redirect.
// The user registers his own app in Microsoft Entra (« Mobile and desktop » platform, redirect URI http://localhost) and pastes
// its client ID in the app. Scopes: Mail.Read (read-only), User.Read, offline_access. Refresh tokens are encrypted with the
// macOS Keychain (Electron safeStorage) and kept in userData/mail-tokens.json; access tokens stay in memory.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { app, safeStorage, shell } from 'electron';
import type { MailState } from '@shared/types';

export const SCOPES = 'offline_access User.Read Mail.Read';
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;

function authority(tenant: MailState['tenant']): string {
  return `https://login.microsoftonline.com/${tenant}/oauth2/v2.0`;
}

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---------------------------------------------------------------------------------------------- token file

interface TokenFile {
  [accountId: string]: string;   // base64 of the encrypted refresh token
}

function tokenPath(): string {
  return path.join(app.getPath('userData'), 'mail-tokens.json');
}

function readTokens(): TokenFile {
  try {
    return JSON.parse(fs.readFileSync(tokenPath(), 'utf8')) as TokenFile;
  } catch {
    return {};
  }
}

function writeTokens(t: TokenFile): void {
  const p = tokenPath();
  fs.writeFileSync(p + '.tmp', JSON.stringify(t, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(p + '.tmp', p);
}

function saveRefreshToken(accountId: string, token: string): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Le trousseau macOS n’est pas disponible : impossible de garder la connexion Outlook en sécurité.');
  const t = readTokens();
  t[accountId] = safeStorage.encryptString(token).toString('base64');
  writeTokens(t);
}

function loadRefreshToken(accountId: string): string | null {
  const enc = readTokens()[accountId];
  if (!enc) return null;
  try {
    return safeStorage.decryptString(Buffer.from(enc, 'base64'));
  } catch {
    return null;
  }
}

export function forgetAccount(accountId: string): void {
  const t = readTokens();
  delete t[accountId];
  writeTokens(t);
  accessCache.delete(accountId);
}

// ---------------------------------------------------------------------------------------------- token endpoint

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

async function tokenRequest(tenant: MailState['tenant'], body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(`${authority(tenant)}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof json.access_token !== 'string') {
    const desc = String(json.error_description ?? json.error ?? `HTTP ${res.status}`).split('\n')[0];
    throw new Error(explainAuthError(desc));
  }
  return json as unknown as TokenResponse;
}

/** Turns the AADSTS codes users actually meet into French instructions. */
export function explainAuthError(desc: string): string {
  if (/AADSTS700016/.test(desc)) return 'ID d’application inconnu : vérifie l’ID client copié depuis Microsoft Entra.';
  if (/AADSTS50011/.test(desc)) return 'URI de redirection refusée : ajoute « http://localhost » dans l’inscription de l’application (plateforme « Applications mobiles et de bureau »).';
  if (/AADSTS50194|AADSTS9002331|unauthorized_client|not configured for use with Microsoft Account|AADSTS700038/i.test(desc))
    return 'L’inscription de l’application n’accepte pas les comptes Microsoft personnels : choisis « Comptes dans un annuaire organisationnel et comptes Microsoft personnels » (ou « Comptes Microsoft personnels uniquement »), ou passe le type de compte sur « Personnels et professionnels » dans ApplyDesk.';
  if (/AADSTS7000218|client_assertion|client_secret/i.test(desc)) return 'Microsoft demande un secret : dans l’inscription, onglet Authentification, active « Autoriser les flux de clients publics ».';
  if (/AADSTS70000|AADSTS70008|invalid_grant/i.test(desc)) return 'La connexion Outlook a expiré ou a été révoquée : reconnecte le compte.';
  if (/AADSTS65001|consent/i.test(desc)) return 'Autorisation refusée : reconnecte le compte et accepte la lecture des e-mails.';
  return `Connexion Microsoft impossible : ${desc.slice(0, 240)}`;
}

const accessCache = new Map<string, { token: string; expires: number }>();

/** A valid access token for the account, refreshed when needed (the new refresh token replaces the old one). */
export async function accessToken(mail: MailState, accountId: string): Promise<string> {
  const c = accessCache.get(accountId);
  if (c && c.expires - 120_000 > Date.now()) return c.token;
  const refresh = loadRefreshToken(accountId);
  if (!refresh) throw new Error('Compte non connecté (jeton absent) : reconnecte-le.');
  const r = await tokenRequest(mail.tenant, { client_id: mail.client_id, grant_type: 'refresh_token', refresh_token: refresh, scope: SCOPES });
  if (r.refresh_token) saveRefreshToken(accountId, r.refresh_token);
  accessCache.set(accountId, { token: r.access_token, expires: Date.now() + r.expires_in * 1000 });
  return r.access_token;
}

// ---------------------------------------------------------------------------------------------- interactive sign-in

const PAGE = (title: string, text: string) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px -apple-system,system-ui;margin:15vh auto;max-width:460px;text-align:center;color:#222"><h2>${title}</h2><p>${text}</p></body>`;

/**
 * Opens the Microsoft sign-in page in the default browser and waits for the redirect on a one-shot local server.
 * Resolves with the tokens and the signed-in user (id, address, name). `prompt=select_account` lets the user pick
 * another account than the one the browser is signed in with, so several mailboxes can be added one after the other.
 */
export async function signIn(mail: MailState): Promise<{ id: string; address: string; name: string }> {
  if (!mail.client_id.trim()) throw new Error('Renseigne d’abord l’ID d’application (client) de ton inscription Microsoft Entra.');
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const stateParam = b64url(crypto.randomBytes(16));

  const server = http.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as { port: number }).port;
  const redirectUri = `http://localhost:${port}`;

  const code = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      server.close();
      reject(new Error('Connexion Microsoft abandonnée (pas de réponse après 5 minutes).'));
    }, SIGN_IN_TIMEOUT_MS);
    server.on('request', (req, res) => {
      const url = new URL(req.url ?? '/', redirectUri);
      if (url.pathname !== '/') {
        res.writeHead(404).end();
        return;
      }
      const err = url.searchParams.get('error_description') || url.searchParams.get('error');
      const got = url.searchParams.get('code');
      const okState = url.searchParams.get('state') === stateParam;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (err || !got || !okState) {
        res.end(PAGE('Connexion refusée', 'Tu peux fermer cet onglet et revenir dans ApplyDesk.'));
        clearTimeout(timer);
        server.close();
        reject(new Error(err ? explainAuthError(err) : 'Réponse de connexion invalide.'));
        return;
      }
      res.end(PAGE('Compte connecté', 'ApplyDesk peut maintenant lire les réponses des recruteurs. Tu peux fermer cet onglet.'));
      clearTimeout(timer);
      server.close();
      resolve(got);
    });
    const q = new URLSearchParams({
      client_id: mail.client_id.trim(),
      response_type: 'code',
      redirect_uri: redirectUri,
      response_mode: 'query',
      scope: SCOPES,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: stateParam,
      prompt: 'select_account',
    });
    void shell.openExternal(`${authority(mail.tenant)}/authorize?${q.toString()}`);
  });

  const tokens = await tokenRequest(mail.tenant, {
    client_id: mail.client_id.trim(),
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    scope: SCOPES,
  });
  const meRes = await fetch('https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName', { headers: { Authorization: `Bearer ${tokens.access_token}` } });
  const me = (await meRes.json().catch(() => ({}))) as { id?: string; displayName?: string; mail?: string; userPrincipalName?: string };
  if (!meRes.ok || !me.id) throw new Error('Connexion réussie, mais le profil Microsoft est illisible.');
  if (!tokens.refresh_token) throw new Error('Microsoft n’a pas renvoyé de jeton de rafraîchissement (autorisation « offline_access » manquante).');
  saveRefreshToken(me.id, tokens.refresh_token);
  accessCache.set(me.id, { token: tokens.access_token, expires: Date.now() + tokens.expires_in * 1000 });
  return { id: me.id, address: (me.mail || me.userPrincipalName || '').toLowerCase(), name: me.displayName ?? '' };
}
