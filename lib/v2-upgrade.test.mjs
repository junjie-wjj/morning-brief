import test from 'node:test';
import assert from 'node:assert/strict';
import { extractReadableHtml, fetchSafeText } from './article.mjs';
import { mapReleaseItems, mapHfPapers } from './products.mjs';

test('extractReadableHtml：通过 Mozilla Readability 抽取干净正文，去除导航与侧栏', () => {
  const para = 'This is a detailed engineering article about AI model inference optimization, quantization benchmarks, latency reductions, and distributed GPU serving architecture. '.repeat(4);
  const html = `<!doctype html><html><head><title>AI Inference Deep Dive</title></head><body>
    <nav><a href="/home">Home</a><a href="/pricing">Pricing</a></nav>
    <article><h1>AI Inference Deep Dive</h1><p>${para}</p><p>${para}</p></article>
    <aside>Subscribe to our newsletter now!</aside>
  </body></html>`;
  const text = extractReadableHtml(html, 'https://blog.example.com/post');
  assert.ok(text.includes('AI model inference optimization'));
  assert.ok(!text.includes('Subscribe to our newsletter'));
});

test('fetchSafeText：拒绝 PDF 等非文本内容，防止大文件撑爆内存', async () => {
  await assert.rejects(
    () => fetchSafeText('https://arxiv.org/pdf/2601.00001.pdf', 5000, {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/pdf' }),
        text: async () => 'PDF-BINARY',
      }),
    }),
    /非文本内容/,
  );
});

test('mapReleaseItems：allowPrerelease=true 在无正式版时回退保留预发布版（修复 Codex 漏抓）', () => {
  const now = Date.parse('2026-12-18T08:00:00Z');
  const raw = [
    { title: 'rust-v0.12.0-alpha.4', link: 'https://github.com/openai/codex/releases/tag/1', date: new Date('2026-12-17T00:00:00Z') },
  ];
  assert.equal(mapReleaseItems(raw, { product: 'OpenAI / Codex', now, allowPrerelease: false }).length, 0);
  const kept = mapReleaseItems(raw, { product: 'OpenAI / Codex', now, allowPrerelease: true });
  assert.equal(kept.length, 1);
  assert.match(kept[0].title, /alpha\.4/);
});

test('mapHfPapers：按点赞排序抽取 Hugging Face 每日热门论文', () => {
  const now = Date.parse('2026-12-18T08:00:00Z');
  const papers = [
    { paper: { id: '2612.0001', title: 'Small Paper', upvotes: 12 }, publishedAt: '2026-12-17T00:00:00Z' },
    { paper: { id: '2612.0002', title: 'Hot Paper', upvotes: 180 }, publishedAt: '2026-12-17T00:00:00Z' },
  ];
  const out = mapHfPapers(papers, { now, max: 5 });
  assert.deepEqual(out.map((x) => x.title), ['Hot Paper', 'Small Paper']);
  assert.equal(out[0].link, 'https://huggingface.co/papers/2612.0002');
});
