import { Check, Smartphone, TriangleAlert } from 'lucide-react';
import { DeviceIcon } from '@/components/devices/DeviceIcon';

const radius = 31, around = 2 * Math.PI * radius;
function Face({ percent, state, children }) {
  return <span className="update-face"><svg viewBox="0 0 66 66" aria-hidden="true"><circle cx="33" cy="33" r={radius}/>{percent !== null && <circle className="update-ring" cx="33" cy="33" r={radius} strokeDasharray={`${around * percent / 100} ${around}`}/>}</svg>
    <span>{state === 'done' ? <Check aria-hidden="true"/> : state === 'failed' ? <TriangleAlert aria-hidden="true"/> : children}</span></span>;
}

// Each device as a picture, with how far it is drawn around it.
export function UpdateDevices({ rows }) {
  return <ul className="update-devices" aria-label="Devices">
    {rows.map(({ origin, name, staysOn, state, line, percent }) => <li key={origin ?? 'here'} data-state={state}><Face percent={percent} state={state}><DeviceIcon device={{ staysOn }}/></Face><strong>{name}</strong><small role="status">{line}</small></li>)}
    {rows.some(({ staysOn }) => staysOn) && <li><Face percent={null}><Smartphone aria-hidden="true"/></Face><strong>Phones</strong><small>Just reload</small></li>}
  </ul>;
}
