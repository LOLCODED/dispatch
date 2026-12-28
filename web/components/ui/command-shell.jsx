import { Check, Copy, FilePenLine, Monitor, Server, SquareTerminal, Wrench } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { useHere } from '@/lib/devices';
import { useCopied } from '@/lib/use-copied';
import './command-shell.css';

// The one look of a command a person can run: where it runs, the command, what it said, and what to do next.
export function CommandShell({ command, typed = command, place, children, footer, ...props }) {
  const [copied, copy] = useCopied(), here = useHere(), Place = place || here.staysOn ? Server : Monitor;
  return <section className="command-shell" {...props}>
    <header><Place aria-hidden="true"/><span>{place ?? here.name}</span>{copied && <small role="status">Copied</small>}<IconButton type="button" size="icon-sm" label="Copy command" icon={copied ? Check : Copy} onClick={() => copy(command)}/></header>
    <div className="command-well"><CommandLine command={command} typed={typed}/>{children}</div>
    {footer && <footer>{footer}</footer>}
  </section>;
}

const approvalIcons = { command: SquareTerminal, edit: FilePenLine, tool: Wrench };
// The same look for a step that waits for a yes: what it is, what it holds, and the answers.
export function ApprovalShell({ kind, title, children, footer }) {
  const Icon = approvalIcons[kind];
  return <section className="command-shell" aria-label={title}>
    <header className="approval-title"><Icon aria-hidden="true"/><span title={title}>{title}</span></header>
    {children && <div className="command-well">{children}</div>}
    <footer>{footer}</footer>
  </section>;
}

export function CommandLine({ command, typed = command, prompt }) {
  return <code className="command-line" aria-label={command}>{prompt && <b>{prompt} </b>}<i aria-hidden="true">$ </i>{typed}{typed.length < command.length && <span className="command-caret" aria-hidden="true"/>}</code>;
}
export const CommandOutput = ({ children, ...props }) => <pre className="command-output" tabIndex={0} {...props}>{children}</pre>;
