const size = parts => parts.reduce((sum, part) => sum + part.bytes, 0);
const albums = [
  ['harbour', 'Harbour at night', '2 recordings from this week', { clips: 3.2e9, old: 1.1e9, all: 8.6e9 }],
  ['forest', 'Forest walk', 'Recording now', { clips: 4.1e8, old: 0, all: 1.9e9 }, 'It is recording now. Stop it first.'],
  ['kitchen', 'Kitchen timer', null, { clips: 0, old: 0, all: 0 }],
];

function albumItem([id, name, detail, kept, blocked]) {
  const options = [
    { id: 'clips', label: 'Clips', bytes: kept.clips, note: 'The sound stays.', blocked },
    { id: 'old', label: 'Old recordings', bytes: kept.old, note: 'Everything but the newest three.' },
    { id: 'all', label: 'All recordings', bytes: kept.all, note: 'Clips and sound. Notes stay.', blocked },
  ];
  return { id, name, detail, bytes: kept.all + 2e8, options };
}

// A connector that keeps large recordings of its own on this device.
export function recorderDouble({ path, behave = {} } = {}) {
  const kept = structuredClone(albums), calls = [];
  const connector = { id: 'recorder', name: 'Field Recorder', actions: {
    look: { label: 'Look at recordings', access: 'read', hooks: { 'storage.list': async () => {
      calls.push(['list']);
      if (behave.fails) throw new Error(behave.fails);
      if (behave.wait) await behave.wait;
      return behave.answer ?? { path, items: kept.map(albumItem) };
    } } },
    free: { label: 'Delete recordings', access: 'write', hooks: { 'storage.remove': async ({ item, option }) => {
      calls.push(['remove', item, option]);
      if (behave.refuses) throw new Error(behave.refuses);
      const album = kept.find(([id]) => id === item)[3], bytes = album[option];
      for (const part of option === 'all' ? Object.keys(album) : [option]) album[part] = 0;
      if (option !== 'all') album.all -= bytes;
      return { bytes, finished: behave.finished };
    } } },
  } };
  return { connector, calls, total: () => size(kept.map(albumItem)) };
}
