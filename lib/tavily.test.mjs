import test from 'node:test';
import assert from 'node:assert/strict';
import { searchTavily } from './tavily.mjs';

test('searchTavily：未配 key 返回空数组；配 key 时返回直达 URL 与标题', async () => {
  assert.deepEqual(await searchTavily('AI free credits', { apiKey: '' }), []);

  const items = await searchTavily('AI free credits', {
    apiKey: 'tvly-test',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          { title: 'Provider gives 10M free tokens', url: 'https://blog.example.com/free', published_date: '2026-12-17T00:00:00Z' },
        ],
      }),
    }),
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].link, 'https://blog.example.com/free');
  assert.equal(items[0].title, 'Provider gives 10M free tokens');
});
