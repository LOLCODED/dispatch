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
export function guidePage(html, { title = 'Guide', lang = 'en' } = {}) {
  const tour = html.includes('data-tour') ? `<script>${tourKit}</script>` : '';
  return `<!doctype html><html lang="${escape(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>${escape(title)}</title><style>${style}</style>${tour}</head><body><main>${html}</main></body></html>`;
}

export const stepWords = 160;

export const guideBrief = `A guide is for someone who was not here: they know their job, not the code. Explain it like they are five. Show it, do not describe it: a guide is mostly pictures and a screen to click, with very few words.
Write html as body content only (markup, optional <style> and <script>). dispatch adds the document look, the walkthrough and the PDF. It runs sealed: no network. Give it as html, not as a file in the repository.
Shape, leaving out what does not apply:
<header><p class="kicker">Area</p><h1>What they can do now</h1><p class="lead">One sentence.</p></header>
<section data-tour data-height="420"><template>…practice copy…</template><ol class="steps"><li data-target="#export" data-action="click"><h3>Press Export</h3><p>One short line.</p></li></ol></section>
<aside class="note"><p>One thing worth knowing.</p></aside>
<section><h2>Need help?</h2><details><summary>I cannot see the button</summary><p>Answer.</p></details></section>
Also there: <dl class="facts"><div><dt>Who</dt><dd>Admins</dd></div></dl>, table, and <figure><img src="shot:SCREENSHOT_ID"></figure> for a screenshot you took with dispatch_browser_screenshot (or a relative path next to a file you give).
The practice copy: whenever the thing is used on a screen, rebuild that screen small inside <template>: its real labels, colours and layout, taken from the source or a screenshot, made-up data, and a short script so it really responds (the dialog opens, the row appears). It has its own document: its styles and ids stay inside. It must fit about 700 pixels wide and 340 on a phone. Set data-height to what its fullest step needs, plus 100 below the lowest target for the arrow, so no empty space is left. The reader is led through it: each li names what to use with data-target (a CSS selector inside the copy) and data-action: click, type or choose (with data-value), or look (nothing to press). The target may appear only after the step before it.
dispatch plays every step itself, puts a picture of each into the PDF and sends the guide back to you if a step does not work. So never add step pictures for the PDF yourself.
Words: 3 to 6 steps, each step at most ${stepWords} characters, no jargon, no file names, no ticket numbers, nothing about how it was built. Only what really works in this change: check it. No secrets, internal addresses or real customer data.
Language: the reader's. For another language than English set lang, and data-next, data-back, data-again, data-done and data-note on the data-tour section.
Send it with preview: true first and look at the pictures.`;
