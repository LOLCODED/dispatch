import { CircleAlert, CircleCheck, CircleHelp, Info, Lightbulb, TriangleAlert, X } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import './notice.css';

export const noticeKinds = {
  decision: { icon: CircleHelp, role: 'status', primary: 'default' },
  problem: { icon: CircleAlert, role: 'alert', primary: 'outline' },
  caution: { icon: TriangleAlert, role: 'status', primary: 'outline' },
  result: { icon: CircleCheck, role: 'status', primary: 'default' },
  suggestion: { icon: Lightbulb, role: 'status', primary: 'secondary' },
  note: { icon: Info, role: 'status', primary: 'ghost' },
};

export function NoticeAction({ kind, secondary = false, ...props }) {
  return <Button type="button" size="sm" variant={secondary ? 'ghost' : noticeKinds[kind].primary} {...props}/>;
}

export function Notice({ kind, title, children, actions, onDismiss, dismissLabel = 'Dismiss', placement = 'inline', as: Element = 'section', className, ...props }) {
  const { icon: Icon, role } = noticeKinds[kind];
  return <Element className={cn('notice', className)} data-kind={kind} data-placement={placement} {...(Element === 'section' && { role })} {...props}>
    <Icon className="notice-icon" aria-hidden="true"/>
    <div className="notice-body">{title && <strong>{title}</strong>}{children && <div className="notice-detail">{children}</div>}</div>
    {(actions || onDismiss) && <div className="notice-actions">{actions}{onDismiss && <IconButton type="button" size="icon-sm" label={dismissLabel} icon={X} onClick={onDismiss}/>}</div>}
  </Element>;
}

export const NoticeProgress = ({ label, percent }) => <span className="notice-progress">{label}{percent !== null && ` · ${percent}%`}<progress max={100} aria-label={label} {...(percent !== null && { value: percent })}/></span>;

export const Problem = ({ children, ...props }) => children ? <Notice kind="problem" {...props}>{children}</Notice> : null;
