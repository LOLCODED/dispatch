// Only direct requests get a live preview. Questions about how moves work stay in Chat.
export function isTicketMove(text) {
  if (typeof text !== 'string' || text.length > 12000) return false;
  const line = text.trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/^(?:please )?(?:(?:can|could|would|will) (?:you|we) )?(?:please )?/, '');
  if (!/\b(?:tickets?|work[ -]?items?|sprints?|iterations?)\b/.test(line) ||
      /^(?:how|why|explain|document|implement|fix|write|build|add|create)\b/.test(line)) return false;
  const request = /(?:^|, |; | and | then )(?:please )?move (.+)/.exec(line);
  if (!request) return false;
  const [subject, destination] = request[1].split(/ (?:to|into|onto) /, 2);
  if (!destination || /\b(?:buttons?|links?|files?|folders?|panels?|tabs?|columns?|code|fields?|tests?|labels?)\b/.test(subject)) return false;
  return /\b(?:tickets?|work[ -]?items?)\b/.test(subject) ||
    /\b(?:sprint|iteration|backlog)\b/.test(destination) ||
    /\b(?:tickets?|work[ -]?items?)\b/.test(line.slice(0, request.index)) && /^(?:it|them|these|those)\b/.test(subject);
}

