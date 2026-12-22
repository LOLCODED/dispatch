import { useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { compose, deleteWidget, takeOffHome } from '@/lib/widgets';
import { builtinContent, madeContent } from './WidgetBody';
import { useArrange } from './useArrange';
import { Widget } from './Widget';
import './widgets.css';

function RemoveWidget({ item, onClose }) {
  const [error, setError] = useState('');
  const remove = () => { takeOffHome(item.id); onClose(); };
  const destroy = () => deleteWidget(item.made).then(onClose, failure => setError(failure.message));
  return <Modal size="small" title={`Remove ${item.title}?`} onClose={onClose} description={item.made ? 'It leaves Home but stays saved. Deleting it can’t be undone.' : 'It leaves Home. Ask dispatch to bring it back anytime.'}
    footer={<>{item.made && <Button variant="destructive" className="mr-auto" onClick={destroy}>Delete</Button>}<Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={remove}>Remove</Button></>}>
    <Problem>{error}</Problem>
  </Modal>;
}

export function WidgetGrid({ items, state, view, brief, children }) {
  const { grid, register, lifted, said, arrange, shown } = useArrange(items), [removing, setRemoving] = useState(null);
  const builtin = builtinContent({ state, view, brief }), layoutKey = shown.map(({ id, w, h }) => id + w + h).join();
  return <div className="widgets">
    <div ref={grid} className="widget-grid" data-arranging={Boolean(lifted) || undefined}>
      <AnimatePresence initial={false} mode="popLayout">{shown.map(item => {
        const { note, body } = item.made ? madeContent(item.made) : builtin[item.id];
        return <Widget key={item.id} ref={register(item.id)} item={item} note={note} layoutKey={layoutKey} lifted={lifted === item.id} arrange={arrange} onRemove={() => setRemoving(item)}>{body}</Widget>;
      })}</AnimatePresence>
    </div>
    <div className="widgets-foot"><Button type="button" size="sm" variant="ghost" onClick={() => compose('Make a widget that shows ')}><Plus/>New widget</Button>{children}</div>
    <p id="widget-keys" className="sr-only">Arrow keys move this widget, Shift with arrow keys resizes it, and Delete removes it.</p>
    <p className="sr-only" aria-live="polite">{said}</p>
    {removing && <RemoveWidget item={removing} onClose={() => setRemoving(null)}/>}
  </div>;
}
