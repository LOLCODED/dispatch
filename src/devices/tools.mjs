import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

// Things work can depend on and that not every device has. A name here only means it was found, not that it is set up.
const programs = { Docker: 'docker', Python: 'python3', Rust: 'cargo', Go: 'go', Java: 'java', '.NET': 'dotnet', 'Android tools': 'adb', FFmpeg: 'ffmpeg', 'NVIDIA GPU': 'nvidia-smi', 'GitHub CLI': 'gh' };
const apps = { Xcode: '/Applications/Xcode.app' };

export function installedTools({ path = process.env.PATH ?? '', exists = existsSync } = {}) {
  const folders = path.split(delimiter).filter(isAbsolute);
  return [...Object.entries(apps).filter(([, place]) => exists(place)), ...Object.entries(programs).filter(([, name]) => folders.some(folder => exists(join(folder, name))))].map(([name]) => name);
}
