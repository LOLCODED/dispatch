const green = '#9fd66b', orange = '#e08a63', grey = '#8b918a', blue = '#86b1f0';
const columns = 92;

// One line is a list of [text, colour, bold], the way a terminal would have drawn it.
function frame(lines, rows) {
  const spans = lines.flatMap((line, row) => {
    let column = 0;
    return line.map(([text, colour = null, bold = false]) => { const span = [row, column, text, colour, null, bold, false, false, false, false]; column += text.length; return span; });
  });
  return { spans, cursor: [lines.length - 1, lines.at(-1).reduce((sum, [text]) => sum + text.length, 0)], hidden: false, scroll: 0, rows, cols: columns };
}

const blank = [['']];
export const terminalFrames = {
  c1: frame([
    [['> ', grey], ['why does the queue skip a song after a pause?']], blank,
    [['● ', orange], ['Reading the player before I answer.']], blank,
    [['● ', green], ['Read', null, true], ['(src/queue.js)']], [['  ⎿  148 lines', grey]], blank,
    [['● ', green], ['Search', null, true], ['("onended", src)']], [['  ⎿  3 matches in 2 files', grey]], blank,
    [['● ', orange], ['Found it. Resuming calls ', null], ['next()', blue], [' while the old song is still']], [['  ending, so the queue moves twice.']], blank,
    [['  I can guard it with the song id, and add a test that pauses']], [['  in the last second. Shall I?']], blank,
    [['> ', grey], ['yes, and keep the crossfade']],
  ], 40),
  c2: frame([
    [['› ', grey], ['review the cover cache for races']], blank,
    [['• ', blue], ['Two requests for one cover can both miss the cache.']], [['  Keep the pending promise in the map and share it.']], blank,
    [['  src/covers.js:31', blue]],
  ], 18),
  c3: frame([
    [['player ', green, true], ['$ '], ['npm test -- --watch']], blank,
    [['✔ ', green], ['plays the next song when one ends']], [['✔ ', green], ['keeps its place after a pause']], [['✔ ', green], ['shuffles without repeating']], [['✔ ', green], ['resumes on another device']], blank,
    [['4 passed', green, true], ['  waiting for changes', grey]],
  ], 18),
  c4: frame([blank], 40),
};
