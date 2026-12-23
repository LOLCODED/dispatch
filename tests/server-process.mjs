import { startServer } from '../src/server.mjs';

const [dataDir, origin] = process.argv.slice(2);
await startServer({ dataDir, origin, resources: '.', port: 0 });
