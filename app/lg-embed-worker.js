/* Learning Galaxy — embedding worker (module worker). Runs the free sentence-embedding model on the device, off the main thread.
 * The library comes from jsDelivr (pinned) and the model (~23 MB, quantized) from Hugging Face the first time; both are then cached by the
 * browser so meaning search also works offline. Messages: {id, texts:[...]} -> {id, vecs:[Float32Array...]} | {id, error}; progress events
 * are posted as {progress:{status, loaded, total, file}}. Nothing about the user's data leaves the device: texts are embedded locally. */
const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
const MODEL = 'Xenova/all-MiniLM-L6-v2';
let pipe = null;
async function load() {
  if (pipe) return pipe;
  const T = await import(LIB);
  T.env.allowLocalModels = false; T.env.useBrowserCache = true;
  pipe = T.pipeline('feature-extraction', MODEL, { dtype: 'q8', progress_callback: (p) => self.postMessage({ progress: { status: p.status, loaded: p.loaded || 0, total: p.total || 0, file: p.file || '' } }) });
  try { return (pipe = await pipe); } catch (e) { pipe = null; throw e; }
}
self.onmessage = async (ev) => {
  const { id, texts } = ev.data || {};
  try {
    const p = await load();
    if (!texts || !texts.length) { self.postMessage({ id, vecs: [] }); return; }
    const vecs = [];
    for (let i = 0; i < texts.length; i += 32) { // small batches keep phones responsive
      const out = await p(texts.slice(i, i + 32).map((t) => String(t).slice(0, 1200)), { pooling: 'mean', normalize: true });
      const dim = out.dims[out.dims.length - 1], data = out.data;
      for (let k = 0; k * dim < data.length; k++) vecs.push(Float32Array.from(data.subarray(k * dim, (k + 1) * dim)));
    }
    self.postMessage({ id, vecs }, vecs.map((v) => v.buffer));
  } catch (e) { self.postMessage({ id, error: String((e && e.message) || e).slice(0, 300) }); }
};
