import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTagIndex, resolveTagFragment } from '../assets/gitbook/tags.js';

const { tags } = buildTagIndex([{
  title: 'Topics',
  url: '/topics',
  tags: ['OS', 'C++', 'Data Science', '中文'],
}]);

test('shared links select the display label for raw and encoded tag names', () => {
  for (const [fragment, expected] of [
    ['#os', 'OS'],
    ['#C++', 'C++'],
    ['#c%2B%2B', 'C++'],
    ['#Data Science', 'Data Science'],
    ['#data%20science', 'Data Science'],
    ['#中文', '中文'],
    ['#%E4%B8%AD%E6%96%87', '中文'],
  ]) {
    assert.deepEqual(resolveTagFragment(fragment, tags), { selected: expected, notice: '' });
  }
});

test('an empty link shows All without a notice', () => {
  for (const fragment of ['', '#']) {
    assert.deepEqual(resolveTagFragment(fragment, tags), { selected: null, notice: '' });
  }
});

test('unknown and malformed links show All with an explanation', () => {
  for (const fragment of ['#Unknown', '#bad%2']) {
    const { selected, notice } = resolveTagFragment(fragment, tags);
    assert.equal(selected, null);
    assert.match(notice, /tag/i);
    assert.match(notice, /all posts/i);
  }
});
