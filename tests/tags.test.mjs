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

test('tags use the most frequent spelling and count distinct post URLs', () => {
  const posts = [
    { title: 'First', url: '/first', date: '2021-01-01', tags: [' OS ', 'os', '', '  ', 'Beta', 'API', 'Api'] },
    { title: 'Second', url: '/second', date: '2023-01-01', tags: ['os', 'alpha', 'beta'] },
    { title: 'Second', url: '/second', date: '2023-01-01', tags: ['os'] },
  ];
  const index = buildTagIndex(posts);
  assert.deepEqual(index.tags.map(tag => [tag.name, tag.posts.map(post => post.url)]), [
    ['Beta', ['/second', '/first']],
    ['os', ['/second', '/first']],
    ['alpha', ['/second']],
    ['API', ['/first']],
  ]);
  assert.deepEqual(index.posts.find(post => post.url === '/first').tags, ['os', 'Beta', 'API']);
});

test('readers can find tags by a mixed-case substring and clear the search', () => {
  const index = buildTagIndex([
    { title: 'Tools', url: '/tools', tags: ['Recompile', 'Compiler', 'OS'] },
  ]);
  assert.deepEqual(index.availableTags('mPiL').map(tag => tag.name), ['Compiler', 'Recompile']);
  assert.deepEqual(index.availableTags('unknown'), []);
  assert.deepEqual(index.availableTags('').map(tag => tag.name), ['Compiler', 'OS', 'Recompile']);
});

test('readers can switch between name and popularity, with count ties in name order', () => {
  const index = buildTagIndex([
    { title: 'Tools', url: '/tools', tags: ['Zip', 'Beta', 'alpha'] },
    { title: 'Archive', url: '/archive', tags: ['Zip'] },
  ]);
  assert.deepEqual(index.availableTags('', 'name').map(tag => tag.name), ['alpha', 'Beta', 'Zip']);
  assert.deepEqual(index.availableTags('', 'count').map(tag => tag.name), ['Zip', 'alpha', 'Beta']);
});
