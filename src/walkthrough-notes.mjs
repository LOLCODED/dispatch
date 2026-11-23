import { parseSubject, withoutCommitLine } from './conventional-commit.mjs';
import { splitRemaining } from './remaining.mjs';

const bullet = /^\s*(?:[-*•]|\d+[.)])\s+/;
const heading = /^\s*#{1,6}\s+/;
const implementationHeading = /^(?:summary|what changed|changes?|implementation(?: details)?)[:\s]*$/i;
const laterSection = /^(?:(?:verification|validation|testing|tests?|checks?|next steps?|next (?:dispatch )?action|follow[- ]?up|remaining work|notes for next time)(?:\s*:\s*|$)|(?:all\s+)?(?:\d+\s+)?(?:tests?|checks?)\s+(?:passed|failed|in\b|ran\b)|DISPATCH_[A-Z_]+:)/i;
const handoff = /^(?:(?:next (?:dispatch )?action)\s*:\s*)?(?:open|create|make|submit|push|land|merge|publish)\s+(?:(?:an?|the|this|draft)\s+)*(?:pull request|PR|branch|changes?|fix|result|task)(?:\s+(?:in dispatch|for review))?[.!]?$/i;
const markedText = /\*\*|__/g;

export function shareableText(value) {
  return value.replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1')
    .replace(/\b(?:[a-z][a-z\d+.-]*:\/\/|app:\/)[^\s<>`"')]+/gi, '[address omitted]')
    .replace(/\b(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[^\s<>`"')]*)?/gi, '[address omitted]')
    .replace(/(^|[\s(`'"<>])(?:\/(?:Users|home|private|tmp|var|Volumes|workspace)\/|[A-Za-z]:[\\/]|~\/)[^\s<>`"')]+/g, '$1[path omitted]')
    .replace(/\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, '[contact omitted]')
    .trim();
}

function implementationNotes(before, subject) {
  const source = before.slice(0, 12000).replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gm, '');
  const notes = [];
  for (const block of source.split(/\n\s*\n/)) {
    const lines = [];
    let finished = false;
    for (const line of block.split('\n')) {
      const text = line.trim().replace(heading, '').replace(bullet, '').replace(markedText, '').trim();
      if (laterSection.test(text) || handoff.test(text)) { finished = true; break; }
      if (text && !implementationHeading.test(text)) lines.push({ item: bullet.test(line), text: shareableText(text) });
    }
    if (lines.length) notes.push(lines.every(line => line.item)
      ? { items: lines.slice(0, 6).map(line => line.text.slice(0, 480)) }
      : { text: lines.map(line => line.text).join(' ').slice(0, 800) });
    if (finished || notes.length === 4) break;
  }
  return notes.length || !subject ? notes : [{ text: shareableText(subject.slice(0, 800)) }];
}

export function walkthroughNotes(run) {
  const { before, items } = splitRemaining(withoutCommitLine(run.summary));
  const subject = parseSubject(run.commitSubject).description;
  const followUps = (run.remaining?.resolution ? [] : run.remaining?.items ?? items)
    .map(item => shareableText(item.replace(markedText, ''))).filter(item => item && !handoff.test(item)).slice(0, 6);
  const fileGroups = [run, ...(run.linked ?? []).filter(member => member.revision)].flatMap(member => {
    const paths = (member.changedPaths ?? []).filter(path => typeof path === 'string' && path && !/^(?:[\\/]|[A-Za-z]:|\.\.?(?:[\\/]|$))/.test(path));
    if (!paths.length) return [];
    const tests = new Set(member.flags?.testsChanged ?? []);
    return [{ name: member === run ? 'Primary repository' : shareableText(member.name || 'Linked repository'), count: paths.length,
      files: paths.slice(0, 12).map(path => ({ path, test: tests.has(path) })) }];
  });
  return { notes: implementationNotes(before, subject), followUps, fileGroups };
}
