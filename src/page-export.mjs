import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InputError } from './engine.mjs';
import { guideFileName } from './guide-files.mjs';
import { guidePage } from './guide-page.mjs';
import { conversationOf, currentGuides } from './guides.mjs';
import { standalonePage } from './shown-page.mjs';

const titleOf = artifact => artifact.guide?.title ?? (artifact.caption || artifact.name);
const isPage = artifact => artifact.source === 'shown' && artifact.extension === '.html' && !artifact.guide && !artifact.panel;

export function pagesOf(turns) {
  const pages = turns.flatMap(turn => (turn.artifacts ?? []).filter(isPage).reverse());
  return [...pages, ...currentGuides(turns)].map(artifact => ({ artifact, title: titleOf(artifact), turn: turns.find(turn => turn.artifacts?.includes(artifact)) }));
}

// Writes a page of this chat as one file that needs nothing from dispatch, for a tool that publishes or sends it.
export async function savePage({ engine, browserEvidence }, run, wanted) {
  const pages = pagesOf(conversationOf(run, engine.runs)), name = wanted.trim().toLowerCase();
  const page = pages.find(({ title }) => title.toLowerCase() === name);
  if (!page) throw new InputError(pages.length ? `No page here has that title. Pages: ${pages.map(({ title }) => `“${title}”`).join(', ')}.` : 'This chat has not shown a page yet.', 404);
  const { artifact, title, turn } = page, kept = browserEvidence.artifact(turn, artifact.id);
  if (!kept) throw new InputError(`“${title}” is no longer kept. Make it again.`, 404);
  const html = await readFile(kept.path, 'utf8'), path = join(await mkdtemp(join(tmpdir(), 'dispatch-page-')), `${guideFileName(title)}.html`);
  await writeFile(path, artifact.guide ? guidePage(html, artifact.guide) : standalonePage(html, title), { mode: 0o600 });
  return `Saved as ${path}: one complete HTML file, in light and dark. Publish it as it is.`;
}
