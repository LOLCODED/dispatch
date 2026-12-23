import { Popover as Primitive } from 'radix-ui';
import { cn } from '@/lib/utils';

export const Popover = Primitive.Root;
export const PopoverTrigger = Primitive.Trigger;
export const PopoverAnchor = Primitive.Anchor;

export function PopoverContent({ className, sideOffset = 6, ...props }) {
  return <Primitive.Portal><Primitive.Content align="start" sideOffset={sideOffset} collisionPadding={12} className={cn('menu-popup', className)} {...props}/></Primitive.Portal>;
}
