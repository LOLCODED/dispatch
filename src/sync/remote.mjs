import { hostOrigin } from '../host-access.mjs';
import { InputError } from '../engine.mjs';

const timeoutMs = 20_000;
// Failures from before a connection existed. After any other one the server may have received the request.
const neverConnected = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

// Calls a server's sync address. A redirect could carry the device token elsewhere, so none is followed.
export class SyncRemote {
  constructor({ origin, token }, send = fetch) {
    this.origin = hostOrigin(origin).origin;
    this.token = token;
    this.send = send;
  }
  async call(path, data) {
    let response;
    try {
      response = await this.send(`${this.origin}/api/sync/${path}`, {
        method: data ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
        headers: { ...(data && { 'content-type': 'application/json' }), ...(this.token && { authorization: `Bearer ${this.token}` }) }, ...(data && { body: JSON.stringify(data) }),
      });
    } catch (error) { throw Object.assign(new InputError('Could not reach the server. Check the address and your network.', 502), { unsent: neverConnected.has(error?.cause?.code) }); }
    const result = await response.json().catch(() => null);
    if (response.ok && result) return result;
    throw Object.assign(new InputError(result?.error ?? 'The server gave an unexpected reply.', [401, 403, 409, 429].includes(response.status) ? response.status : 502), { revoked: response.status === 401, unsupported: response.status === 404, refused: response.status < 500 });
  }
  pair(input) { return this.call('pair', input); }
  ask(input) { return this.call('ask', input); }
  asked() { return this.call('asked'); }
  push(records) { return this.call('push', { records }); }
  changes(since, version = 1) { return this.call(`changes?since=${since}${version > 1 ? `&version=${version}` : ''}`); }
  erase() { return this.call('erase', {}); }
  leave(access) { return this.call('leave', { access }); }
}
