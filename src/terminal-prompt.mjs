const asking = /\[y\/n\]|\(y\/n\)|press enter to (?:confirm|continue)|do you want to (?:proceed|allow)|allow once|esc to cancel.*enter to confirm/i;

export const promptIn = spans => asking.test(spans.slice(-24).map(span => span[2]).join(' ').trim().slice(-300));
