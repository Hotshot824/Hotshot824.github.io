function buildTagIndex(posts) {
  const groups = new Map();
  const normalized = posts.map(post => {
    const keys = new Set();
    for (const value of post.tags || []) {
      const name = value.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      keys.add(key);
      if (!groups.has(key)) groups.set(key, { spellings: new Map(), posts: new Map() });
      const { spellings } = groups.get(key);
      spellings.set(name, (spellings.get(name) || 0) + 1);
    }
    return { ...post, tags: [...keys] };
  });
  for (const group of groups.values()) {
    const ranked = [...group.spellings].sort(([a, countA], [b, countB]) =>
      countB - countA || Number(b !== b.toLowerCase()) - Number(a !== a.toLowerCase())
    );
    group.name = ranked[0][0];
  }
  const sorted = normalized.sort((a, b) => {
    if (a.undated !== b.undated) return a.undated ? 1 : -1;
    if (!a.undated && a.date !== b.date) return b.date.localeCompare(a.date);
    return a.title.localeCompare(b.title);
  });
  for (const post of sorted) {
    post.tags = post.tags.map(key => {
      const group = groups.get(key);
      if (!group.posts.has(post.url)) group.posts.set(post.url, post);
      return group.name;
    });
  }
  const byTagName = (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  const tags = Array.from(groups.values(), group => ({
    name: group.name,
    posts: [...group.posts.values()],
  })).sort((a, b) => b.posts.length - a.posts.length || byTagName(a, b));
  return { posts: sorted, tags };
}

function resolveTagFragment(fragment, tags) {
  const encoded = fragment.replace(/^#/, '');
  if (!encoded) return { selected: null, notice: '' };
  let key;
  try {
    key = decodeURIComponent(encoded).toLowerCase();
  } catch {
    return { selected: null, notice: 'The tag link has invalid encoding. Showing all posts.' };
  }
  const tag = tags.find(tag => tag.name.toLowerCase() === key);
  if (tag) return { selected: tag.name, notice: '' };
  return { selected: null, notice: 'The linked tag was not found. Showing all posts.' };
}

if (typeof module !== 'undefined') {
  module.exports.buildTagIndex = buildTagIndex;
  module.exports.resolveTagFragment = resolveTagFragment;
}

const restoreTagSelections = new WeakMap();

function initTagsPage() {
  const page = document.querySelector('.tags-page');
  if (!page) return;
  if (restoreTagSelections.has(page)) {
    restoreTagSelections.get(page)();
    return;
  }
  const records = JSON.parse(page.querySelector('#tags-data').textContent);
  const { posts, tags } = buildTagIndex(records);
  const byName = new Map(tags.map(tag => [tag.name, tag]));
  const controls = page.querySelector('[data-tag-buttons]');
  const buttons = new Map();
  const list = page.querySelector('[data-posts]');
  const notice = page.querySelector('[data-tag-notice]');
  let selected = null;

  function tagButton(text, name) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.dataset.tag = name;
    return button;
  }

  function addFilter(name, count) {
    const button = tagButton(`${name} (${count})`, name);
    buttons.set(name, button);
  }

  function select(name, message = '') {
    selected = name;
    notice.textContent = message;
    notice.hidden = !message;
    const matches = selected === null ? posts : byName.get(selected).posts;
    for (const [label, button] of buttons) {
      button.setAttribute('aria-pressed', String(label === selected));
    }
    list.replaceChildren();
    for (const post of matches) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = post.url;
      link.textContent = post.title;
      if (!post.undated) {
        item.append(post.date.slice(5).replace('-', '/'), ' - ');
      }
      item.append(link);
      list.append(item);
    }
  }

  for (const tag of tags) addFilter(tag.name, tag.posts.length);
  controls.replaceChildren(...buttons.values());
  controls.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const name = button.dataset.tag ?? null;
    select(name === selected ? null : name);
    const url = new URL(window.location.href);
    url.hash = selected === null ? '' : encodeURIComponent(selected);
    window.history.replaceState(window.history.state, '', url);
  });
  function restore() {
    const { selected, notice } = resolveTagFragment(window.location.hash, tags);
    select(selected, notice);
  }
  restoreTagSelections.set(page, restore);
  restore();
}

if (typeof window !== 'undefined') {
  document.addEventListener('DOMContentLoaded', initTagsPage);
  window.addEventListener('hashchange', initTagsPage);
  window.gitbook = window.gitbook || [];
  window.gitbook.push(function () {
    window.gitbook.events.on('page.change', initTagsPage);
  });
}
