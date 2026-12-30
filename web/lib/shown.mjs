export function shownKind({ mimeType = '', extension }) {
  if (extension === '.html') return 'page';
  if (extension === '.md') return 'document';
  const [family] = mimeType.split('/');
  return ['image', 'video', 'audio'].includes(family) ? family : 'code';
}

// About forty lines of code fit in a conversation; more is opened over it.
const readableInChat = 2500;
export const opensOver = artifact => { if (artifact.live) return true; const kind = shownKind(artifact); return kind === 'document' || kind === 'code' && artifact.size > readableInChat; };

export const isShown = artifact => artifact.source === 'shown';

// What a waiting question shows is drawn with the question, so the conversation above leaves it out until it is answered.
export function waitingIds(run) {
  const waiting = (run.interactions ?? []).filter(item => item.status === 'pending').flatMap(item => item.questions ?? []);
  return new Set(waiting.flatMap(question => [...question.shows ?? [], ...(question.options ?? []).map(option => option.showId)]).filter(Boolean));
}

export const artifactsOf = (ids = [], artifacts = []) => ids.map(id => artifacts.find(artifact => artifact.id === id)).filter(Boolean);

// A page answers in words. When they name an option it is chosen, otherwise they become the written answer.
export function answerFrom(text, options = []) {
  const wanted = text.trim().toLowerCase(), option = options.find(({ label }) => label.toLowerCase() === wanted || label.toLowerCase().replace(/\s*\(recommended\)\s*/, '').trim() === wanted);
  return option ? { choice: option.label } : { written: text };
}
