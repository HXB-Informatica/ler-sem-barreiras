export function renderPage(token: string): string {
  return `<!DOCTYPE html>
<html lang="pt">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Ler sem Barreiras — Servidor de Conteúdos</title>
  <style>
    :root {
      color-scheme: light;
      --primary: #0E5CA8;
      --primary-deep: #0B4F8F;
      --teal: #0FAF9F;
      --sky: #A9D8F7;
      --yellow: #FFC24D;
      --text: #1F2937;
      --muted: #4B5563;
      --bg: #F7FAFC;
      --surface: #FFFFFF;
      --danger: #B42318;
      --success: #0B7A70;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "Segoe UI", sans-serif; background: var(--bg); color: var(--text); font-size: 18px; line-height: 1.45; }
    header { background: var(--primary); color: white; padding: 20px 28px; }
    header h1 { margin: 0; font-size: 28px; }
    header p { margin: 6px 0 0; max-width: 70ch; }
    main { display: grid; gap: 18px; padding: 20px 28px 40px; max-width: 1100px; }
    section { background: var(--surface); border-radius: 16px; padding: 18px 20px; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06); }
    h2 { margin: 0 0 8px; font-size: 22px; color: var(--primary-deep); }
    p.lead { margin: 0 0 14px; color: var(--muted); }
    button, .file-button { background: var(--primary); color: white; border: 0; border-radius: 12px; min-height: 48px; padding: 10px 16px; font: inherit; font-weight: 700; cursor: pointer; }
    button.secondary { background: var(--sky); color: var(--primary-deep); }
    button.danger { background: var(--danger); }
    button.ghost { background: transparent; color: var(--primary-deep); border: 2px solid var(--sky); }
    button:focus-visible, a:focus-visible { outline: 3px solid var(--yellow); outline-offset: 2px; }
    button:disabled { opacity: 0.55; cursor: default; }
    .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .code { font-size: 40px; letter-spacing: 0.18em; font-weight: 800; color: var(--primary-deep); margin: 8px 0; }
    .meta { color: var(--muted); margin: 4px 0; }
    table { width: 100%; border-collapse: collapse; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #e5eef5; vertical-align: top; }
    th { font-size: 15px; color: var(--muted); }
    .status { font-weight: 700; }
    .pronta { color: var(--success); }
    .inválida, .duplicada, .não { color: var(--danger); }
    img.qr { width: 220px; height: 220px; background: white; }
    .card { background: #f3f8fc; border-radius: 12px; padding: 12px; margin-top: 10px; }
    .bar { height: 10px; background: var(--sky); border-radius: 999px; overflow: hidden; margin-top: 6px; }
    .bar span { display: block; height: 100%; background: var(--teal); }
    #notice { min-height: 1.4em; font-weight: 700; }
  </style>
</head>
<body>
  <header>
    <h1>Ler sem Barreiras — Servidor de Conteúdos</h1>
    <p>Partilhe histórias .lsb com os tablets da sala, na rede local, sem internet. O servidor só funciona enquanto esta janela estiver aberta e o servidor estiver activo.</p>
  </header>
  <main>
    <p id="notice" role="status"></p>
    <section aria-labelledby="library-title">
      <h2 id="library-title">Biblioteca de histórias</h2>
      <p class="lead">Os ficheiros originais ficam na pasta do professor. Esta lista só indica o que pode ser enviado.</p>
      <div class="row">
        <button type="button" id="add-files">Adicionar histórias</button>
        <button type="button" class="secondary" id="add-folder">Adicionar uma pasta</button>
      </div>
      <table>
        <thead><tr><th>Título</th><th>Tamanho</th><th>Estado</th><th></th></tr></thead>
        <tbody id="stories"></tbody>
      </table>
    </section>
    <section aria-labelledby="server-title">
      <h2 id="server-title">Servidor</h2>
      <p id="server-state" class="status"></p>
      <p id="server-meta" class="meta"></p>
      <p id="pairing" class="code" aria-live="polite"></p>
      <p id="identity" class="meta"></p>
      <img id="qr" class="qr" alt="" hidden />
      <div class="row">
        <button type="button" id="start">Activar servidor</button>
        <button type="button" class="danger" id="stop">Terminar servidor</button>
        <button type="button" class="secondary" id="new-code">Novo código</button>
      </div>
      <p id="mdns" class="meta"></p>
      <div class="card">
        <p class="meta">Se o tablet não aparecer, o Windows pode estar a bloquear a porta. A autorização seguinte pede confirmação e aplica-se só a redes privadas. Não altera uma rede pública.</p>
        <button type="button" class="ghost" id="firewall">Pedir autorização na rede privada</button>
        <p id="firewall-note" class="meta"></p>
      </div>
    </section>
    <section aria-labelledby="devices-title">
      <h2 id="devices-title">Dispositivos</h2>
      <div id="pending"></div>
      <div id="connected"></div>
      <div id="trusted"></div>
      <button type="button" class="ghost" id="revoke-all">Exigir novo emparelhamento</button>
    </section>
    <section aria-labelledby="updates-title">
      <h2 id="updates-title">Atualizações da aplicação</h2>
      <p class="lead">O APK fica separado das histórias. Só uma aplicação assinada e com o identificador certo pode ser oferecida aos tablets.</p>
      <div class="row">
        <button type="button" id="add-apk">Adicionar APK</button>
      </div>
      <table>
        <thead><tr><th>Versão</th><th>Tamanho</th><th>SHA-256</th><th>Estado</th><th></th></tr></thead>
        <tbody id="updates"></tbody>
      </table>
    </section>
    <section aria-labelledby="transfers-title">
      <h2 id="transfers-title">Transferências</h2>
      <div id="transfers"></div>
    </section>
  </main>
  <script>
    const token = ${JSON.stringify(token)};
    const notice = document.querySelector('#notice');
    async function call(path, body) {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Lsb-Token': token },
        body: JSON.stringify(body || {}),
      });
      const payload = await response.json();
      if (!response.ok) {
        notice.textContent = payload.message || 'Não foi possível concluir o pedido.';
      } else if (payload.message) {
        notice.textContent = payload.message;
      }
      return payload;
    }
    function sizeLabel(bytes) {
      if (!bytes) return '—';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KiB';
      return (bytes / (1024 * 1024)).toFixed(1) + ' MiB';
    }
    function speedLabel(bytesPerSec, status) {
      if (status !== 'Em curso' || !bytesPerSec) return '';
      return (bytesPerSec / (1024 * 1024)).toFixed(1) + ' MiB/s';
    }
    function render(state) {
      document.querySelector('#server-state').textContent = state.running
        ? 'Disponível para ligação. Autorize cada tablet antes de enviar histórias.'
        : 'Servidor desligado. Nada é partilhado até o activar.';
      const address = (state.addresses || []).join(' · ') || 'Endereço ainda não disponível';
      document.querySelector('#server-meta').textContent = state.running
        ? state.hostName + ' · ' + address + ' · porta ' + state.port
        : state.hostName;
      document.querySelector('#pairing').textContent = state.running ? state.pairingCode : '';
      document.querySelector('#identity').textContent = state.running
        ? 'Identidade ' + state.fingerprint.slice(0, 12) + '…' + state.fingerprint.slice(-8)
        : 'A identidade deste computador mantém-se entre sessões e só é mostrada aos tablets quando o servidor está activo.';
      const qr = document.querySelector('#qr');
      if (state.running) {
        qr.hidden = false;
        qr.alt = 'Código QR de emparelhamento';
        qr.src = '/api/qr.png?t=' + Date.now();
      } else {
        qr.hidden = true;
        qr.removeAttribute('src');
      }
      document.querySelector('#mdns').textContent = state.mdnsDetail || '';
      document.querySelector('#start').disabled = state.running;
      document.querySelector('#stop').disabled = !state.running;
      document.querySelector('#new-code').disabled = !state.running;
      const stories = document.querySelector('#stories');
      stories.replaceChildren();
      (state.stories || []).forEach(item => {
        const row = document.createElement('tr');
        const title = document.createElement('td');
        title.textContent = item.title;
        const size = document.createElement('td');
        size.textContent = sizeLabel(item.sizeBytes);
        const status = document.createElement('td');
        status.className = 'status ' + (item.status === 'pronta' ? 'pronta' : 'não');
        status.textContent = item.status + '. ' + item.message;
        const action = document.createElement('td');
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'ghost';
        remove.textContent = 'Retirar da lista';
        remove.addEventListener('click', () => call('/api/library/remove', { path: item.path }));
        action.append(remove);
        row.append(title, size, status, action);
        stories.append(row);
      });
      const updates = document.querySelector('#updates');
      updates.replaceChildren();
      (state.updates || []).forEach(item => {
        const row = document.createElement('tr');
        const version = document.createElement('td');
        version.textContent = item.included ? item.versionName + ' (' + item.versionCode + ')' : item.title;
        const size = document.createElement('td');
        size.textContent = sizeLabel(item.sizeBytes);
        const hash = document.createElement('td');
        hash.textContent = item.sha256 ? item.sha256.slice(0, 12) + '…' : '—';
        const status = document.createElement('td');
        status.className = 'status ' + (item.included ? 'pronta' : 'não');
        status.textContent = item.message;
        const action = document.createElement('td');
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'ghost';
        remove.textContent = 'Retirar da lista';
        remove.addEventListener('click', () => call('/api/updates/remove', { path: item.path }));
        action.append(remove);
        row.append(version, size, hash, status, action);
        updates.append(row);
      });
      const pending = document.querySelector('#pending');
      pending.replaceChildren();
      (state.pending || []).forEach(device => {
        const card = document.createElement('div');
        card.className = 'card';
        const name = document.createElement('p');
        name.textContent = device.deviceName + ' pede autorização.';
        const allow = document.createElement('button');
        allow.type = 'button';
        allow.textContent = 'Autorizar';
        allow.addEventListener('click', () => call('/api/devices/approve', { deviceId: device.deviceId }));
        const deny = document.createElement('button');
        deny.type = 'button';
        deny.className = 'danger';
        deny.textContent = 'Recusar';
        deny.addEventListener('click', () => call('/api/devices/reject', { deviceId: device.deviceId }));
        card.append(name, allow, deny);
        pending.append(card);
      });
      const connected = document.querySelector('#connected');
      connected.replaceChildren();
      (state.connected || []).forEach(device => {
        const card = document.createElement('div');
        card.className = 'card';
        const name = document.createElement('p');
        name.textContent = 'Dispositivo ligado: ' + device.deviceName;
        const end = document.createElement('button');
        end.type = 'button';
        end.className = 'danger';
        end.textContent = 'Terminar ligação';
        end.addEventListener('click', () => call('/api/devices/disconnect', { deviceId: device.deviceId }));
        card.append(name, end);
        connected.append(card);
      });
      const trusted = document.querySelector('#trusted');
      trusted.replaceChildren();
      (state.trusted || []).filter(item => !item.revoked).forEach(device => {
        const line = document.createElement('p');
        line.className = 'meta';
        line.textContent = 'Autorizado: ' + device.name;
        const revoke = document.createElement('button');
        revoke.type = 'button';
        revoke.className = 'ghost';
        revoke.textContent = 'Revogar';
        revoke.addEventListener('click', () => call('/api/devices/revoke', { deviceId: device.deviceId }));
        const wrap = document.createElement('div');
        wrap.className = 'row';
        wrap.append(line, revoke);
        trusted.append(wrap);
      });
      const transfers = document.querySelector('#transfers');
      transfers.replaceChildren();
      if (!(state.transfers || []).length) {
        const empty = document.createElement('p');
        empty.className = 'meta';
        empty.textContent = 'Ainda não houve transferências nesta sessão.';
        transfers.append(empty);
      }
      (state.transfers || []).forEach(item => {
        const card = document.createElement('div');
        card.className = 'card';
        const title = document.createElement('p');
        title.textContent = item.title + ' → ' + item.deviceName;
        const detail = document.createElement('p');
        detail.className = 'meta';
        const percent = item.total > 0 ? Math.min(100, Math.round((item.sent / item.total) * 100)) : null;
        const speed = speedLabel(item.bytesPerSec, item.status);
        detail.textContent = item.status + (percent === null ? '' : ' · ' + percent + '%') + (speed ? ' · ' + speed : '');
        card.append(title, detail);
        if (percent !== null && item.status === 'Em curso') {
          const bar = document.createElement('div');
          bar.className = 'bar';
          const fill = document.createElement('span');
          fill.style.width = percent + '%';
          bar.append(fill);
          card.append(bar);
          const stop = document.createElement('button');
          stop.type = 'button';
          stop.className = 'danger';
          stop.textContent = 'Interromper';
          stop.addEventListener('click', () => call('/api/transfers/cancel', { transferId: item.transferId }));
          card.append(stop);
        }
        transfers.append(card);
      });
    }
    async function refresh() {
      const response = await fetch('/api/state');
      render(await response.json());
    }
    document.querySelector('#add-files').addEventListener('click', () => call('/api/library/pick-files'));
    document.querySelector('#add-apk').addEventListener('click', () => call('/api/updates/pick'));
    document.querySelector('#add-folder').addEventListener('click', () => call('/api/library/pick-folder'));
    document.querySelector('#start').addEventListener('click', () => call('/api/server/start'));
    document.querySelector('#stop').addEventListener('click', () => call('/api/server/stop'));
    document.querySelector('#new-code').addEventListener('click', () => call('/api/server/code'));
    document.querySelector('#firewall').addEventListener('click', () => call('/api/firewall'));
    document.querySelector('#revoke-all').addEventListener('click', () => call('/api/devices/revoke-all'));
    refresh();
    setInterval(() => refresh().catch(() => { notice.textContent = 'A janela perdeu o contacto com o servidor.'; }), 1000);
  </script>
</body>
</html>`;
}
