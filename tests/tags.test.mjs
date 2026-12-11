import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTagIndex } from '../assets/gitbook/tags.js';

test('all posts include untagged notes and sort by date, then title, with undated notes last', () => {
  const posts = [
    { title: 'Unknown', url: '/unknown', date: '1970-01-01', undated: true, tags: [] },
    { title: 'Beta', url: '/beta', date: '2024-06-01', undated: false, tags: ['OS'] },
    { title: 'Early', url: '/early', date: '1969-01-01', undated: false, tags: [] },
    { title: 'Alpha', url: '/alpha', date: '2024-06-01', undated: false, tags: [] },
  ];
  assert.deepEqual(buildTagIndex(posts).posts.map(post => post.title), ['Alpha', 'Beta', 'Early', 'Unknown']);
});
