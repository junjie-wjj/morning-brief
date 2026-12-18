import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchWithRetry,
  parseFeed,
  parseAnthropicSitemap,
  parseRedditJson,
  preRankAndCap,
} from './fetch-utils.mjs';

test('fetchWithRetry：5xx 瞬时错误自动重试成功，且对 GitHub API 自动注入 GITHUB_TOKEN', async () => {
  let calls = 0;
  let capturedAuth = '';
  const fakeFetch = async (_url, opts) => {
    calls++;
    capturedAuth = opts.headers.Authorization ?? '';
    if (calls < 3) return { ok: false, status: 503 };
    return { ok: true, status: 200, text: async () => 'ok' };
  };
  const body = await fetchWithRetry('https://api.github.com/repos/a/b/commits', {
    githubToken: 'ghs_test_token',
    retryBaseMs: 1,
    fetchImpl: fakeFetch,
  });
  assert.equal(body, 'ok');
  assert.equal(calls, 3);
  assert.equal(capturedAuth, 'Bearer ghs_test_token');
});

test('parseFeed：Atom 优先取 rel="alternate"（跳过 rel="self"）且兼容单引号', () => {
  const atom = `<feed>
    <entry>
      <title>New Release</title>
      <link rel='self' href='https://example.com/feed.xml' />
      <link rel='alternate' href='https://example.com/posts/1' />
      <published>2026-12-18T01:00:00Z</published>
    </entry>
  </feed>`;
  const items = parseFeed(atom);
  assert.equal(items.length, 1);
  assert.equal(items[0].link, 'https://example.com/posts/1');
  assert.equal(items[0].title, 'New Release');
});

test('parseAnthropicSitemap：从官方 sitemap 稳定抽取近期新闻条目', () => {
  const now = Date.parse('2026-12-18T08:00:00Z');
  const xml = `<urlset>
    <url><loc>https://www.anthropic.com/news/claude-4-5-sonnet</loc><lastmod>2026-12-16</lastmod></url>
    <url><loc>https://www.anthropic.com/news/old-post</loc><lastmod>2026-10-01</lastmod></url>
    <url><loc>https://www.anthropic.com/pricing</loc><lastmod>2026-12-17</lastmod></url>
  </urlset>`;
  const items = parseAnthropicSitemap(xml, { days: 14, max: 5, now });
  assert.equal(items.length, 1);
  assert.equal(items[0].link, 'https://www.anthropic.com/news/claude-4-5-sonnet');
  assert.match(items[0].title, /Claude/);
});

test('parseRedditJson：忽略置顶帖，按赞数排序', () => {
  const now = Date.parse('2026-12-18T08:00:00Z');
  const json = {
    data: {
      children: [
        { data: { title: 'Pinned', stickied: true, permalink: '/r/LocalLLaMA/p', score: 999, created_utc: now / 1000 } },
        { data: { title: 'Low', stickied: false, permalink: '/r/LocalLLaMA/1', score: 10, created_utc: now / 1000 } },
        { data: { title: 'Hot Model', stickied: false, permalink: '/r/LocalLLaMA/2', score: 450, created_utc: now / 1000 } },
      ],
    },
  };
  const items = parseRedditJson(json, { now });
  assert.deepEqual(items.map((x) => x.title), ['Hot Model', 'Low']);
});

test('preRankAndCap：宽进候选超过上限时，官方/产品/高热 HN 优先保送且截断至上限', () => {
  const items = [];
  for (let i = 0; i < 80; i++) {
    items.push({ link: `https://news/${i}`, title: `General article ${i}`, source: 'TechCrunch · AI 新闻', date: new Date() });
  }
  items.push({ link: 'https://prod/1', title: 'DeepSeek V4', product: 'DeepSeek', source: 'DeepSeek · Hugging Face', date: new Date() });
  items.push({ link: 'https://hn/1', title: 'Show HN: MCP Server', source: 'Hacker News · AI 热帖', meta: '320 分 · 90 评论', date: new Date() });

  const { selected, deferred } = preRankAndCap(items, { maxNewForLlm: 20 });
  assert.equal(selected.length, 20);
  assert.ok(selected.some((x) => x.link === 'https://prod/1'));
  assert.ok(selected.some((x) => x.link === 'https://hn/1'));
  assert.equal(deferred.length, 62);
});
