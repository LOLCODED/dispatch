import { Pencil, X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';

export const WidgetTools = ({ onEdit, onRemove }) => <div className="widget-tools">
  {onEdit && <IconButton type="button" size="icon-xs" label="Edit in chat" icon={Pencil} onClick={onEdit}/>}
  <IconButton type="button" size="icon-xs" label="Remove" icon={X} onClick={onRemove}/>
</div>;
