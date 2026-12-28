import { Fragment } from 'react';
import { ProviderMark, ProviderText } from '@/components/ProviderIcon';

const readyOn = device => (device.providers ?? []).filter(provider => provider.ready);

// For a button: one agent is named, several are only their logos.
export function AccountMarks({ device }) {
  const ready = readyOn(device);
  return ready.length > 1 ? <span className="account-marks">{ready.map(({ id }) => <ProviderMark key={id} provider={id}/>)}</span> : <AccountText device={device}/>;
}

// The agents that are signed in on a device, and whose account that is.
export function AccountText({ device, none = 'No agent signed in' }) {
  const ready = readyOn(device);
  return <>{ready.length ? ready.map(({ id, name }, index) => <Fragment key={id}>{index > 0 && ', '}<ProviderText provider={id} name={name}/></Fragment>) : none}{device.account && ` · ${device.account}`}</>;
}
