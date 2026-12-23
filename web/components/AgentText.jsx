import { useMemo } from 'react';
import { Markdown } from '@/components/Markdown';
import { StillToCheck, TestedList } from '@/components/ui/results';
import { readMessage } from '../../src/agent-message.mjs';

export const MessageResults = ({ message }) => <><TestedList proofs={message.proofs}/><StillToCheck items={message.remaining}/></>;

// The only way an agent's words reach the screen: its prose as Markdown, and what it tested as a list.
export function AgentText({ children, streaming = false, results = true, className }) {
  const message = useMemo(() => readMessage(children, { streaming }), [children, streaming]);
  return <>{message.prose && <Markdown className={className}>{message.prose}</Markdown>}{results && <MessageResults message={message}/>}</>;
}
