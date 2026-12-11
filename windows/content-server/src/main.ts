import { mkdirSync, openSync, closeSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { ContentApp } from './app';

const dataDir = process.env.LSB_DATA_DIR || join(process.env.LOCALAPPDATA || process.env.HOME || '.', 'LerSemBarreiras', 'Servidor');
mkdirSync(dataDir, { recursive: true });
const lockPath = join(dataDir, 'app.lock');
let lock: number;
try {
  lock = openSync(lockPath, 'wx');
} catch {
  process.stderr.write('O servidor de conteúdos já está aberto neste computador.\n');
  process.exit(1);
}

const app = new ContentApp({
  dataDir,
  openBrowser: process.env.LSB_NO_BROWSER !== '1',
});

const shutdown = async () => {
  await app.stop();
  closeSync(lock);
  unlinkSync(lockPath);
  process.exit(0);
};

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});

app.start().then(() => {
  process.stdout.write(`Servidor de conteúdos: http://127.0.0.1:${app.uiPort}/\n`);
}).catch(error => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Não foi possível abrir o servidor.'}\n`);
  try {
    closeSync(lock);
    unlinkSync(lockPath);
  } catch {
    // The lock is released on process exit.
  }
  process.exit(1);
});
