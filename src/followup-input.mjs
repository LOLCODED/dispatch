const midTurnBrief = 'The operator sent this while you were working, so your last turn was cut off before it finished. It adds to that work and does not replace it: take it into account, then finish what was still open. Drop earlier work only where this message contradicts it or tells you to stop.';

export const followupBlock = ({ input, midTurn }) => `FOLLOW-UP:\n${midTurn ? `(${midTurnBrief})\n\n` : ''}${input}`;
