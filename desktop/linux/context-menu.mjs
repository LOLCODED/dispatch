const separator = { type: 'separator' };
const maxSuggestions = 4;

function spelling({ misspelledWord, dictionarySuggestions = [] }, contents) {
  if (!misspelledWord) return [];
  const words = dictionarySuggestions.slice(0, maxSuggestions).map(word => ({ label: word, click: () => contents.replaceMisspelling(word) }));
  return words.length ? words : [{ label: 'No spelling suggestions', enabled: false }];
}

function editing({ isEditable, editFlags = {}, selectionText = '' }, contents, inTerminal) {
  const copy = { label: 'Copy', enabled: Boolean(selectionText.trim()), click: () => contents.copy() };
  const paste = { label: 'Paste', click: () => contents.paste() };
  if (inTerminal) return [copy, paste];
  if (isEditable) return [{ label: 'Cut', enabled: editFlags.canCut === true, click: () => contents.cut() }, { ...copy, enabled: editFlags.canCopy === true }, { ...paste, enabled: editFlags.canPaste !== false }, { label: 'Select all', click: () => contents.selectAll() }];
  return copy.enabled ? [copy] : [];
}

function targets({ linkURL, mediaType, x, y }, contents, copyText) {
  return [
    /^(?:https?|mailto):/.test(linkURL ?? '') && { label: 'Copy link', click: () => copyText(linkURL) },
    mediaType === 'image' && { label: 'Copy image', click: () => contents.copyImageAt(x, y) },
  ].filter(Boolean);
}

export function contextMenuItems(params, contents, { copyText, inTerminal = false }) {
  const groups = [spelling(params, contents), targets(params, contents, copyText), editing(params, contents, inTerminal)].filter(group => group.length);
  return groups.flatMap((group, index) => index ? [separator, ...group] : group);
}
