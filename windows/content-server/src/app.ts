import { spawn, spawnSync } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { DistributionServer, privateAddresses } from './distribution';
import { computerLabel, loadOrCreateIdentity } from './identity';
import { StoryLibrary } from './library';
import { UpdateLibrary } from './updates';
import { renderPage } from './page';

type TrustFile = { deviceId: string; name: string; tokenHash: string; revoked: boolean };

export type AppOptions = {
  dataDir: string;
  uiPort?: number;
  distributionPort?: number;
  openBrowser?: boolean;
};

export class ContentApp {
  readonly library: StoryLibrary;
  readonly updates: UpdateLibrary;
  readonly distribution: DistributionServer;
  readonly token = randomBytes(16).toString('hex');
  uiPort = 0;
  private ui: ReturnType<typeof createServer> | null = null;
  private readonly identity;

  constructor(private readonly options: AppOptions) {
    mkdirSync(options.dataDir, { recursive: true });
    this.identity = loadOrCreateIdentity(options.dataDir);
    this.library = new StoryLibrary(options.dataDir);
    this.updates = new UpdateLibrary(options.dataDir);
    this.distribution = new DistributionServer(
      this.identity,
      this.library,
      this.updates,
      () => this.readTrust(),
      records => this.writeTrust(records),
    );
  }

  async start(): Promise<void> {
    await this.library.load();
    await this.updates.load();
    const page = renderPage(this.token);
    const ui = createServer((request, response) => {
      void this.route(request, response, page);
    });
    await new Promise<void>((resolve, reject) => {
      ui.once('error', reject);
      ui.listen(this.options.uiPort ?? 0, '127.0.0.1', () => resolve());
    });
    const address = ui.address();
    this.uiPort = address && typeof address === 'object' ? address.port : 0;
    this.ui = ui;
    if (this.options.openBrowser !== false) {
      spawn('cmd', ['/c', 'start', '', `http://127.0.0.1:${this.uiPort}/`], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
    }
  }

  async stop(): Promise<void> {
    await this.distribution.stop();
    const ui = this.ui;
    this.ui = null;
    if (ui) {
      await new Promise<void>(resolve => ui.close(() => resolve()));
    }
  }

  snapshot() {
    const running = this.distribution.running;
    return {
      running,
      hostName: computerLabel(),
      addresses: running ? this.distribution.addresses() : privateAddresses(),
      port: this.distribution.port,
      pairingCode: running ? this.distribution.pairingCode : '',
      fingerprint: this.identity.fingerprint,
      deviceId: this.identity.deviceId,
      mdnsDetail: running ? this.distribution.mdnsDetail : 'O anúncio na rede só começa quando o servidor está activo.',
      pending: this.distribution.pending,
      connected: this.distribution.connected,
      trusted: this.distribution.trusted(),
      transfers: this.distribution.transfers.map(item => ({
        transferId: item.transferId,
        title: item.title,
        deviceName: item.deviceName,
        sent: item.sent,
        total: item.total,
        status: item.status,
        bytesPerSec: item.status === 'Em curso' ? item.bytesPerSec : 0,
      })),
      stories: this.library.list().map(item => ({
        contentId: item.contentId,
        path: item.path,
        title: item.title,
        sizeBytes: item.sizeBytes,
        status: item.status,
        message: item.message,
      })),
      updates: this.updates.list().map(item => ({
        path: item.path,
        title: item.applicationName,
        versionName: item.versionName,
        versionCode: item.versionCode,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        signatureSha256: item.signatureSha256,
        included: item.included,
        message: item.message,
      })),
    };
  }

  private async route(request: IncomingMessage, response: ServerResponse, page: string): Promise<void> {
    const url = new URL(request.url ?? '/', `http://127.0.0.1:${this.uiPort}`);
    const origin = request.headers.origin;
    if (origin && origin !== `http://127.0.0.1:${this.uiPort}`) {
      response.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ message: 'Este pedido não vem da janela do servidor.' }));
      return;
    }
    if (request.method === 'GET' && url.pathname === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(page);
      return;
    }
    if (request.method === 'GET' && url.pathname === '/api/state') {
      this.sendJson(response, 200, this.snapshot());
      return;
    }
    if (request.method === 'GET' && url.pathname === '/api/qr.png') {
      const text = this.distribution.qrText();
      if (!text) {
        response.writeHead(404);
        response.end();
        return;
      }
      const qr = await import('qrcode');
      const png = await qr.toBuffer(text, { width: 220, margin: 1, errorCorrectionLevel: 'M' });
      response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      response.end(png);
      return;
    }
    if (request.method !== 'POST') {
      response.writeHead(404);
      response.end();
      return;
    }
    if (request.headers['x-lsb-token'] !== this.token) {
      this.sendJson(response, 403, { message: 'A janela do servidor não confirmou este pedido.' });
      return;
    }
    const body = await readBody(request);
    try {
      const message = await this.action(url.pathname, body);
      this.sendJson(response, 200, { message, state: this.snapshot() });
    } catch (error) {
      this.sendJson(response, 400, { message: error instanceof Error ? error.message : 'Não foi possível concluir o pedido.' });
    }
  }

  private async action(path: string, body: Record<string, unknown>): Promise<string> {
    if (path === '/api/library/add') {
      const paths = Array.isArray(body.paths) ? body.paths.map(String) : [];
      const notes = await this.library.addPaths(paths);
      return notes.join(' ');
    }
    if (path === '/api/library/folder') {
      const notes = await this.library.addFolder(String(body.path ?? ''));
      return notes.join(' ');
    }
    if (path === '/api/library/pick-files') {
      const paths = pickPaths(false);
      if (paths.length === 0) {
        return 'Nenhuma história foi escolhida.';
      }
      const notes = await this.library.addPaths(paths);
      return notes.join(' ');
    }
    if (path === '/api/library/pick-folder') {
      const folders = pickPaths(true);
      if (folders.length === 0) {
        return 'Nenhuma pasta foi escolhida.';
      }
      const notes = await this.library.addFolder(folders[0]);
      return notes.join(' ');
    }
    if (path === '/api/updates/add') {
      const paths = Array.isArray(body.paths) ? body.paths.map(String) : [];
      const notes = await this.updates.addPaths(paths, String(body.notes ?? ''));
      return notes.join(' ');
    }
    if (path === '/api/updates/pick') {
      const paths = pickApk();
      if (paths.length === 0) {
        return 'Nenhuma atualização foi escolhida.';
      }
      const notes = await this.updates.addPaths(paths, String(body.notes ?? ''));
      return notes.join(' ');
    }
    if (path === '/api/updates/remove') {
      this.updates.remove(String(body.path ?? ''));
      return 'A atualização saiu da lista. O ficheiro original não foi apagado.';
    }
    if (path === '/api/library/remove') {
      this.library.remove(String(body.path ?? ''));
      return 'A história saiu da lista. O ficheiro original não foi apagado.';
    }
    if (path === '/api/server/start') {
      if (this.library.shared().length === 0 && !this.updates.offered()) {
        throw new Error('Adicione pelo menos uma história pronta ou uma atualização válida antes de activar o servidor.');
      }
      await this.distribution.start(this.options.distributionPort ?? 47123);
      return 'Servidor activo. Autorize cada tablet que pedir ligação.';
    }
    if (path === '/api/server/stop') {
      await this.distribution.stop();
      return 'Sessão terminada. O servidor não fica ligado em segundo plano.';
    }
    if (path === '/api/server/code') {
      this.distribution.refreshCode();
      return 'Há um código novo. O anterior deixou de servir.';
    }
    if (path === '/api/devices/approve') {
      this.distribution.approve(String(body.deviceId ?? ''));
      return 'Tablet autorizado.';
    }
    if (path === '/api/devices/reject') {
      this.distribution.reject(String(body.deviceId ?? ''));
      return 'Pedido recusado.';
    }
    if (path === '/api/devices/disconnect') {
      this.distribution.endConnection(String(body.deviceId ?? ''));
      return 'Ligação terminada.';
    }
    if (path === '/api/devices/revoke') {
      this.distribution.revoke(String(body.deviceId ?? ''));
      return 'Este tablet deixou de estar autorizado.';
    }
    if (path === '/api/devices/revoke-all') {
      this.distribution.revokeAll();
      return 'Todos os tablets precisam de um emparelhamento novo.';
    }
    if (path === '/api/transfers/cancel') {
      this.distribution.cancel(String(body.transferId ?? ''));
      return 'Pedido de interrupção enviado.';
    }
    if (path === '/api/firewall') {
      return allowPrivateFirewall(this.distribution.port);
    }
    throw new Error('Pedido desconhecido.');
  }

  private sendJson(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(body));
  }

  private readTrust(): TrustFile[] {
    try {
      return JSON.parse(readFileSync(join(this.options.dataDir, 'trust.json'), 'utf8')) as TrustFile[];
    } catch {
      return [];
    }
  }

  private writeTrust(records: TrustFile[]): void {
    writeFileSync(join(this.options.dataDir, 'trust.json'), JSON.stringify(records), { encoding: 'utf8', mode: 0o600 });
  }
}

function allowPrivateFirewall(port: number): string {
  if (!port) {
    return 'Active o servidor antes de pedir a autorização da porta.';
  }
  const name = 'Ler sem Barreiras Servidor';
  const args = [
    'advfirewall',
    'firewall',
    'add',
    'rule',
    `name=${name}`,
    'dir=in',
    'action=allow',
    'protocol=TCP',
    `localport=${port}`,
    'profile=private',
  ];
  const result = spawnSync('netsh', args, { windowsHide: true, encoding: 'utf8' });
  if (result.status === 0) {
    return `A porta ${port} pode receber ligações em redes privadas. Confirme o aviso do Windows, se aparecer.`;
  }
  const elevated = spawnSync(
    'powershell',
    ['-NoProfile', '-Command', `Start-Process netsh -Verb RunAs -Wait -ArgumentList '${args.join(' ')}'`],
    { windowsHide: true },
  );
  if (elevated.status === 0) {
    return 'O Windows pediu autorização de administrador. Se aceitou, a porta fica disponível em redes privadas.';
  }
  return `Não foi possível criar a regra automaticamente. Pode autorizá-la numa rede privada com: netsh ${args.join(' ')}`;
}

function pickApk(): string[] {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Filter = 'Atualizacoes (*.apk)|*.apk'
$dialog.Multiselect = $false
$dialog.Title = 'Adicionar atualizacao da aplicacao'
if ($dialog.ShowDialog() -eq 'OK') { $dialog.FileName }
`;
  const result = spawnSync('powershell', ['-NoProfile', '-STA', '-Command', script], { encoding: 'utf8', windowsHide: false });
  return result.stdout
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
}

function pickPaths(folder: boolean): string[] {
  const script = folder
    ? `
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Pasta com historias .lsb'
if ($dialog.ShowDialog() -eq 'OK') { $dialog.SelectedPath }
`
    : `
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Filter = 'Historias (*.lsb)|*.lsb'
$dialog.Multiselect = $true
$dialog.Title = 'Adicionar historias'
if ($dialog.ShowDialog() -eq 'OK') { $dialog.FileNames }
`;
  const result = spawnSync('powershell', ['-NoProfile', '-STA', '-Command', script], { encoding: 'utf8', windowsHide: false });
  return result.stdout
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
}

function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => {
      chunks.push(Buffer.from(chunk));
      if (chunks.reduce((sum, item) => sum + item.length, 0) > 1024 * 1024) {
        reject(new Error('O pedido é demasiado grande.'));
      }
    });
    request.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
      } catch {
        reject(new Error('O pedido não é válido.'));
      }
    });
    request.on('error', reject);
  });
}
