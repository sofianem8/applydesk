// The « Postuler avec Claude » browser window and the page tools Claude drives it with.
// The window is a normal ApplyDesk window (own persistent session, so sign-ins are kept between applications).
// Claude never sees or types passwords, cannot click a final « submit » button and can only upload the dossier's files.
import { BrowserWindow, type Session, type WebFrameMain } from 'electron';

export const APPLY_PARTITION = 'persist:applydesk-apply';

export interface ToolResult {
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>;
  isError?: boolean;
}

export interface BrowserTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const str = (description: string) => ({ type: 'string', description });

export const BROWSER_TOOLS: BrowserTool[] = [
  {
    name: 'page_snapshot',
    description:
      'Lists the form fields, buttons and links of the current page (all frames) with a ref for each, their label, type, current value, options and required flag, plus headings and error messages. Call it after every page change before acting.',
    inputSchema: { type: 'object', properties: {} },
  },
  { name: 'page_text', description: 'Visible text of the current page (all frames), truncated.', inputSchema: { type: 'object', properties: {} } },
  { name: 'screenshot', description: 'Picture of the visible part of the page, to check a layout or a custom widget.', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'fill',
    description: 'Sets the value of a text field, textarea, date/number field or editable area (replaces its content). Refuses password fields.',
    inputSchema: { type: 'object', properties: { ref: str('ref from page_snapshot'), value: str('value to set') }, required: ['ref', 'value'] },
  },
  {
    name: 'type_text',
    description: 'Focuses an element and types text as keystrokes (for autocomplete and custom comboboxes that ignore fill). Refuses password fields.',
    inputSchema: { type: 'object', properties: { ref: str('ref from page_snapshot'), text: str('text to type') }, required: ['ref', 'text'] },
  },
  {
    name: 'select_option',
    description: 'Chooses an option of a native <select> by its value or visible text.',
    inputSchema: { type: 'object', properties: { ref: str('ref of the select'), option: str('option value or text') }, required: ['ref', 'option'] },
  },
  {
    name: 'set_checked',
    description: 'Ticks or unticks a checkbox, radio button or switch.',
    inputSchema: { type: 'object', properties: { ref: str('ref'), checked: { type: 'boolean' } }, required: ['ref', 'checked'] },
  },
  {
    name: 'click',
    description:
      'Clicks a button, link, tab or option (e.g. « Suivant », « Ajouter une expérience », an option of a custom dropdown). The final submit button of the application is refused: the candidate clicks it himself.',
    inputSchema: { type: 'object', properties: { ref: str('ref') }, required: ['ref'] },
  },
  {
    name: 'press_key',
    description: 'Presses a key in the focused element: Enter, Tab, Escape, ArrowDown, ArrowUp, Backspace.',
    inputSchema: { type: 'object', properties: { key: { type: 'string', enum: ['Enter', 'Tab', 'Escape', 'ArrowDown', 'ArrowUp', 'Backspace'] } }, required: ['key'] },
  },
  {
    name: 'upload_file',
    description: 'Puts one of the dossier files into a file input (<input type=file>, even hidden). Use the file key given in the instructions, never a path.',
    inputSchema: { type: 'object', properties: { ref: str('ref of the file input'), file: str('file key, e.g. cv_pdf') }, required: ['ref', 'file'] },
  },
  {
    name: 'navigate',
    description: 'Opens an http(s) address in the window (e.g. the « Apply » link of the posting).',
    inputSchema: { type: 'object', properties: { url: str('address') }, required: ['url'] },
  },
  {
    name: 'wait',
    description: 'Waits for the page to react (1 to 10 seconds).',
    inputSchema: { type: 'object', properties: { seconds: { type: 'number' } }, required: ['seconds'] },
  },
];

/** Final-submission buttons, left to the candidate. Step buttons (« Suivant », « Continuer », « Enregistrer ») stay allowed. */
const FINAL_SUBMIT =
  /^\s*(envoyer|soumettre|submit|send)\b|\b(envoyer|soumettre|submit|send|transmettre|finali[sz]e[rz]?|confirm(er)?|valider|complete)\s+(ma |la |mon |le |my |the |your )?(candidature|application|dossier)\b|\bpostuler maintenant\b|\bsubmit\s*application\b/i;

// Injected in every frame. Keeps a ref → element map in the page and answers small commands.
const PAGE_HELPER = String.raw`
(() => {
  if (window.__applydesk) return;
  const A = { n: 0, map: new Map() };
  window.__applydesk = A;
  const clip = (s, n) => { s = (s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0';
  };
  const textOfIds = (ids, root) => ids.split(/\s+/).map((id) => (root.getElementById ? root.getElementById(id) : document.getElementById(id))).filter(Boolean).map((e) => e.textContent).join(' ');
  const labelOf = (el) => {
    const root = el.getRootNode();
    let l = el.getAttribute('aria-label') || '';
    if (!l && el.getAttribute('aria-labelledby')) l = textOfIds(el.getAttribute('aria-labelledby'), root);
    if (!l && el.labels && el.labels.length) l = Array.from(el.labels).map((x) => x.textContent).join(' ');
    if (!l) { const c = el.closest('label'); if (c) l = c.textContent; }
    if (!l) l = el.getAttribute('placeholder') || el.getAttribute('title') || '';
    if (!l) {
      // nearest preceding text in the field's container (fieldset legend, question text…)
      let p = el.parentElement, depth = 0;
      while (p && depth < 4 && !l) {
        const t = clip(Array.from(p.childNodes).filter((c) => c !== el && !(c.contains && c.contains(el))).map((c) => c.textContent || '').join(' '), 160);
        if (t) l = t;
        p = p.parentElement; depth++;
      }
    }
    if (!l) l = el.getAttribute('name') || el.id || '';
    return clip(l, 160);
  };
  const walk = (root, out) => {
    const all = root.querySelectorAll('*');
    for (const el of all) {
      out.push(el);
      if (el.shadowRoot) walk(el.shadowRoot, out);
    }
    return out;
  };
  const FIELD = 'input,textarea,select,[contenteditable="true"],[contenteditable=""],[role="textbox"],[role="combobox"],[role="checkbox"],[role="radio"],[role="switch"],[role="listbox"]';
  const BUTTON = 'button,[role="button"],input[type="submit"],input[type="button"],[role="tab"],[role="option"],[role="menuitem"],summary';
  A.ref = (el) => {
    let r = el.getAttribute('data-ad-ref');
    if (!r) { r = window.__applydeskFrame + 'e' + (++A.n); el.setAttribute('data-ad-ref', r); }
    A.map.set(r, el);
    return r;
  };
  A.get = (ref) => {
    let el = A.map.get(ref);
    if (!el || !el.isConnected) {
      el = null;
      for (const e of walk(document, [])) if (e.getAttribute && e.getAttribute('data-ad-ref') === ref) { el = e; break; }
    }
    return el;
  };
  A.snapshot = () => {
    const fields = [], buttons = [], links = [];
    for (const el of walk(document, [])) {
      if (!(el instanceof Element)) continue;
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (tag === 'input' && type === 'hidden') continue;
      const isFile = tag === 'input' && type === 'file';
      if (el.matches(FIELD) && !(tag === 'input' && ['submit', 'button', 'reset', 'image'].includes(type))) {
        if (!isFile && !visible(el) && !(tag === 'input' && ['checkbox', 'radio'].includes(type))) continue;
        const f = { ref: A.ref(el), kind: isFile ? 'file' : tag === 'select' ? 'select' : tag === 'textarea' ? 'textarea' : el.getAttribute('role') || type || tag, label: labelOf(el) };
        if (type === 'password') f.value = el.value ? '(rempli)' : '';
        else if (tag === 'select') {
          f.value = el.selectedOptions.length ? clip(el.selectedOptions[0].textContent, 80) : '';
          f.options = Array.from(el.options).slice(0, 60).map((o) => clip(o.textContent, 60));
        } else if (isFile) f.value = el.files && el.files.length ? Array.from(el.files).map((x) => x.name).join(', ') : '';
        else if (type === 'checkbox' || type === 'radio') { f.checked = el.checked; if (el.value && el.value !== 'on') f.value = clip(el.value, 60); }
        else if (el.getAttribute('aria-checked')) f.checked = el.getAttribute('aria-checked') === 'true';
        else f.value = clip(el.isContentEditable ? el.textContent : el.value || '', 200);
        if (el.required || el.getAttribute('aria-required') === 'true') f.required = true;
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') f.disabled = true;
        if (isFile && el.accept) f.accept = el.accept;
        if (el.getAttribute('aria-invalid') === 'true') f.invalid = true;
        fields.push(f);
      } else if (el.matches(BUTTON)) {
        if (!visible(el)) continue;
        const t = clip(el.getAttribute('aria-label') || el.textContent || el.value || '', 80);
        if (!t) continue;
        buttons.push({ ref: A.ref(el), text: t, ...(el.disabled ? { disabled: true } : {}) });
      } else if (tag === 'a' && el.href && links.length < 60) {
        if (!visible(el)) continue;
        const t = clip(el.textContent || el.getAttribute('aria-label') || '', 70);
        if (!t) continue;
        links.push({ ref: A.ref(el), text: t });
      }
      if (fields.length > 250 || buttons.length > 120) break;
    }
    const headings = Array.from(document.querySelectorAll('h1,h2,h3,legend')).filter(visible).slice(0, 25).map((h) => clip(h.textContent, 100)).filter(Boolean);
    const alerts = Array.from(document.querySelectorAll('[role="alert"],[aria-live="assertive"],.error,.errors,.invalid-feedback,[class*="error-message"]')).filter(visible).slice(0, 15).map((a) => clip(a.textContent, 160)).filter(Boolean);
    return { url: location.href, title: document.title, fields, buttons, links, headings, alerts };
  };
  A.text = () => clip(document.body ? document.body.innerText : '', 12000);
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  A.isPassword = (ref) => { const el = A.get(ref); return !!el && (el.getAttribute('type') || '').toLowerCase() === 'password'; };
  A.label = (ref) => { const el = A.get(ref); return el ? clip(el.getAttribute('aria-label') || el.textContent || el.value || labelOf(el), 120) : ''; };
  A.isSubmitLike = (ref) => {
    const el = A.get(ref);
    return !!el && (el.getAttribute('type') || '').toLowerCase() === 'submit';
  };
  A.fill = (ref, v) => {
    const el = A.get(ref); if (!el) return 'introuvable';
    el.scrollIntoView({ block: 'center' }); el.focus();
    if (el.isContentEditable) { el.textContent = v; el.dispatchEvent(new InputEvent('input', { bubbles: true })); }
    else {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      const d = Object.getOwnPropertyDescriptor(proto, 'value');
      if (d && d.set) d.set.call(el, v); else el.value = v;
      fire(el, 'input'); fire(el, 'change');
    }
    el.blur(); fire(el, 'focusout');
    return 'ok';
  };
  A.focus = (ref) => { const el = A.get(ref); if (!el) return 'introuvable'; el.scrollIntoView({ block: 'center' }); el.focus(); if (el.select) try { el.select(); } catch (e) {} return 'ok'; };
  A.select = (ref, wanted) => {
    const el = A.get(ref); if (!el) return 'introuvable';
    if (!(el instanceof HTMLSelectElement)) return 'pas une liste <select> : utiliser click puis click sur l’option';
    const w = wanted.trim().toLowerCase();
    const opts = Array.from(el.options);
    const o = opts.find((x) => x.value.toLowerCase() === w || x.textContent.trim().toLowerCase() === w) || opts.find((x) => x.textContent.trim().toLowerCase().includes(w));
    if (!o) return 'option introuvable';
    const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    d.set.call(el, o.value); fire(el, 'input'); fire(el, 'change');
    return 'ok : ' + o.textContent.trim();
  };
  A.check = (ref, want) => {
    const el = A.get(ref); if (!el) return 'introuvable';
    const cur = 'checked' in el ? el.checked : el.getAttribute('aria-checked') === 'true';
    if (cur !== want) { el.scrollIntoView({ block: 'center' }); el.click(); }
    return 'ok';
  };
  A.click = (ref) => {
    const el = A.get(ref); if (!el) return 'introuvable';
    el.scrollIntoView({ block: 'center' });
    const o = { bubbles: true, cancelable: true, view: window };
    try { el.dispatchEvent(new PointerEvent('pointerdown', o)); } catch (e) {}
    el.dispatchEvent(new MouseEvent('mousedown', o));
    try { el.dispatchEvent(new PointerEvent('pointerup', o)); } catch (e) {}
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.click();
    return 'ok';
  };
})();
`;

/**
 * Electron accorde par défaut toutes les demandes de permission. Les sites de candidature n'ont besoin ni de la caméra,
 * ni de la position, ni de lancer une autre application du Mac (liens à schéma externe) : ces demandes sont refusées.
 */
const DENIED_PERMISSIONS = new Set<string>(['media', 'geolocation', 'notifications', 'midi', 'midiSysex', 'hid', 'serial', 'usb', 'openExternal', 'clipboard-read', 'display-capture', 'idle-detection', 'fileSystem', 'window-management']);
const restricted = new WeakSet<Session>();
function restrictPermissions(ses: Session): void {
  if (restricted.has(ses)) return;
  restricted.add(ses);
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(!DENIED_PERMISSIONS.has(permission)));
}

export class ApplyBrowser {
  readonly win: BrowserWindow;
  private frameIds = new Map<string, string>();

  constructor(url: string, title: string, onClosed: () => void, onNavigate: (url: string) => void) {
    this.win = new BrowserWindow({
      width: 1180,
      height: 900,
      title,
      webPreferences: { partition: APPLY_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    const wc = this.win.webContents;
    restrictPermissions(wc.session);
    wc.setUserAgent(wc.userAgent.replace(/\s?Electron\/\S+/i, '').replace(/\s?applydesk\/\S+/i, ''));
    // Sign-in pop-ups (SSO) open as child windows of the same session; the page tools act on the main window only.
    wc.setWindowOpenHandler(({ url: u }) => (/^https?:/i.test(u) ? { action: 'allow', overrideBrowserWindowOptions: { width: 620, height: 760, parent: this.win } } : { action: 'deny' }));
    wc.on('did-navigate', (_e, u) => onNavigate(u));
    wc.on('did-navigate-in-page', (_e, u) => onNavigate(u));
    this.win.on('closed', onClosed);
    // une page qui redirige ou ne répond pas rejette la promesse : l'erreur se voit dans la fenêtre, pas en rejet non géré
    void this.win.loadURL(url).catch(() => undefined);
  }

  get alive(): boolean {
    return !this.win.isDestroyed();
  }

  private frames(): WebFrameMain[] {
    const main = this.win.webContents.mainFrame;
    return main.framesInSubtree.filter((f) => !f.detached && /^https?:|^file:/i.test(f.url));
  }

  private prefix(f: WebFrameMain): string {
    const key = `${f.processId}:${f.routingId}`;
    let p = this.frameIds.get(key);
    if (!p) {
      p = `f${this.frameIds.size}`;
      this.frameIds.set(key, p);
    }
    return p;
  }

  private async run<T>(f: WebFrameMain, expr: string): Promise<T> {
    await f.executeJavaScript(`window.__applydeskFrame = ${JSON.stringify(this.prefix(f))}; ${PAGE_HELPER}; void 0;`);
    return (await f.executeJavaScript(expr)) as T;
  }

  private frameOf(ref: string): WebFrameMain | null {
    const p = ref.split('e')[0];
    return this.frames().find((f) => this.prefix(f) === p) ?? null;
  }

  private async onRef<T>(ref: string, expr: (r: string) => string): Promise<T | 'introuvable'> {
    const f = this.frameOf(ref);
    if (!f) return 'introuvable';
    return this.run<T>(f, expr(JSON.stringify(ref)));
  }

  async snapshot(): Promise<unknown> {
    const out: unknown[] = [];
    for (const f of this.frames()) {
      try {
        const s = await this.run<{ fields: unknown[]; buttons: unknown[]; links: unknown[] }>(f, 'window.__applydesk.snapshot()');
        if (f === this.win.webContents.mainFrame || s.fields.length || s.buttons.length) out.push({ frame: this.prefix(f), ...s });
      } catch {
        /* cross-process frame not ready: skipped */
      }
    }
    return out;
  }

  async text(): Promise<string> {
    const parts: string[] = [];
    for (const f of this.frames()) {
      try {
        const t = await this.run<string>(f, 'window.__applydesk.text()');
        if (t) parts.push(t);
      } catch {
        /* skipped */
      }
    }
    return parts.join('\n\n---\n\n').slice(0, 20000);
  }

  async screenshot(): Promise<string> {
    const img = await this.win.webContents.capturePage();
    const size = img.getSize();
    const scaled = size.width > 1100 ? img.resize({ width: 1100 }) : img;
    return scaled.toJPEG(70).toString('base64');
  }

  async fill(ref: string, value: string): Promise<string> {
    if ((await this.onRef<boolean>(ref, (r) => `window.__applydesk.isPassword(${r})`)) === true) return 'Refusé : champ mot de passe, le candidat le remplit lui-même.';
    return String(await this.onRef<string>(ref, (r) => `window.__applydesk.fill(${r}, ${JSON.stringify(value)})`));
  }

  async typeText(ref: string, text: string): Promise<string> {
    if ((await this.onRef<boolean>(ref, (r) => `window.__applydesk.isPassword(${r})`)) === true) return 'Refusé : champ mot de passe, le candidat le remplit lui-même.';
    const res = await this.onRef<string>(ref, (r) => `window.__applydesk.focus(${r})`);
    if (res !== 'ok') return String(res);
    this.win.webContents.focus();
    await this.win.webContents.insertText(text);
    return 'ok';
  }

  async select(ref: string, option: string): Promise<string> {
    return String(await this.onRef<string>(ref, (r) => `window.__applydesk.select(${r}, ${JSON.stringify(option)})`));
  }

  async check(ref: string, checked: boolean): Promise<string> {
    return String(await this.onRef<string>(ref, (r) => `window.__applydesk.check(${r}, ${checked ? 'true' : 'false'})`));
  }

  async click(ref: string): Promise<string> {
    const label = await this.onRef<string>(ref, (r) => `window.__applydesk.label(${r})`);
    if (label === 'introuvable') return 'introuvable : refaire page_snapshot';
    if (FINAL_SUBMIT.test(label)) return `Refusé : « ${label} » envoie la candidature. Le candidat clique lui-même : termine le tour avec l’état ready_to_submit.`;
    return String(await this.onRef<string>(ref, (r) => `window.__applydesk.click(${r})`));
  }

  async pressKey(key: string): Promise<string> {
    const allowed = ['Enter', 'Tab', 'Escape', 'ArrowDown', 'ArrowUp', 'Backspace'];
    if (!allowed.includes(key)) return 'touche non prise en charge';
    const wc = this.win.webContents;
    wc.focus();
    wc.sendInputEvent({ type: 'keyDown', keyCode: key });
    if (key === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: key });
    return 'ok';
  }

  async upload(ref: string, filePath: string): Promise<string> {
    // ref vient du modèle et entre dans une requête de recherche DOM : seul le format émis par page_snapshot passe
    if (!/^f\d+e\d+$/.test(ref)) return 'champ fichier introuvable : refaire page_snapshot';
    const wc = this.win.webContents;
    // isAttached() et non un drapeau : le débogueur se détache seul (outils de développement ouverts, rendu relancé)
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('DOM.getDocument', { depth: -1, pierce: true });
    const search = (await wc.debugger.sendCommand('DOM.performSearch', { query: `[data-ad-ref="${ref}"]`, includeUserAgentShadowDOM: true })) as { searchId: string; resultCount: number };
    try {
      if (!search.resultCount) return 'champ fichier introuvable : refaire page_snapshot';
      const { nodeIds } = (await wc.debugger.sendCommand('DOM.getSearchResults', { searchId: search.searchId, fromIndex: 0, toIndex: 1 })) as { nodeIds: number[] };
      await wc.debugger.sendCommand('DOM.setFileInputFiles', { files: [filePath], nodeId: nodeIds[0] });
      return 'ok';
    } finally {
      void wc.debugger.sendCommand('DOM.discardSearchResults', { searchId: search.searchId }).catch(() => undefined);
    }
  }

  async navigate(url: string): Promise<string> {
    if (!/^https?:\/\//i.test(url)) return 'adresse refusée (http ou https seulement)';
    await this.win.loadURL(url).catch(() => undefined);
    return 'ok : ' + this.win.webContents.getURL();
  }

  currentUrl(): string {
    return this.alive ? this.win.webContents.getURL() : '';
  }

  setStatusTitle(t: string): void {
    if (this.alive) this.win.setTitle(t);
  }

  focus(): void {
    if (!this.alive) return;
    if (this.win.isMinimized()) this.win.restore();
    this.win.show();
    this.win.focus();
  }
}
