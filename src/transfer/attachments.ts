import { TransferAttachmentMeta } from '../types';

const BLOCK_RE = /<attachments>\s*([\s\S]*?)<\/attachments>/i;
const LINE_RE = /-\s*id:\s*(\S+)\s+name:\s*(.+?)\s+size:\s*(\d+)\s*$/;

export function formatAttachmentsBlock(items: TransferAttachmentMeta[]): string {
  if (!items.length) return '';
  const lines = items.map((a) => `- id: ${a.id}  name: ${a.name}  size: ${a.size}`);
  return `<attachments>\n${lines.join('\n')}\n</attachments>`;
}

export function composeUserInput(text: string, items: TransferAttachmentMeta[]): string {
  const body = text.trim();
  const block = formatAttachmentsBlock(items);
  if (!block) return body;
  return body ? `${body}\n\n${block}` : block;
}

export function parseAttachmentsFromContent(content: string): {
  text: string;
  attachments: TransferAttachmentMeta[];
} {
  const match = content.match(BLOCK_RE);
  if (!match) return { text: content, attachments: [] };
  const attachments: TransferAttachmentMeta[] = [];
  for (const line of match[1].split('\n')) {
    const hit = LINE_RE.exec(line.trim());
    if (!hit) continue;
    attachments.push({
      id: hit[1],
      name: hit[2].trim(),
      size: Number(hit[3]) || 0,
    });
  }
  const text = content.replace(BLOCK_RE, '').trim();
  return { text, attachments };
}
