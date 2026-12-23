const releases = 'https://github.com/cli/cli/releases';
const systems = {
  linux: { suffix: 'linux', archive: 'tar.gz', unpack: 'tar xzf', verify: 'sha256sum -c -' },
  darwin: { suffix: 'macOS', archive: 'zip', unpack: 'unzip -q', verify: 'shasum -a 256 -c -' },
};

// GitHub ships no install script, and its packages need administrator rights. This takes its release and checks it.
const installer = ({ suffix, archive, unpack, verify }) => `set -eu
latest=$(curl -fsSLo /dev/null -w '%{url_effective}' ${releases}/latest)
version=\${latest##*/v}
case $(uname -m) in x86_64|amd64) cpu=amd64;; aarch64|arm64) cpu=arm64;; *) echo "No release for this processor."; exit 1;; esac
name="gh_\${version}_${suffix}_$cpu"
folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT
cd "$folder"
curl -fL --progress-bar -O "${releases}/download/v$version/$name.${archive}"
curl -fsSLO "${releases}/download/v$version/gh_\${version}_checksums.txt"
grep " $name.${archive}\$" "gh_\${version}_checksums.txt" | ${verify}
${unpack} "$name.${archive}"
mkdir -p "$HOME/.local/bin"
install -m 755 "$name/bin/gh" "$HOME/.local/bin/gh"
"$HOME/.local/bin/gh" --version`;

export const setup = {
  tool: 'GitHub CLI', guide: 'https://cli.github.com', folder: '~/.local/bin',
  install: Object.fromEntries(Object.entries(systems).map(([platform, system]) => [platform, installer(system)])),
  // Git then uses the same sign-in, so private repositories can be cloned and pushed.
  signIn: 'gh auth login --hostname github.com --git-protocol https --web && gh auth setup-git --hostname github.com',
  signInHelp: 'Copy the one-time code shown below, press Enter there, then enter the code on GitHub’s page.',
};
