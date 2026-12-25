import { config } from './config.js';
import { prisma } from './db.js';
import { createApp } from './app.js';
import { ensureBaseData } from './utils/provision.js';
import { startWorker } from './worker.js';

await ensureBaseData();
if (config.runWorker) startWorker();

const server = createApp().listen(config.port, () => {
  console.log(`API server listening on port ${config.port}`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  });
}
