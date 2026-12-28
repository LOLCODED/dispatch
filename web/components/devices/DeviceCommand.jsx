import { Copy } from 'lucide-react';
import { IconButton } from '@/components/IconButton';

export const DeviceCommand = ({ command }) => <div className="device-command"><pre className="install-command">{command}</pre><IconButton label="Copy the command" icon={Copy} onClick={() => navigator.clipboard.writeText(command)}/></div>;
