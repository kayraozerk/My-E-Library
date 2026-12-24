async function request(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

export const getLibrary = () => request('/api/library', { cache: 'no-store' });

export const patchBook = (id, changes) => request(`/api/books/${encodeURIComponent(id)}`, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(changes),
});

export const openFolder = () => request('/api/open-folder', { method: 'POST' });

/** Bağlantı her kurulduğunda da haber verir: arada kaçan değişiklik kalmasın. */
export function listen({ onChange, onDown }) {
  let source;
  let retry;
  const connect = () => {
    source = new EventSource('/api/events');
    source.addEventListener('open', onChange);
    source.addEventListener('library', onChange);
    source.addEventListener('error', () => {
      onDown();
      // Tarayıcı kalıcı hatada kendisi yeniden denemez.
      if (source.readyState === EventSource.CLOSED) {
        clearTimeout(retry);
        retry = setTimeout(connect, 3000);
      }
    });
  };
  connect();
}
