import { hostOrigin } from '../host-access.mjs';
import { InputError } from '../engine.mjs';

const timeoutMs = 20_000;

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
    } catch { throw new InputError('Could not reach the server. Check the address and your network.', 502); }
    const result = await response.json().catch(() => null);
    if (response.ok && result) return result;
    throw Object.assign(new InputError(result?.error ?? 'The server gave an unexpected reply.', response.status === 401 ? 401 : 502), { revoked: response.status === 401 });
  }
  pair(input) { return this.call('pair', input); }
  push(records) { return this.call('push', { records }); }
  changes(since) { return this.call(`changes?since=${since}`); }
  erase() { return this.call('erase', {}); }
  leave() { return this.call('leave', {}); }
}
