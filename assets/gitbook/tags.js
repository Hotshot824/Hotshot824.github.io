function buildTagIndex(posts) {
  const sorted = [...posts].sort((a, b) => {
    if (a.undated !== b.undated) return a.undated ? 1 : -1;
    if (!a.undated && a.date !== b.date) return b.date.localeCompare(a.date);
    return a.title.localeCompare(b.title);
  });
  return { posts: sorted };
}

if (typeof module !== 'undefined') module.exports.buildTagIndex = buildTagIndex;

function initTagsPage() {
  const page = document.querySelector('.tags-page');
  if (!page || page.dataset.initialized) return;
  const records = JSON.parse(page.querySelector('#tags-data').textContent);
  const { posts } = buildTagIndex(records);
  page.querySelector('[data-post-count]').textContent = `${posts.length} posts`;
  const list = page.querySelector('[data-posts]');
  for (const post of posts) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = post.url;
    link.textContent = post.title;
    item.append(link, ' · ', post.undated ? 'Without time' : post.date);
    list.append(item);
  }
  page.dataset.initialized = 'true';
}

if (typeof window !== 'undefined') {
  document.addEventListener('DOMContentLoaded', initTagsPage);
  window.gitbook = window.gitbook || [];
  window.gitbook.push(function () {
    window.gitbook.events.on('page.change', initTagsPage);
  });
}
