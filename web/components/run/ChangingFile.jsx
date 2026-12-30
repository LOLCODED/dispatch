import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Redo2, Undo2 } from 'lucide-react';
import { AskAbout } from '@/components/run/AskAbout';
import { OpenedCover } from '@/components/run/OpenedCover';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { Popover, PopoverAnchor } from '@/components/ui/popover';
import { SkeletonLines } from '@/components/ui/skeleton';
import { changedCount, changeStatus, spotMessage } from '@/lib/changing.mjs';
import { useAction } from '@/lib/use-action';
import { useChangingFile } from '@/lib/use-changing-file';
import { api } from '@/lib/workspace';
import './changing-file.css';

const ideas = ['Put this back', 'Why this?'];

function Spot({ spot, picked, onPick, className, children }) {
  const chosen = picked?.key === spot.key, part = <Button type="button" variant="ghost" className={className} aria-label={`${spot.where}: ${spot.text || 'empty'}`} data-picked={chosen || undefined} onClick={() => onPick(spot)}>{children}</Button>;
  return chosen ? <PopoverAnchor asChild>{part}</PopoverAnchor> : part;
}

function Cell({ sheet, row, cell, marks, fresh, ...pick }) {
  const key = `${sheet.name}!${cell.at}`, where = `${cell.at}${sheet.name ? ` on ${sheet.name}` : ''}`, changed = marks && cell.was !== undefined;
  const words = <>{changed && <del>{cell.was || 'empty'}</del>}<span>{cell.text}</span></>;
  return <td data-changed={changed || undefined} data-fresh={fresh.has(key) || undefined} data-number={/^-?[\d.,]+%?$/.test(cell.text) || undefined}>
    {row.type === 'removed' || !cell.text && !changed ? words : <Spot {...pick} spot={{ key, where, text: cell.text }} className="sheet-cell">{words}</Spot>}
  </td>;
}

function Sheet({ sheet, marks, ...more }) {
  const rows = marks ? sheet.rows : sheet.rows.filter(row => row.type !== 'removed');
  return <div className="sheet" tabIndex={0} role="region" aria-label={sheet.name || 'Table'}><table>
    <thead><tr><th aria-label="Row"/>{sheet.columns.map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={`${row.type === 'removed'}${row.number}`} data-row={marks ? row.type : undefined}>
      <th scope="row">{row.number}</th>{sheet.columns.map((name, index) => row.cells[index] ? <Cell key={name} sheet={sheet} row={row} cell={row.cells[index]} marks={marks} {...more}/> : <td key={name}/>)}
    </tr>)}</tbody>
  </table>{sheet.cut && <p className="changing-cut">The first {sheet.rows.length} rows. The file has more.</p>}</div>;
}

function Workbook({ sheets, ...more }) {
  const [chosen, choose] = useState(null), sheet = sheets.find(item => item.name === chosen) ?? sheets.find(item => item.changes) ?? sheets[0];
  return <div className="changing-sheets">
    {sheets.length > 1 && <div className="sheet-names" role="group" aria-label="Sheets">{sheets.map(item => <Button key={item.name} type="button" size="sm" variant={item === sheet ? 'secondary' : 'ghost'} aria-pressed={item === sheet} onClick={() => choose(item.name)}>{item.name}{item.gone ? ' (removed)' : item.changes ? ` · ${item.changes}` : ''}</Button>)}</div>}
    <Sheet key={sheet.name} sheet={sheet} {...more}/>
  </div>;
}

function TextLines({ lines, cut, marks, fresh, ...pick }) {
  return <div className="changing-text" tabIndex={0} role="region" aria-label="Text">
    {lines.filter(line => marks || line.type !== 'removed').map(line => { const key = `${line.type}${line.number}`; return <div key={key} className="changing-line" data-row={marks ? line.type : undefined} data-fresh={line.type === 'added' && fresh.has(line.text) || undefined}>
      <i aria-hidden="true">{line.type === 'removed' ? '−' : line.number}</i>{line.type === 'removed' ? <del>{line.text}</del> : line.text.trim() ? <Spot {...pick} spot={{ key, where: `line ${line.number}`, text: line.text.trim() }}>{line.text}</Spot> : <span/>}
    </div>; })}
    {cut && <p className="changing-cut">The first {lines.length} lines. The file has more.</p>}
  </div>;
}

function Notes({ view, notes }) {
  return <aside className="changing-notes" aria-label="Changes">
    <h2>{view.undone ? 'Changes undone' : view.changes ? `${changedCount(view)}` : 'No changes yet'}</h2>
    <p>Press a {view.sheets ? 'cell' : 'line'} to say something about it.</p>
    {notes.map((note, index) => <div key={index} className="changing-note"><small>You, on {note.where}</small><p>{note.words}</p>{index === notes.length - 1 && <small>{view.working ? 'The agent is on it' : 'The answer is in the chat'}</small>}</div>)}
  </aside>;
}

function ChangingActions({ view, marks, onMarks, onAct, busy }) {
  if (!view || view.gone) return null;
  const Mark = marks ? EyeOff : Eye, Turn = view.undone ? Redo2 : Undo2;
  return <>
    {view.changes > 0 && <Button type="button" size="sm" variant="ghost" onClick={onMarks}><Mark aria-hidden="true"/>{marks ? 'Hide the changes' : 'Show the changes'}</Button>}
    {(view.undone || view.changes > 0) && <Button type="button" size="sm" variant="outline" disabled={busy || view.working} title={view.working ? 'Once the agent is done' : undefined} onClick={onAct}><Turn aria-hidden="true"/>{view.undone ? 'Put back' : 'Undo all'}</Button>}
  </>;
}

function useFirstChange(desk, ready) {
  useEffect(() => { if (ready) desk.current?.querySelector('[data-changed], [data-row=added], [data-row=removed], [data-row=changed]')?.scrollIntoView({ block: 'center' }); }, [desk, ready]);
}

export function ChangingFile({ runId, artifact, onSay, ...cover }) {
  const { view, fresh, error, take } = useChangingFile(runId, artifact.id), { busy, error: failed, perform } = useAction();
  const [marks, setMarks] = useState(true), [picked, onPick] = useState(null), [notes, setNotes] = useState([]), desk = useRef(null);
  const act = () => perform(async () => take(await api(`/api/runs/${runId}/files/${artifact.id}`, { action: view.undone ? 'redo' : 'undo' })));
  const say = async words => { if (await onSay(spotMessage(words, picked, artifact.name))) setNotes([...notes, { where: picked.where, words }]); else cover.onBack(); };
  const shown = view && !view.gone, look = { marks, fresh, picked, onPick: onSay ? onPick : () => {} };
  useFirstChange(desk, Boolean(shown));
  return <OpenedCover {...cover} title={artifact.name} status={view && <span className="changing-status" role="status"><i data-working={view.working || undefined}/>{view.working ? 'The agent is changing it' : view.gone ? changeStatus(view) : 'Saved'}</span>}
    actions={<ChangingActions view={view} marks={marks} onMarks={() => setMarks(!marks)} onAct={act} busy={busy}/>}>
    <Problem>{failed || error}</Problem>
    {!view && !error && <SkeletonLines label="Opening the file" lines={10}/>}
    {view?.gone && <p className="changing-cut">This file was moved or removed.</p>}
    {shown && <Popover open={Boolean(picked)} onOpenChange={open => { if (!open) onPick(null); }}>
      <div ref={desk} className="changing-desk">
        {view.sheets ? <Workbook sheets={view.sheets} {...look}/> : <TextLines lines={view.lines} cut={view.cut} {...look}/>}
        <Notes view={view} notes={notes}/>
      </div>
      {picked && <AskAbout name={picked.where} ideas={ideas} onSay={say} onDone={() => onPick(null)}/>}
    </Popover>}
  </OpenedCover>;
}
