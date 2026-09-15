import type { ContentRecord, RecordBatch } from './types';

export function escapeMarkdown(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('\\', '\\\\').replace(/[*_\[\]`#]/g, '\\$&');
}

export function exportContents(records: ContentRecord[], format: 'json' | 'markdown'): string {
  if (format === 'json') {
    const batches = new Map<string, RecordBatch>();
    for (const row of records) {
      const key = JSON.stringify([row.source, row.account_id, row.stream_id]);
      if (!batches.has(key)) batches.set(key, { schema_version: 1, source: row.source,
        account_id: row.account_id, stream_id: row.stream_id, cursor: null, records: [] });
      batches.get(key)!.records.push({ ...row.record, saved: row.saved });
    }
    return JSON.stringify({ format: 'lookwechat.archive', schema_version: 1, batches: [...batches.values()] }, null, 2);
  }
  return '# LookWechat 内容导出\n\n' + records.map(({ record: r }) =>
    `## ${escapeMarkdown(r.title)}\n\n> ${r.occurred_at} · ${escapeMarkdown(r.conversation_name)}\n\n${escapeMarkdown(r.text)}\n\n${r.url ? `来源：${escapeMarkdown(r.url)}\n\n` : ''}---\n\n`).join('');
}
