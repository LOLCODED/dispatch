import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
function png(width, height, [r, g, b]) {
  const head = Buffer.alloc(13), rows = Buffer.alloc((width * 3 + 1) * height);
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set([r, g, b].map(value => Math.max(0, value - Math.floor(y / 3))), y * (width * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const tuner = `<style>canvas{display:block;width:100%;height:180px;border-radius:8px;background:var(--secondary)}label{display:flex;gap:12px;align-items:center;margin:12px 0}input{flex:1;accent-color:var(--primary)}</style>
<canvas id="c" width="680" height="180"></canvas>
<label>Jump height<input id="jump" type="range" min="4" max="14" value="9"><b id="value">9</b></label>
<button class="primary" id="use">Use this jump</button>
<script>const c=document.getElementById('c'),g=c.getContext('2d'),jump=document.getElementById('jump');let y=0,v=0,x=0;const colour=name=>getComputedStyle(document.documentElement).getPropertyValue(name);
jump.oninput=()=>value.textContent=jump.value;use.onclick=()=>dispatch.answer('Jump height '+jump.value);
(function tick(){x=(x+3)%720;if(y<=0){y=0;v=+jump.value}y+=v;v-=.6;g.clearRect(0,0,680,180);g.fillStyle=colour('--border');g.fillRect(0,160,680,2);g.fillStyle=colour('--primary');g.fillRect(x-20,140-y,20,20);requestAnimationFrame(tick)})();</script>`;

const board = `<div id="palette"><button data-name="Badge">Badge</button></div>
<div id="hud" style="position:relative"><div data-fixed style="position:absolute;inset:0;background:var(--secondary)"></div>
<div data-name="Coins" style="position:absolute;left:100px;top:100px;width:200px;height:100px;color:var(--primary-foreground);background:var(--primary)">Coins</div>
<div data-name="Health" style="position:absolute;left:600px;top:100px;width:200px;height:100px;color:var(--primary-foreground);background:var(--primary)">Health</div></div>
<button class="primary" id="use">Use this layout</button><script>const hud=dispatch.board('#hud',{width:1200,height:600,grid:10,palette:'#palette'});use.onclick=()=>hud.answer()</script>`;

// A scripted agent that shows its work: code, a page to play with, and a question with a picture on each answer.
export async function showWork({ workspace, tools, onQuestion }) {
  writeFileSync(join(workspace, 'warm.png'), png(480, 270, [214, 120, 72])); writeFileSync(join(workspace, 'cool.png'), png(480, 270, [84, 140, 204]));
  writeFileSync(join(workspace, 'jump.mjs'), 'const gravity = 0.6;\n\nexport function jump(player, height) {\n  if (!player.grounded) return;\n  player.velocity = height;\n}\n');
  const result = await tools.call('dispatch_show', { items: [{ path: 'jump.mjs', lines: '3-6', caption: 'Where the jump is decided' }] });
  if (result.isError) throw new Error(result.content[0].text);
  await tools.call('dispatch_show', { preview: true, items: [{ html: board }, { html: tuner }] });
  await onQuestion([
    { id: 'look', question: 'Which look should the whole game use?', options: [{ label: 'Warm canyon (Recommended)', description: 'Painted rock in one palette.', show: 'warm.png' }, { label: 'Cool canyon', description: 'More detail, less contrast.', show: 'cool.png' }] },
    { id: 'hud', question: 'Where should these go?', show: [{ html: board, caption: 'Drag them where you want them' }], options: [] },
    { id: 'jump', question: 'How high should the jump be?', show: [{ html: tuner, caption: 'Move the slider until it feels right' }], options: [] },
  ]);
}
