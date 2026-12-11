const { execFileSync } = require('node:child_process');
const { copyFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
execFileSync(process.execPath, [join(root, 'node_modules', 'esbuild', 'bin', 'esbuild'), 'src/main.ts', '--bundle', '--platform=node', '--target=node22', '--tsconfig=tsconfig.json', '--outfile=dist/server.cjs'], {
  cwd: root,
  stdio: 'inherit',
});

const portable = join(root, 'dist', 'portable');
mkdirSync(portable, { recursive: true });
copyFileSync(join(root, 'dist', 'server.cjs'), join(portable, 'server.cjs'));
copyFileSync(process.execPath, join(portable, 'node.exe'));
writeFileSync(
  join(portable, 'Iniciar Servidor.cmd'),
  '@echo off\r\ncd /d "%~dp0"\r\n"%~dp0node.exe" "%~dp0server.cjs"\r\n',
  'utf8',
);

const seaConfig = join(root, 'sea-config.json');
writeFileSync(
  seaConfig,
  JSON.stringify({ main: 'dist/server.cjs', output: 'dist/sea-prep.blob', disableExperimentalSEAWarning: true }),
);
execFileSync(process.execPath, ['--experimental-sea-config', seaConfig], { cwd: root, stdio: 'inherit' });
const exe = join(root, 'dist', 'LerSemBarreirasServidor.exe');
copyFileSync(process.execPath, exe);
execFileSync(process.execPath, [join(root, 'node_modules', 'postject', 'dist', 'cli.js'), exe, 'NODE_SEA_BLOB', 'dist/sea-prep.blob', '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2', '--overwrite'], {
  cwd: root,
  stdio: 'inherit',
});
