import { manages, useDevices } from '@/lib/devices';
import { framed, frameOf } from '@/lib/there.mjs';
import { useWorkspace } from '@/lib/workspace';

export const terminalPath = ({ at = '', id }) => `${at}/api/terminals/${id}`;

const terminalsOn = ({ origin, name, staysOn, terminals = [] }) => terminals.map(terminal => ({ ...terminal, at: frameOf(origin, ''), device: { name, staysOn } }));

// The terminals of this device and those open on the devices it manages. A frame already is the page of such a device.
export function useTerminals() {
  const { state } = useWorkspace(), { servers } = useDevices();
  return [...state.sessions ?? [], ...framed ? [] : servers.filter(manages).flatMap(terminalsOn)];
}
