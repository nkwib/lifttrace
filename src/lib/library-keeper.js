import { keepAnswerBody } from './offline-api.js';

// The full library, kept for the add-exercise sheet's details with no
// connection (offline-api.js). Downloaded in a worker, stored as it came.
export async function keepLibrary() {
  const path = ((typeof window !== 'undefined' && window.__LT_CONFIG__?.basePath) || '') + '/api/exercises';
  if (typeof Worker === 'undefined') {
    await fetch(path, { credentials: 'include' });
    return;
  }
  const worker = new Worker(new URL('./library-keeper.worker.js', import.meta.url), { type: 'module' });
  try {
    const got = await new Promise((resolve, reject) => {
      worker.onmessage = (e) => resolve(e.data);
      worker.onerror = reject;
      worker.postMessage({ url: new URL(path, location.href).href });
    });
    if (!got?.ok) throw new Error('The library was not downloaded');
    await keepAnswerBody(path, got.blob, got.etag);
  } finally {
    worker.terminate();
  }
}
