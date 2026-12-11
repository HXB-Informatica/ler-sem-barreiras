import multicastDns from 'multicast-dns';

type Txt = Record<string, string>;

type Responder = {
  on(event: 'query', listener: (query: { questions?: { name?: string; type?: string }[] }) => void): void;
  respond(packet: { answers: unknown[] }): void;
  destroy(): void;
};

export type Announcement = {
  name: string;
  port: number;
  address: string;
  txt: Txt;
};

export function announce(service: Announcement): { stop: () => void; detail: string } {
  let responder: Responder;
  try {
    responder = multicastDns({ interface: service.address, reuseAddr: true }) as Responder;
  } catch (error) {
    return {
      stop: () => undefined,
      detail: error instanceof Error ? error.message : 'O anúncio na rede local não está disponível. Use o endereço e o código.',
    };
  }
  const instance = `${service.name}._lsb._tcp.local`;
  const host = 'lersembarreiras.local';
  const answers = packet(instance, host, service);
  const send = () => {
    try {
      responder.respond({ answers });
    } catch {
      // The network may reject multicast. Manual address entry remains available.
    }
  };
  responder.on('query', query => {
    const questions = query.questions ?? [];
    const relevant = questions.some(question => {
      const name = (question.name ?? '').toLowerCase();
      return name === '_lsb._tcp.local' || name === '_services._dns-sd._udp.local' || name === instance.toLowerCase() || name === host;
    });
    if (relevant) {
      send();
    }
  });
  send();
  const timer = setInterval(send, 20_000);
  return {
    stop: () => {
      clearInterval(timer);
      try {
        responder.destroy();
      } catch {
        // Already closed.
      }
    },
    detail: 'Anunciado na rede local. Se o tablet não o encontrar, introduza o endereço e o código.',
  };
}

function packet(instance: string, host: string, service: Announcement): unknown[] {
  return [
    { name: '_lsb._tcp.local', type: 'PTR', ttl: 120, data: instance },
    { name: '_services._dns-sd._udp.local', type: 'PTR', ttl: 120, data: '_lsb._tcp.local' },
    {
      name: instance,
      type: 'SRV',
      ttl: 120,
      data: { priority: 0, weight: 0, port: service.port, target: host },
    },
    {
      name: instance,
      type: 'TXT',
      ttl: 120,
      data: Object.entries(service.txt).map(([key, value]) => `${key}=${value}`),
    },
    { name: host, type: 'A', ttl: 120, data: service.address },
  ];
}
