import { closeSync, openSync, readSync, writeSync } from 'node:fs';

const longest = 256;

// With `curl … | sh` the input is the script itself, so a person is asked through the terminal. Without one, nobody can say yes.
// Nothing else happens while it waits, and a plain read leaves the terminal as it was for the next question or for sudo.
export function ask(question) {
  let terminal;
  try { terminal = openSync('/dev/tty', 'r+'); } catch { return false; }
  try {
    writeSync(terminal, `${question} [y/N] `);
    const answer = Buffer.alloc(longest);
    return /^y(es)?$/i.test(answer.toString('utf8', 0, readSync(terminal, answer)).trim());
  } finally { closeSync(terminal); }
}
