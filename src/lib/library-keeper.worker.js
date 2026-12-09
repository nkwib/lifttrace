// Downloads the exercise library off the page's thread. Received on the page,
// its 7 MB blocked it for over 100 ms at 4x CPU while the add-exercise sheet
// was open. The page gets a Blob, a handle that costs nothing to pass.
self.onmessage = async ({ data: { url } }) => {
  try {
    const res = await fetch(url, { credentials: 'include' });
    self.postMessage({ ok: res.ok, etag: res.headers.get('etag'), blob: res.ok ? await res.blob() : null });
  } catch {
    self.postMessage({ ok: false });
  }
};
