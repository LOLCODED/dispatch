import { useState } from 'react';
import { TurnOn } from '@/components/TurnOn';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { OptionList } from '@/components/ui/option-list';
import { useAction } from '@/lib/use-action';
import { api } from '@/lib/workspace';
import { formatBytes } from '../../../src/storage-plan.mjs';

const choice = ({ id, label, bytes, note, blocked }) => ({ id, label, aside: formatBytes(bytes), note: blocked ?? (bytes ? note : 'Nothing to delete'), disabled: Boolean(blocked) || !bytes });

export function FreeSpace({ source, item, onAllowed, onRemoved, onClose }) {
  const { busy, error, perform } = useAction(), [chosen, choose] = useState('');
  const option = item.options.find(({ id }) => id === chosen), { action, label, permitted } = source.remove;
  const remove = () => perform(async () => onRemoved(await api('/api/storage/connectors/remove', { connector: source.id, item: item.id, option: chosen, confirmed: true })));
  return <Modal title={`Free up space from ${item.name}`} persistent={busy} onClose={() => { if (!busy) onClose(); }} footer={<>
    <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
    <Button variant="destructive" disabled={busy || !option || !permitted} onClick={remove}>{busy && option ? 'Deleting…' : option ? `Delete ${formatBytes(option.bytes)}` : 'Delete'}</Button>
  </>}>
    {!permitted && <TurnOn connector={source.id} action={action} label={label} busy={busy} perform={perform} onDone={onAllowed}/>}
    <OptionList label="What to delete" options={item.options.map(choice)} value={chosen} disabled={busy} onChange={choose}/>
    {option && <p role="status">This deletes “{option.label}” of {item.name}, about {formatBytes(option.bytes)}. It cannot be undone.</p>}
    <Problem>{error}</Problem>
  </Modal>;
}
