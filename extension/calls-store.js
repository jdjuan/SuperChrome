(() => {
 if (globalThis.SuperChromeCalls) return;
 // Recorded calls live only in this browser, in the extension's own IndexedDB.
 // calls: one row per call. pieces: 30-second audio blobs. parts: chunks per track that get transcribed ("part" live, during
 // the call; "full" the whole session). The live ones lose their audio once the final transcript is ready: same sound.
 // shots: the screenshots you took during the call.
 let opening;
 function db() {
  opening ??= new Promise((resolve, reject) => {
   const request = indexedDB.open('superchrome-calls', 2);
   request.onupgradeneeded = () => {
    const d = request.result;
    if (!d.objectStoreNames.contains('calls')) d.createObjectStore('calls', { keyPath: 'id' });
    for (const name of ['pieces', 'parts', 'shots']) if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath: 'key' }).createIndex('call', 'callId');
   };
   request.onsuccess = () => resolve(request.result);
   request.onerror = () => { opening = null; reject(request.error); };
  });
  return opening;
 }
 const done = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
 async function run(store, mode, work) {
  const tx = (await db()).transaction(store, mode), result = work(tx.objectStore(store));
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
  return result instanceof IDBRequest ? result.result : result;
 }
 const get = (store, key) => run(store, 'readonly', s => s.get(key));
 const put = (store, value) => run(store, 'readwrite', s => s.put(value));
 const remove = (store, key) => run(store, 'readwrite', s => s.delete(key));
 const all = store => run(store, 'readonly', s => s.getAll());
 const byCall = (store, callId) => run(store, 'readonly', s => s.index('call').getAll(callId));

 const pieceKey = (callId, track, seg, n) => `${callId}|${track}|${String(seg).padStart(4, '0')}|${String(n).padStart(4, '0')}`;
 const partKey = (callId, track, seg) => `${callId}|${track}|${String(seg).padStart(4, '0')}`;

 async function listCalls() { return (await all('calls')).sort((a, b) => b.startedAt - a.startedAt); }
 async function parts(callId) { return (await byCall('parts', callId)).sort((a, b) => a.seg - b.seg || a.track.localeCompare(b.track)); }
 async function audio(callId, track, seg) {
  const pieces = (await byCall('pieces', callId)).filter(p => p.track === track && p.seg === seg).sort((a, b) => a.n - b.n);
  return pieces.length ? new Blob(pieces.map(p => p.blob), { type: pieces[0].mime || 'audio/webm' }) : null;
 }
 // Every piece of a track, or of one of its parts.
 const pieceRange = (callId, track, seg) => { const from = seg == null ? `${callId}|${track}|` : partKey(callId, track, seg) + '|'; return IDBKeyRange.bound(from, from + '\uffff'); };
 const audioSize = async (callId, track, seg) => (await run('pieces', 'readonly', s => s.getAll(pieceRange(callId, track, seg)))).reduce((bytes, p) => bytes + (p.blob?.size || 0), 0);
 const removeAudio = (callId, track, seg) => run('pieces', 'readwrite', s => s.delete(pieceRange(callId, track, seg)));
 const shotKey = (callId, t) => `${callId}|${String(t).padStart(9, '0')}`;
 async function shots(callId) { return (await byCall('shots', callId)).sort((a, b) => a.t - b.t); }
 async function removeCall(callId) {
  for (const s of await byCall('shots', callId)) await remove('shots', s.key);
  for (const p of await byCall('pieces', callId)) await remove('pieces', p.key);
  for (const p of await byCall('parts', callId)) await remove('parts', p.key);
  await remove('calls', callId);
 }

 globalThis.SuperChromeCalls = { get, put, remove, pieceKey, partKey, shotKey, listCalls, parts, shots, audio, audioSize, removeAudio, removeCall };
})();
