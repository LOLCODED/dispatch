const screen = `<style>body{background:#f5f7fa;color:#1d2733}nav{display:flex;gap:18px;align-items:center;padding:12px 18px;background:#17324d;color:#fff}nav b{margin-right:auto}main{padding:16px 18px}.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}h1{margin:0 auto 0 0;font-size:20px}select,button{padding:8px 14px;border:1px solid #c3ceda;border-radius:6px;background:#fff;color:inherit;font:inherit}.main{background:#1769aa;border-color:#1769aa;color:#fff;font-weight:600}table{width:100%;border-collapse:collapse;background:#fff}td,th{padding:10px;border-bottom:1px solid #e1e7ed;text-align:left}dialog{width:min(340px,90%);padding:20px;border:0;border-radius:10px;box-shadow:0 10px 40px #0004}dialog h2{margin:0 0 12px;font-size:18px}label{display:block;margin:10px 0}.saved{position:fixed;right:14px;bottom:14px;padding:12px 16px;border-radius:8px;background:#1d6b35;color:#fff}</style>
<nav><b>Northwind</b><span>Orders</span><span>Reports</span></nav><main><div class="bar"><h1>Orders</h1><select id="status" aria-label="Status"><option>All</option><option>Shipped</option><option>Pending</option></select><button class="main" id="export">Export</button></div><table><thead><tr><th>Order</th><th>Customer</th><th>Status</th></tr></thead><tbody id="rows"></tbody></table></main>
<dialog><h2 id="count"></h2><label><input type="radio" name="kind" checked> Excel</label><label><input type="radio" name="kind"> CSV</label><button class="main" id="download">Download</button></dialog>
<script>const orders=[[10482,'Harbour Foods','Shipped'],[10481,'Cedar & Pine','Pending'],[10480,'Bluewater Supply','Shipped'],[10479,'Maple Street Market','Shipped']],pick=id=>document.getElementById(id),box=document.querySelector('dialog');
const shown=()=>orders.filter(order=>pick('status').value==='All'||order[2]===pick('status').value);
const draw=()=>pick('rows').replaceChildren(...shown().map(order=>{const row=document.createElement('tr');order.forEach(text=>{const cell=document.createElement('td');cell.textContent=text;row.append(cell)});return row}));
pick('status').onchange=draw;pick('export').onclick=()=>{pick('count').textContent='Export '+shown().length+' orders';box.showModal()};pick('download').onclick=()=>{box.close();const note=document.createElement('div');note.className='saved';note.textContent='orders.xlsx saved';document.body.append(note)};draw()</script>`;

export const guideHtml = `<header><p class="kicker">Orders</p><h1>Export your orders</h1><p class="lead">Get any list of orders as a file. Try it here first.</p></header>
<section data-tour data-height="400"><template>${screen}</template><ol class="steps">
<li data-target="#status" data-action="choose" data-value="Shipped"><h3>Pick which orders</h3><p>Choose Shipped.</p></li>
<li data-target="#export" data-action="click"><h3>Press Export</h3><p>It takes exactly what the list shows.</p></li>
<li data-target="#download" data-action="click"><h3>Press Download</h3><p>The file lands in your Downloads folder.</p></li></ol></section>
<aside class="note"><p><b>Good to know:</b> one file holds up to 10,000 orders.</p></aside>
<section><h2>Need help?</h2><details><summary>I cannot see Export</summary><p>Ask an admin to make you a Sales lead.</p></details></section>`;

// A scripted agent that makes the guide it was asked for, then changes it when asked to.
export async function writeGuide({ prompt, tools }) {
  const again = prompt.includes('Make the guide say Save');
  const call = async args => { const result = await tools.call('dispatch_guide', { wants: 'document', asked: again ? 'make the guide say save' : 'write a guide', ...args }); if (result.isError) throw new Error(result.content[0].text); return result.content[0].text; };
  if (prompt.includes('and the plan')) await tools.call('dispatch_show', { items: [{ caption: 'Rollout plan', markdown: `# Rollout plan\n\n${Array.from({ length: 30 }, (_, week) => `## Week ${week + 1}\n\n- Move **ten** customers\n`).join('\n')}` }] });
  const brief = await call({});
  if (again) return call({ id: /([a-f0-9-]{36}) “Export/.exec(brief)[1], edits: [{ find: '<h3>Press Download</h3>', replace: '<h3>Press Download to save</h3>' }], preview: true }).then(() => call({ id: /([a-f0-9-]{36}) “Export/.exec(brief)[1], edits: [{ find: '<h3>Press Download</h3>', replace: '<h3>Press Download to save</h3>' }] }));
  await call({ title: 'Export your orders', html: guideHtml, preview: true });
  return call({ title: 'Export your orders', html: guideHtml });
}
