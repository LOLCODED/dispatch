import { Fragment } from 'react';
import { ProviderText } from '@/components/ProviderIcon';

// The agents that are signed in on a device, and whose account that is.
export function AccountText({ device, none = 'No agent signed in' }) {
  const ready = (device.providers ?? []).filter(provider => provider.ready);
  return <>{ready.length ? ready.map(({ id, name }, index) => <Fragment key={id}>{index > 0 && ', '}<ProviderText provider={id} name={name}/></Fragment>) : none}{device.account && ` · ${device.account}`}</>;
}
