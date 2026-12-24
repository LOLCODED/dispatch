import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const inScript = text => JSON.stringify(text).replaceAll('</', '<\\/').replaceAll('<!--', '<\\!--');
const tourKit = read('./guide-tour.js').replace("'__MOCK_KIT__'", () => inScript(read('./guide-mock.js'))), style = read('./guide.css');
const escape = text => String(text).replace(/[&<>"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);

const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; base-uri 'none'; form-action 'none'";
export const guidePageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': `sandbox allow-scripts; ${policy}; frame-ancestors 'self'`,
};

// One file that works the same in dispatch, in a new tab and offline on the reader's computer. It can never reach a network.
export function guidePage(html, { title = 'Guide' } = {}) {
  const tour = html.includes('data-tour') ? `<script>${tourKit}</script>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>${escape(title)}</title><style>${style}</style>${tour}</head><body><main>${html}</main></body></html>`;
}

export const stepWords = 160;

export const guideBrief = `First decide who reads it and what they must know or do after it. Then decide what belongs in it: you know the work, there is no template. Put the conclusion first. Show it, do not describe it: a diagram, a before and after, a chart or a working part beats a paragraph. Plain words, short sentences, no filler.
Write html as body content only (markup, optional <style> and <script>). dispatch adds the look, the walkthrough and the PDF. It runs sealed: no network. Give it as html, not as a file in the repository. Write it in English.
Start with <header><p class="kicker">Area</p><h1>The point in one line</h1><p class="lead">One sentence.</p></header>. Then sections with an <h2>. Keep the look: no fonts, page colours or heading styles of your own. It has these, use only what helps:
- <dl class="facts"><div><dt>Who</dt><dd>Admins</dd></div></dl>, table, <ol class="steps"><li><h3>, <aside class="note"> for one thing to know, <details><summary> for extras, <div class="two"> for two things side by side.
- <pre> and <code>. <span class="tag bad">High</span>, also warn, good and plain tag. <div class="pick"><button aria-pressed="true"> for a choice or filter you script yourself.
- <figure> with an inline <svg> you draw, or <img src="shot:SCREENSHOT_ID"> for a screenshot from dispatch_browser_screenshot, or a relative path next to a file you give. Colours: var(--accent), var(--ink), var(--soft), var(--line), var(--tint).
Hide what a choice hides with the hidden attribute: the PDF shows all of it. Put data-layers on an element whose children lie on top of each other on purpose.
Only what is true: check it in the code or by running it. For developers, name the file and line behind each claim, say how it was checked and what was not looked at, and call something fixed only when it is. No secrets, internal addresses or real customer data.

When it shows somebody how to use a screen, let them try it: they know their job, not the code, so explain it like they are five, with no jargon, file names or ticket numbers.
<section data-tour data-height="420"><template>…practice copy…</template><ol class="steps"><li data-target="#export" data-action="click"><h3>Press Export</h3><p>One short line.</p></li></ol></section>
The practice copy rebuilds that screen small: its real labels, colours and layout, taken from the source or a screenshot, made-up data, and a short script so it really responds (the dialog opens, the row appears). It is a document of its own: put its <style> and <script> inside the <template> too. It must fit about 700 pixels wide and 340 on a phone. Set data-height to what its fullest step needs, plus 100 below the lowest target for the marker, so no empty space is left. Each li names what to use with data-target (a CSS selector inside the copy) and data-action: click, type or choose (with data-value), or look (nothing to press). The target may appear only after the step before it. 3 to 6 steps, each at most ${stepWords} characters.
dispatch plays every step itself, puts a picture of each into the PDF and sends the document back to you if a step does not work. So never add step pictures yourself.

Send it with preview: true first and look at the pictures.`;
