import { hostOrigin } from '../host-access.mjs';
import { InputError } from '../engine.mjs';

const timeoutMs = 20_000, slowestBytesPerMs = 40, tryAgain = new Set([408, 425, 429]);
// Failures from before a connection existed. After any other one the server may have received the request.
const neverConnected = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

// Calls another device. A redirect could carry the device token elsewhere, so none is followed.
export class SyncRemote {
  constructor({ origin, token, profile }, send = fetch) {
    this.origin = hostOrigin(origin).origin;
    this.token = token;
    this.profile = profile;
    this.send = send;
  }
  async call(path, data) {
    const body = data && JSON.stringify(data);
    let response;
    try {
      response = await this.send(`${this.origin}/api/sync/${path}`, {
        method: data ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs + Math.round((body?.length ?? 0) / slowestBytesPerMs)),
        headers: { ...(data && { 'content-type': 'application/json' }), ...(this.token && { authorization: `Bearer ${this.token}` }), ...(this.profile && { 'x-dispatch-profile': this.profile }) }, ...(body && { body }),
      });
    } catch (error) { throw this.unreachable(error); }
    return this.read(response);
  }
  unreachable(error) { return Object.assign(new InputError(`Could not reach ${new URL(this.origin).host}. Check the address and your network.`, 502), { unreachable: true, unclear: true, unsent: neverConnected.has(error?.cause?.code) }); }
  // Only dispatch itself says no in these words. A proxy, a sign-in page or an answer that broke off on the way says nothing about the request.
  async read(response) {
    const result = await response.json().catch(() => null), { status } = response, said = !response.ok && typeof result?.error === 'string';
    if (response.ok && result !== null) return result;
    throw Object.assign(new InputError(said ? result.error : 'That device gave an unexpected reply.', said && [401, 403, 409, 429].includes(status) ? status : 502), { revoked: said && status === 401, unsupported: said && status === 404, refused: said && status < 500 && !tryAgain.has(status), unclear: !said });
  }
  // One request of a page about a chat there, whose answer may keep coming for as long as the page is open.
  async visit(path, options) {
    const headers = { ...options.headers, authorization: `Bearer ${this.token}`, ...(this.profile && { 'x-dispatch-profile': this.profile }) };
    try { return await this.send(`${this.origin}/api/sync/there${path}`, { ...options, headers, redirect: 'error' }); } catch (error) {
      throw this.unreachable(error);
    }
  }
  async post(path, input, signal) { return this.read(await this.visit(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input), signal })); }
  pair(input) { return this.call('pair', input); }
  ask(input) { return this.call('ask', input); }
  asked() { return this.call('asked'); }
  push(records) { return this.call('push', { records }); }
  changes(since, seen, sent) { return this.call(`changes?${new URLSearchParams({ since, ...(seen && { seen }), ...(sent && { sent: sent.seq, sentMark: sent.mark }) })}`); }
  erase() { return this.call('erase', {}); }
}
