import { describe, expect, it } from 'vitest';
import { exportContents } from './export';
import type { ContentRecord, RecordBatch } from './types';
import fixture from '../../fixtures/demo.json';

const batch = fixture as RecordBatch;
const rows: ContentRecord[] = batch.records.map(record => ({ id: record.source_id, source: batch.source,
  account_id: batch.account_id, stream_id: batch.stream_id, saved: true, record }));
describe('portable export', () => {
  it('retains source identity and current favorites in a reimportable archive', () => {
    const archive = JSON.parse(exportContents(rows, 'json'));
    expect(archive.format).toBe('lookwechat.archive');
    expect(archive.batches[0].records).toHaveLength(6);
    expect(archive.batches[0].records[0].saved).toBe(true);
    expect(archive.batches[0].account_id).toBe(batch.account_id);
  });
  it('does not turn imported HTML or markdown into executable exported markup', () => {
    const malicious = { ...rows[0], record: { ...rows[0].record, title: '<script>x</script>', text: '[click](javascript:x)' } };
    const output = exportContents([malicious], 'markdown');
    expect(output).not.toContain('<script>');
    expect(output).toContain('\\[click\\]');
  });
});
