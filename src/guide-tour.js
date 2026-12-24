// Runs inside a guide: puts the practice copy of a screen above its steps and walks the reader through them.
(() => {
  const mockKit = '__MOCK_KIT__', tours = [];
  const make = (tag, className, parent, text) => { const node = document.createElement(tag); node.className = className; if (text) node.textContent = text; parent?.append(node); return node; };

  class Tour {
    constructor(section) {
      const note = 'Practice copy. Nothing here is real.', { height = 420 } = section.dataset;
      this.section = section; this.at = 0; this.waiting = null;
      this.source = section.querySelector('template').innerHTML;
      // Agents often style the copy from outside it, where its own document cannot see the rules.
      if (!/<style/i.test(this.source)) this.source = [...document.body.querySelectorAll('style')].map(node => node.outerHTML).join('') + this.source;
      this.items = [...section.querySelectorAll('ol>li')];
      this.steps = this.items.map((item, index) => { const { target, action = target ? 'click' : 'look', value } = item.dataset; return { target, action, value, say: item.querySelector('h3')?.textContent.trim().slice(0, 60) ?? '', number: index + 1 }; });
      this.stage = make('div', 'stage'); section.querySelector('ol').before(this.stage);
      this.frame = make('iframe', '', this.stage); this.frame.title = note; this.frame.setAttribute('sandbox', 'allow-scripts'); this.frame.style.height = `${height}px`;
      const bar = make('div', 'stage-bar', this.stage);
      this.dots = make('span', 'dots', bar); this.dots.setAttribute('aria-hidden', 'true'); this.items.forEach(() => make('i', '', this.dots));
      make('small', '', bar, note);
      this.back = this.button(bar, 'Back', '', () => this.go(this.at - 1)); this.next = this.button(bar, 'Next', 'next', () => this.forward());
      this.done = make('p', 'tour-done', section, '✓ Done'); this.done.hidden = true;
      this.items.forEach((item, index) => item.querySelector('h3')?.addEventListener('click', () => this.go(index)));
      section.classList.add('is-live');
    }
    button(parent, text, className, press) { const node = make('button', className, parent, text); node.type = 'button'; node.onclick = press; return node; }
    // Going back or jumping starts the copy afresh and does the earlier steps again, so it always matches the step.
    go(index) {
      this.at = Math.max(0, Math.min(index, this.steps.length - 1));
      this.run = { before: this.steps.slice(0, this.at), step: this.steps[this.at] };
      const answer = new Promise(resolve => { this.waiting = resolve; });
      this.frame.srcdoc = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>*{box-sizing:border-box}body{margin:0;font:14px system-ui,sans-serif}</style><script>${mockKit}<\/script><body>${this.source}</body></html>`;
      this.draw(false); return answer;
    }
    forward() { if (this.finished) this.go(0); else this.tell({ type: 'do' }); }
    tell(message) { this.frame.contentWindow.postMessage(message, '*'); }
    hear({ type, problem }) {
      if (type === 'ready') this.tell({ type: 'run', ...this.run });
      if (type === 'shown') { this.waiting?.(problem ?? null); this.waiting = null; }
      if (type === 'done') this.at + 1 < this.steps.length ? this.advance() : this.end();
    }
    advance() { this.at += 1; this.draw(false); this.tell({ type: 'run', before: [], step: this.steps[this.at] }); }
    end() { this.draw(true); this.tell({ type: 'free' }); }
    draw(finished) {
      this.finished = finished; this.done.hidden = !finished;
      [this.items, [...this.dots.children]].forEach(list => list.forEach((node, index) => { node.classList.toggle('on', !finished && index === this.at); node.classList.toggle('past', finished || index < this.at); }));
      this.items.forEach((item, index) => !finished && index === this.at ? item.setAttribute('aria-current', 'step') : item.removeAttribute('aria-current'));
      this.back.disabled = this.at === 0 && !finished; this.next.textContent = finished ? 'Again' : 'Next';
    }
  }

  addEventListener('message', ({ source, data }) => { if (data?.dispatch === 'mock') tours.find(tour => tour.frame.contentWindow === source)?.hear(data); });
  addEventListener('DOMContentLoaded', () => { for (const section of document.querySelectorAll('[data-tour]')) if (section.querySelector('template') && section.querySelector('ol>li')) { const tour = new Tour(section); tours.push(tour); tour.go(0); } });
  addEventListener('beforeprint', () => document.querySelectorAll('details').forEach(node => { node.open = true; }));
  window.guideTours = tours;
})();
