const apiBase = 'https://api.ribba.nl/v1';
const timeoutMs = 10_000;
const maxBodyBytes = 8192;

const messages = {
  400: 'Controleer de invoer voor deze Ribba-actie.',
  401: 'De Ribba API-sleutel is ongeldig, verlopen of ingetrokken.',
  403: 'De Ribba API-sleutel heeft onvoldoende rechten voor deze actie.',
  404: 'Ribba heeft dit item niet gevonden binnen de eigen rijschool.',
  409: 'De huidige toestand van dit item of de idempotentiesleutel verhindert deze actie.',
  413: 'De invoer is te groot voor de Ribba API.',
  422: 'Ribba kan deze invoer niet verwerken.',
  429: 'De Ribba API heeft de aanvraaglimiet bereikt.',
};

export class RibbaApiError extends Error {
  constructor(status, requestId, retryAfter) {
    super(messages[status] ?? `De Ribba API gaf een fout (HTTP ${status}).`);
    this.status = status;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
  }
}

export function createRibbaClient(apiKey, fetcher = fetch) {
  if (!/^rb_[a-f0-9]{18}\.[a-f0-9]{64}$/.test(apiKey ?? '')) {
    throw new Error('Stel RIBBA_API_KEY in op een geldige Ribba API-sleutel.');
  }

  return async function request(operation, args = {}, signal) {
    const path = operation.path.replace(/\{([a-z_]+)\}/g, (_match, name) => encodeURIComponent(args[name]));
    const url = new URL(apiBase + path);
    for (const name of operation.query) {
      if (args[name] !== undefined) url.searchParams.set(name, String(args[name]));
    }

    const headers = { Accept: 'application/json', Authorization: `Bearer ${apiKey}` };
    if (args.idempotency_key) headers['Idempotency-Key'] = args.idempotency_key;
    const body = args.body === undefined ? undefined : JSON.stringify(args.body);
    if (body !== undefined) {
      if (Buffer.byteLength(body) > maxBodyBytes) throw new RibbaApiError(413);
      headers['Content-Type'] = 'application/json';
    }

    const timeout = AbortSignal.timeout(timeoutMs);
    let response;
    try {
      response = await fetcher(url, {
        method: operation.method,
        headers,
        body,
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      if (signal?.aborted) throw new Error('De Ribba-aanvraag is geannuleerd.');
      if (timeout.aborted) throw new Error('De Ribba API reageerde niet op tijd.');
      throw new Error('De Ribba API is tijdelijk niet bereikbaar.');
    }

    if (!response.ok) {
      const id = response.headers.get('X-Request-Id');
      const requestId = /^[a-f0-9-]{36}$/i.test(id ?? '') ? id : undefined;
      const after = response.headers.get('Retry-After');
      const retryAfter = /^\d{1,6}$/.test(after ?? '') ? Number(after) : undefined;
      await response.body?.cancel().catch(() => {});
      throw new RibbaApiError(response.status, requestId, retryAfter);
    }
    if (response.status === 204) return { status: response.status };

    try {
      const data = await response.json();
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
      return { status: response.status, data };
    } catch {
      throw new Error('De Ribba API gaf geen leesbaar JSON-object terug.');
    }
  };
}

export function readIdentity(result) {
  const { environment, scopes } = result.data ?? {};
  if (!['live', 'sandbox'].includes(environment) || !Array.isArray(scopes) ||
      !scopes.every(scope => typeof scope === 'string')) {
    throw new Error('De Ribba API gaf geen geldige sleutelrechten terug.');
  }
  return { environment, scopes };
}
