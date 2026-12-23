import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip } from '@/components/IconButton';
import './split-button.css';

export function SplitButton({ label, icon: Icon, menuLabel, disabled, onClick, children }) {
  return <div className="split-button">
    <Button type="button" disabled={disabled} onClick={onClick}><Icon aria-hidden="true"/>{label}</Button>
    <DropdownMenu>
      <Tooltip label={menuLabel}><DropdownMenuTrigger asChild><Button type="button" size="icon" disabled={disabled} aria-label={menuLabel}><ChevronDown aria-hidden="true"/></Button></DropdownMenuTrigger></Tooltip>
      <DropdownMenuContent align="end" className="split-button-menu">{children}</DropdownMenuContent>
    </DropdownMenu>
  </div>;
}
