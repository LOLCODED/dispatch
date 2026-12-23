import { Laptop, Server } from 'lucide-react';

// A device that stays on has the server icon. Any other computer, and this one, has the laptop.
export function DeviceIcon({ device }) {
  const Icon = device?.staysOn ? Server : Laptop;
  return <Icon aria-hidden="true"/>;
}
