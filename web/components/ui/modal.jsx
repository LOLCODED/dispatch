import { useRef } from 'react';
import { Dialog } from 'radix-ui';
import { X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import './modal.css';

export function Modal({ title, description, size = 'medium', persistent = false, footer, onClose, children }) {
  const returnFocus = useRef(document.activeElement);
  const restore = event => { event.preventDefault(); returnFocus.current?.focus(); };
  const settle = event => { event.preventDefault(); event.currentTarget.focus(); };
  const stay = event => { if (persistent) event.preventDefault(); };
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="modal-overlay"/>
      <Dialog.Content className="modal" data-size={size} onOpenAutoFocus={settle} onCloseAutoFocus={restore} onEscapeKeyDown={stay} onInteractOutside={stay} {...(!description && { 'aria-describedby': undefined })}>
        <header><Dialog.Title>{title}</Dialog.Title><IconButton type="button" size="icon-sm" label="Close" icon={X} onClick={onClose}/></header>
        {description && <Dialog.Description>{description}</Dialog.Description>}
        <div className="modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
