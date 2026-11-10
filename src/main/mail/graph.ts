// Read-only Microsoft Graph calls of the mailbox watch: list recent messages of a folder, read a body, download PDF attachments.
import type { MailFolder } from '@shared/types';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const PAGE_SIZE = 50;
const MAX_PER_FOLDER = 600;          // a first check over a long period stops there (newest first)
export const PDF_MAX_BYTES = 8 * 1024 * 1024;
export const PDF_MAX_PER_MESSAGE = 3;

export interface GraphMessage {
  id: string;
  subject: string;
  from_address: string;
  from_name: string;
  received_at: string;
  preview: string;
  has_attachments: boolean;
  web_link: string;
  conversation_id: string;
}

async function graphGet<T>(token: string, url: string, extraHeaders: Record<string, string> = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url.startsWith('http') ? url : GRAPH + url, { headers: { Authorization: `Bearer ${token}`, ...extraHeaders } });
    if (res.status === 429 && attempt < 3) {
      const wait = Math.min(30, Number(res.headers.get('Retry-After')) || 5);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      throw new Error(`Outlook a répondu ${res.status}${j.error?.message ? ` : ${j.error.message.slice(0, 200)}` : ''}`);
    }
    return (await res.json()) as T;
  }
}

interface RawMessage {
  id: string;
  subject?: string;
  from?: { emailAddress?: { address?: string; name?: string } };
  sender?: { emailAddress?: { address?: string; name?: string } };
  receivedDateTime: string;
  bodyPreview?: string;
  hasAttachments?: boolean;
  webLink?: string;
  conversationId?: string;
}

/** Messages of a well-known folder received at or after `since` (ISO), newest first. */
export async function listMessages(token: string, folder: MailFolder, since: string): Promise<GraphMessage[]> {
  const select = 'id,subject,from,sender,receivedDateTime,bodyPreview,hasAttachments,webLink,conversationId';
  let url: string | null =
    `/me/mailFolders/${folder}/messages?$select=${select}&$top=${PAGE_SIZE}&$orderby=receivedDateTime desc&$filter=${encodeURIComponent(`receivedDateTime ge ${since}`)}`;
  const out: GraphMessage[] = [];
  while (url && out.length < MAX_PER_FOLDER) {
    const page: { value: RawMessage[]; '@odata.nextLink'?: string } = await graphGet(token, url);
    for (const m of page.value) {
      const from = m.from?.emailAddress ?? m.sender?.emailAddress ?? {};
      out.push({
        id: m.id,
        subject: m.subject ?? '',
        from_address: (from.address ?? '').toLowerCase(),
        from_name: from.name ?? '',
        received_at: m.receivedDateTime,
        preview: m.bodyPreview ?? '',
        has_attachments: !!m.hasAttachments,
        web_link: m.webLink ?? '',
        conversation_id: m.conversationId ?? '',
      });
    }
    url = page['@odata.nextLink'] ?? null;
  }
  return out;
}

/** Plain-text body of a message (Graph converts HTML when asked). */
export async function messageText(token: string, id: string): Promise<string> {
  const m = await graphGet<{ body?: { content?: string } }>(token, `/me/messages/${encodeURIComponent(id)}?$select=body`, { Prefer: 'outlook.body-content-type="text"' });
  return (m.body?.content ?? '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export interface PdfAttachment {
  name: string;
  bytes: Buffer;
}

/** The PDF files attached to a message (not inline, at most PDF_MAX_PER_MESSAGE, each under PDF_MAX_BYTES). */
export async function pdfAttachments(token: string, id: string): Promise<PdfAttachment[]> {
  const list = await graphGet<{ value: Array<{ id: string; name?: string; contentType?: string; size?: number; isInline?: boolean; '@odata.type'?: string }> }>(
    token,
    `/me/messages/${encodeURIComponent(id)}/attachments?$select=id,name,contentType,size,isInline`,
  );
  const pdfs = list.value
    .filter((a) => a['@odata.type'] === '#microsoft.graph.fileAttachment' && !a.isInline && (a.size ?? 0) <= PDF_MAX_BYTES)
    .filter((a) => /pdf/i.test(a.contentType ?? '') || /\.pdf$/i.test(a.name ?? ''))
    .slice(0, PDF_MAX_PER_MESSAGE);
  const out: PdfAttachment[] = [];
  for (const a of pdfs) {
    const full = await graphGet<{ contentBytes?: string; name?: string }>(token, `/me/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(a.id)}`);
    if (full.contentBytes) out.push({ name: full.name ?? a.name ?? 'piece-jointe.pdf', bytes: Buffer.from(full.contentBytes, 'base64') });
  }
  return out;
}
