import test from 'node:test';
import assert from 'node:assert/strict';
import { userStateToPreferences } from './gist-prefs.mjs';

test('userStateToPreferences：从 UserState 聚合产品/分类反馈与抓取侧设置', () => {
  const state = {
    version: 1,
    updatedAt: '2026-12-18T00:00:00.000Z',
    feedback: {
      'https://a.com/1': { verdict: 'up', updatedAt: '2026-12-17T01:00:00Z', tag: '模型发布', product: 'DeepSeek', source: 'HN' },
      'https://a.com/2': { verdict: 'up', updatedAt: '2026-12-17T02:00:00Z', tag: '模型发布', product: 'DeepSeek', source: 'HN' },
      'https://a.com/3': { verdict: 'down', updatedAt: '2026-12-17T03:00:00Z', tag: '研究进展', product: null, source: 'TC' },
    },
    settings: {
      blockedKeywords: ['融资', '  '],
      blockMode: 'drop',
      dropLowScore: true,
      watchTopics: ['免费额度', '榜单动态'],
    },
  };

  const prefs = userStateToPreferences(state);
  assert.equal(prefs.feedbackCount, 3);
  assert.deepEqual(prefs.products, [{ name: 'DeepSeek', up: 2, down: 0 }]);
  assert.deepEqual(prefs.tags, [
    { tag: '模型发布', up: 2, down: 0 },
    { tag: '研究进展', up: 0, down: 1 },
  ]);
  assert.deepEqual(prefs.userSettings, {
    blockedKeywords: ['融资'],
    blockMode: 'drop',
    dropLowScore: true,
    watchTopics: ['免费额度', '榜单动态'],
    customTopics: [],
  });
});

test('userStateToPreferences：空/畸形输入安全回退默认值', () => {
  const prefs = userStateToPreferences(null);
  assert.equal(prefs.feedbackCount, 0);
  assert.deepEqual(prefs.products, []);
  assert.deepEqual(prefs.tags, []);
  assert.deepEqual(prefs.userSettings, {
    blockedKeywords: [],
    blockMode: 'hide',
    dropLowScore: false,
    watchTopics: null,
    customTopics: [],
  });
});
