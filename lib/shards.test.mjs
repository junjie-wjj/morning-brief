import test from 'node:test';
import assert from 'node:assert/strict';
import {
  partitionForEnrich,
  mergeIntoShards,
  applyDropBlocklistToShards,
} from './shards.mjs';

test('partitionForEnrich：已完整加工的链接直接复用，只把新链接送去 LLM', () => {
  const seenIndex = {
    'https://a.com/1': {
      issue: '2026-12-17',
      zh: '旧文中文标题',
      summary: '旧文摘要',
      tag: '模型发布',
      score: 5,
      points: '结论：好\n· 要点1',
      pointsReason: null,
      bodyChars: 3000,
      bodyVia: 'direct',
    },
    'https://a.com/2': {
      issue: '2026-12-17',
      zh: null,
      summary: null,
      tag: null,
      score: null,
    },
  };
  const items = [
    { link: 'https://a.com/1', title: 'Old 1', source: 'HN' },
    { link: 'https://a.com/2', title: 'Old Unenriched', source: 'HN' },
    { link: 'https://a.com/3', title: 'Brand New', source: 'HN' },
  ];

  const { toEnrich, reused, reusedPoints } = partitionForEnrich(items, seenIndex);
  assert.deepEqual(toEnrich.map((x) => x.link), ['https://a.com/2', 'https://a.com/3']);
  assert.equal(reused.size, 1);
  assert.equal(reused.get('https://a.com/1').zh, '旧文中文标题');
  assert.equal(reused.get('https://a.com/1').score, 5);
  assert.equal(reusedPoints.size, 1);
  assert.equal(reusedPoints.get('https://a.com/1').points, '结论：好\n· 要点1');
});

test('mergeIntoShards：首发定档保留旧 issue，不把旧闻挪进新期', () => {
  const prevShards = new Map([
    ['2026-12', [
      {
        link: 'https://a.com/old',
        date: '2026-12-16T08:00:00.000Z',
        source: 'HN',
        title: 'Old Title',
        product: null,
        issue: '2026-12-16',
        zh: '旧标题',
        summary: '旧摘要',
        tag: '模型发布',
        score: 4,
        points: '旧要点',
        pointsReason: null,
        bodyChars: 1200,
        bodyVia: 'direct',
        dupOf: null,
        related: null,
      },
    ]],
  ]);

  const newItems = [
    {
      link: 'https://a.com/old',
      date: '2026-12-16T08:00:00.000Z',
      source: 'HN',
      title: 'Old Title',
      product: null,
      issue: '2026-12-18',
      zh: null, // 降级日 null 不得覆盖已有摘要
      summary: null,
      tag: null,
      score: null,
      points: null,
      pointsReason: '超时',
      bodyChars: 0,
      bodyVia: null,
      dupOf: null,
      related: null,
    },
    {
      link: 'https://a.com/new',
      date: '2026-12-18T01:00:00.000Z',
      source: '量子位',
      title: 'New Title',
      product: null,
      issue: '2026-12-18',
      zh: '新标题',
      summary: '新摘要',
      tag: '福利资源',
      score: 5,
      points: null,
      pointsReason: null,
      bodyChars: null,
      bodyVia: null,
      dupOf: null,
      related: null,
    },
  ];

  const out = mergeIntoShards({
    prevShards,
    newItems,
    issue: '2026-12-18',
    generatedAt: '2026-12-18T01:30:00.000Z',
    activeModel: 'glm-4.7-flash',
    deduped: false,
    preferenceTerms: [],
    openrouterFree: ['m1:free'],
  });

  const dec = out.monthlyShards.get('2026-12');
  assert.equal(dec.length, 2);
  const old = dec.find((x) => x.link === 'https://a.com/old');
  assert.equal(old.issue, '2026-12-16');
  assert.equal(old.zh, '旧标题');
  assert.equal(old.points, '旧要点');
  assert.equal(old.bodyChars, 1200);
  assert.equal(old.pointsReason, null);

  // latest 只包含最新一期 2026-12-18
  assert.equal(out.latest.issue, '2026-12-18');
  assert.deepEqual(out.latest.items.map((x) => x.link), ['https://a.com/new']);
  assert.deepEqual(out.latest.filterOptions.tags, ['福利资源', '模型发布']);
  assert.equal(out.manifest.latestIssue, '2026-12-18');
  assert.equal(out.manifest.totalItems, 2);
  assert.equal(out.manifest.months.length, 1);
  assert.equal(out.manifest.issues.length, 2);
});

test('mergeIntoShards：跨月分片切分 + 冷启动空历史正常输出', () => {
  const newItems = [
    {
      link: 'https://a.com/nov',
      date: '2026-11-30T10:00:00.000Z',
      source: 'HN',
      title: 'Nov',
      product: null,
      issue: '2026-11-30',
      zh: '十一月',
      summary: 's',
      tag: '行业动态',
      score: 3,
      dupOf: null,
      related: null,
    },
    {
      link: 'https://a.com/dec',
      date: '2026-12-01T10:00:00.000Z',
      source: 'HN',
      title: 'Dec',
      product: 'DeepSeek',
      issue: '2026-12-01',
      zh: '十二月',
      summary: 's',
      tag: '模型发布',
      score: 5,
      dupOf: null,
      related: null,
    },
    {
      link: 'https://a.com/dup',
      date: '2026-12-01T11:00:00.000Z',
      source: 'TechCrunch',
      title: 'Dup',
      product: null,
      issue: '2026-12-01',
      zh: '重复报道',
      summary: 's',
      tag: '模型发布',
      score: 3,
      dupOf: 'https://a.com/dec',
      related: null,
    },
  ];

  const out = mergeIntoShards({
    prevShards: new Map(),
    newItems,
    issue: '2026-12-01',
    generatedAt: '2026-12-01T12:00:00.000Z',
    activeModel: 'glm-4.7-flash',
    deduped: true,
    preferenceTerms: [],
    openrouterFree: null,
  });

  assert.deepEqual([...out.monthlyShards.keys()], ['2026-12', '2026-11']);
  // dupOf 条目不会进入 latest.items（前端只展示非重复主条目）
  assert.deepEqual(out.latest.items.map((x) => x.link), ['https://a.com/dec']);
  assert.deepEqual(out.latest.filterOptions.products, ['DeepSeek']);
  assert.equal(out.manifest.totalItems, 2);
});

test('mergeIntoShards：deduped=false 时保留既有 dupOf 与 related，deduped=true 时覆盖', () => {
  const prevShards = new Map([
    ['2026-12', [
      {
        link: 'https://a.com/main',
        date: '2026-12-18T01:00:00.000Z',
        source: 'HN',
        title: 'Main',
        product: null,
        issue: '2026-12-18',
        zh: '主条目',
        summary: 's',
        tag: '模型发布',
        score: 5,
        dupOf: null,
        related: [{ title: '副', link: 'https://a.com/sub', source: 'TC' }],
      },
      {
        link: 'https://a.com/sub',
        date: '2026-12-18T02:00:00.000Z',
        source: 'TC',
        title: 'Sub',
        product: null,
        issue: '2026-12-18',
        zh: '副条目',
        summary: 's',
        tag: '模型发布',
        score: 3,
        dupOf: 'https://a.com/main',
        related: null,
      },
    ]],
  ]);

  const incoming = [
    { link: 'https://a.com/main', source: 'HN', title: 'Main', issue: '2026-12-18', dupOf: null, related: null },
    { link: 'https://a.com/sub', source: 'TC', title: 'Sub', issue: '2026-12-18', dupOf: null, related: null },
  ];

  const kept = mergeIntoShards({
    prevShards,
    newItems: incoming,
    issue: '2026-12-18',
    generatedAt: '2026-12-18T03:00:00.000Z',
    deduped: false,
  });
  assert.equal(kept.monthlyShards.get('2026-12').find((x) => x.link === 'https://a.com/sub').dupOf, 'https://a.com/main');

  const cleared = mergeIntoShards({
    prevShards,
    newItems: incoming,
    issue: '2026-12-18',
    generatedAt: '2026-12-18T03:00:00.000Z',
    deduped: true,
  });
  assert.equal(cleared.monthlyShards.get('2026-12').find((x) => x.link === 'https://a.com/sub').dupOf, null);
});

test('applyDropBlocklistToShards：大小写不敏感匹配并级联删除 dupOf 重复报道', () => {
  const shards = new Map([
    ['2026-12', [
      { link: 'https://a.com/1', title: 'Kimi K3 Launch', zh: 'Kimi 新模型', dupOf: null },
      { link: 'https://a.com/2', title: 'Other coverage', zh: '另一报道', dupOf: 'https://a.com/1' },
      { link: 'https://a.com/3', title: 'DeepSeek R2', zh: 'DeepSeek 发布', dupOf: null },
    ]],
  ]);

  const { monthlyShards, deletedCount } = applyDropBlocklistToShards(shards, ['kimi']);
  assert.equal(deletedCount, 2);
  assert.deepEqual(monthlyShards.get('2026-12').map((x) => x.link), ['https://a.com/3']);
});

test('mergeIntoShards：静默日无新增链接时 latestIssue 回退至最近一期，避免首页空白', () => {
  const prevShards = new Map([
    ['2026-12', [
      { link: 'https://a.com/old', date: '2026-12-17T08:00:00.000Z', source: 'HN', title: 'Old', issue: '2026-12-17', zh: '旧', score: 4, dupOf: null },
    ]],
  ]);
  const out = mergeIntoShards({
    prevShards,
    newItems: [
      { link: 'https://a.com/old', date: '2026-12-17T08:00:00.000Z', source: 'HN', title: 'Old', issue: '2026-12-18', zh: '旧', score: 4, dupOf: null },
    ],
    issue: '2026-12-18',
    generatedAt: '2026-12-18T01:00:00.000Z',
    deduped: true,
  });
  assert.equal(out.latest.issue, '2026-12-17');
  assert.equal(out.latest.items.length, 1);
});

test('brief.mjs withTimeout 超时时主动触发 AbortSignal 中断底层请求', async () => {
  const { withTimeout } = await import('../brief.mjs');
  let aborted = false;
  await assert.rejects(
    () => withTimeout((signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        aborted = true;
        reject(signal.reason);
      });
    }), 30, '测试任务'),
    /测试任务超过/,
  );
  assert.equal(aborted, true);
});
