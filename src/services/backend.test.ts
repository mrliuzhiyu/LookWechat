import { describe, expect, it } from 'vitest';
import { backend, matches } from './backend';

describe('preview and search contracts', () => {
  it('labels authored data as preview and keeps WeChat empty', async () => {
    const status = await backend.autoSync();
    expect(status.state).toBe('preview');
    const stats = await backend.stats();
    expect(stats.wechat).toBe(0);
    expect(stats.demo).toBe(6);
  });
  it('finds a URL that does not appear in the title or body', async () => {
    await backend.autoSync();
    const query = { text: 'example.com/reading', kind: '', source: '', saved_only: false, offset: 0, limit: 60 };
    const page = await backend.query(query);
    expect(page.total).toBe(1);
    expect(matches(page.records[0], query)).toBe(true);
  });
});
