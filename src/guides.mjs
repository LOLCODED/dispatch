import { readFile } from 'node:fs/promises';
import { InputError } from './engine.mjs';
import { guideBrief, guidePage } from './guide-page.mjs';
import { pageProblems, PageRefused, runScript } from './page-check.mjs';
import { redact } from './redact.mjs';

export const guideTool = {
  name: 'dispatch_guide', kind: 'guide',
  description: 'Make a document the operator can hand to people or keep: a how-to, handout, one-pager, refactor note, audit or incident report, comparison, release page, or whatever they name. You decide what goes in it. It is a card in the chat that opens over it and downloads as HTML or PDF. It is mostly visual and can hold working parts, such as a practice copy of a screen that the reader is led through. Only when the operator asks, in any words, for something to give, send, show or keep. Not for: a question, review or explanation for the operator, a message to paste, or documentation, help pages and files that belong in the product or repository. A ticket that mentions a guide, or finishing a change, is not a request. If unsure, do the rest and offer a document in one closing sentence. Call with only asked and wants first; it tells you how to write one. To change a document, give its id with new html or edits.',
  inputSchema: { type: 'object', properties: {
    asked: { type: 'string', maxLength: 300, description: 'The operator’s own words that ask for this, copied exactly from their message. dispatch refuses anything they did not write.' },
    wants: { type: 'string', enum: ['explanation', 'document'], description: 'What those words ask for. explanation: the operator wants to understand something themselves (explain to me, walk me through, how does it work). document: something to hand to someone else, or a guide, report, handout or PDF they name.' },
    title: { type: 'string', maxLength: 100 }, label: { type: 'string', maxLength: 30, description: 'What it is, in a word or two for its card: How-to, Refactor note, Security audit.' }, html: { type: 'string' }, path: { type: 'string', maxLength: 1000, description: 'An .html file outside the repository, instead of html.' },
    id: { type: 'string', description: 'The guide to change.' },
    edits: { type: 'array', minItems: 1, maxItems: 30, items: { type: 'object', properties: { find: { type: 'string' }, replace: { type: 'string' } }, required: ['find', 'replace'], additionalProperties: false } },
    preview: { type: 'boolean', description: 'Only you see it, with what is wrong.' },
  }, required: ['asked', 'wants'], additionalProperties: false },
};

export const guideAsk = ' When the operator asks, in any words, for something other people will read, follow or decide from (a how-to, handout, one-pager, write-up, comparison or report), make it with dispatch_guide, not as a repository file or chat text. Not that: anything explained to the operator ("explain to me", "how does it work") or a review they ask for without a write-up, which you answer in chat; code comments, README or in-app help; short messages.';

const plain = text => String(text ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
const explainInChat = 'Nothing was made: the operator wants to understand this themselves. Explain it in your answer. You may offer a document in one closing sentence.';
const notAsked = 'The operator did not write those words, so nothing was made. Copy the part of their message that asks for one. If they did not ask, do not make one: offer it in one closing sentence.';
const shot = /\b(src|poster)\s*=\s*(["'])shot:([a-f0-9-]{36})\2/gi;

export function conversationOf(run, runs) {
  const turns = [run], seen = new Set([run.id]);
  for (let id = run.previousRunId; id && !seen.has(id);) { const turn = runs.find(item => item.id === id); if (!turn) break; turns.push(turn); seen.add(id); id = turn.previousRunId; }
  return turns;
}

// Only what the operator typed counts: their messages and answers, never a ticket, a file or the agent's own words.
export function operatorWrote(turns, quote) {
  const wanted = plain(quote);
  const said = turns.flatMap(turn => [turn.input, ...(turn.shared?.context ?? []).map(item => item.request), ...(turn.interactions ?? []).flatMap(item => Object.values(item.answers ?? {}))]);
  return Boolean(wanted) && said.some(text => ` ${plain(text)} `.includes(` ${wanted} `));
}

export function applyEdits(html, edits) {
  return edits.reduce((text, { find, replace }, index) => {
    const parts = text.split(find);
    if (!find || parts.length !== 2) throw new InputError(`Edit ${index + 1}: “${String(find).slice(0, 60)}” is there ${parts.length - 1} times. Give text that is there once.`);
    return parts.join(replace);
  }, html);
}

export const currentGuides = turns => {
  const latest = new Map();
  for (const artifact of turns.flatMap(turn => turn.artifacts ?? [])) if (artifact.guide && artifact.guide.version > (latest.get(artifact.guide.key)?.guide.version ?? 0)) latest.set(artifact.guide.key, artifact);
  return [...latest.values()].filter(artifact => !artifact.guide.removed);
};

const inspect = async page => JSON.parse((await runScript('print-guide.mjs', JSON.stringify({ page, check: true }), { timeout: 60_000 })).toString());

export class Guides {
  constructor(live, { look = inspect } = {}) { this.live = live; this.look = look; this.refusals = new WeakMap(); this.briefed = new WeakSet(); }
  turns(run) { return conversationOf(run, this.live.engine.runs); }

  async call(run, { asked, wants, title, label, html, path, id, edits, preview }) {
    const turns = this.turns(run);
    if (!operatorWrote(turns, asked)) throw new InputError(notAsked);
    if (wants === 'explanation') return explainInChat;
    const kept = currentGuides(turns);
    const asksHow = html === undefined && path === undefined && !edits, unread = !edits && !this.briefed.has(run);
    if (asksHow || unread) { this.briefed.add(run); return `${asksHow ? '' : 'Not shown yet: read this first, improve the document with it, then send it again.\n\n'}${guideBrief}${kept.length ? `\nDocuments in this chat: ${kept.map(({ guide }) => `${guide.key} “${guide.title}”`).join(', ')}. To change one, give its id with html, or with edits of its text.` : ''}`; }
    const earlier = this.earlier(kept, { id, title, edits }), named = title?.trim() || earlier?.guide.title;
    if (!named) throw new InputError('Give the document a title.');
    const source = await this.source(run, turns, { html, path, edits, earlier }), said = label?.trim() || earlier?.guide.label, guide = { title: redact(named), ...(said && { label: redact(said) }) };
    if (preview === true) return { content: this.report(await this.inspect(run, source, guide)) };
    const pictures = await this.judge(run, source, guide);
    const artifact = await this.live.shown.store(run, { name: `${guide.title}.html`, extension: '.html', size: Buffer.byteLength(source), text: source }, { guide: { ...guide, version: (earlier?.guide.version ?? 0) + 1 } });
    artifact.guide.key = earlier?.guide.key ?? artifact.id;
    this.live.engine.store.saveSoon();
    const text = `The document is a card in the chat (id ${artifact.guide.key}). The operator can click it, open it in a tab and download it as HTML or PDF. Say so in one short sentence and do not repeat what is in it. The pictures show it as they see it: if something reads badly, change it with this id and edits.${run.kind === 'change' ? ' If you changed no files in this turn, end with DISPATCH_ANSWERED on its own line.' : ''}`;
    return { content: [{ type: 'text', text }, ...pictures] };
  }

  earlier(kept, { id, title, edits }) {
    const found = kept.find(({ guide }) => id ? guide.key === id : plain(guide.title) === plain(title));
    if ((id || edits) && !found) throw new InputError('There is no such document in this chat. Give its id, or html for a new one.', 404);
    return found;
  }

  async source(run, turns, { html, path, edits, earlier }) {
    if (edits) html = applyEdits(html ?? await this.read(turns, earlier), edits);
    const withShots = await this.shots(turns, html ?? (await this.live.shown.file(run, { path })).text);
    if (redact(withShots) !== withShots) throw new InputError('The document holds something that looks like a key or token. Take it out.');
    return (await this.live.shown.page(withShots)).text;
  }

  read(turns, artifact) {
    const owner = turns.find(turn => turn.artifacts?.includes(artifact)), file = owner && this.live.browserEvidence.artifact(owner, artifact.id);
    if (!file) throw new InputError('The earlier version is no longer kept. Give the whole html.', 404);
    return readFile(file.path, 'utf8');
  }

  async shots(turns, html) {
    const pictures = new Map();
    for (const [, , , id] of html.matchAll(shot)) {
      const file = turns.map(turn => (turn.artifacts ?? []).some(item => item.id === id) && this.live.browserEvidence.artifact(turn, id)).find(Boolean);
      if (!file?.mimeType.startsWith('image/')) throw new InputError(`There is no screenshot ${id} in this chat.`, 404);
      pictures.set(id, `data:${file.mimeType};base64,${(await readFile(file.path)).toString('base64')}`);
    }
    return html.replace(shot, (_, attribute, quote, id) => `${attribute}=${quote}${pictures.get(id)}${quote}`);
  }

  async inspect(run, source, guide) {
    const looks = await this.look(guidePage(source, guide)).catch(() => null);
    if (!looks) return { checked: false, problems: [], pictures: [] };
    return { checked: true, problems: pageProblems(looks), pictures: looks.flatMap(view => view.shots).map(data => ({ type: 'image', data, mimeType: 'image/jpeg' })) };
  }

  report({ checked, problems, pictures }) {
    const said = !checked ? 'This device has no browser to look at the document with.' : problems.length ? `Only you see this. Fix:\n- ${problems.join('\n- ')}` : 'Only you see this. Nothing is broken. Would its reader get the point from the pictures alone? If any words can go, cut them.';
    return [{ type: 'text', text: `${said}\nThis was a preview: the operator has nothing yet. Call again without preview to give it to them.` }, ...pictures];
  }

  // Twice in a row at most, so a guide never gets stuck.
  async judge(run, source, guide) {
    const refused = this.refusals.get(run) ?? 0, result = refused < 2 ? await this.inspect(run, source, guide) : null;
    if (!result?.problems.length) { this.refusals.delete(run); return result?.pictures ?? []; }
    this.refusals.set(run, refused + 1);
    throw new PageRefused([result]);
  }

  remove(run, key) {
    const versions = this.turns(run).flatMap(turn => turn.artifacts ?? []).filter(artifact => artifact.guide?.key === key);
    if (!versions.length) throw new InputError('That guide is no longer here.', 404);
    const removed = !versions.every(artifact => artifact.guide.removed);
    for (const artifact of versions) artifact.guide = { ...artifact.guide, removed };
    this.live.engine.store.saveSoon();
    return { removed };
  }
}
