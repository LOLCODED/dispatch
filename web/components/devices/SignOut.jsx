import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { useAction } from '@/lib/use-action';

export const signedInAs = account => account ? `Signed in as ${account}` : 'Signed in';

// Signing out reaches further than dispatch, so it says what stops working before it does anything.
export function SignOut({ agent, place, steps, onDone, onClose }) {
  const { busy, error, perform } = useAction();
  const signOut = () => perform(async () => { await steps.signOut(agent); await onDone(); onClose(); });
  return <Modal title={`Sign out of ${agent.name}?`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="destructive" disabled={busy} onClick={signOut}>Sign out</Button></>}>
    <p>{agent.account ? `${agent.account} is signed out` : 'You are signed out'} on {place}, also in its terminals and other apps that use {agent.name}. Chats there need a new sign-in to go on.</p>
    <Problem>{error}</Problem>
  </Modal>;
}
