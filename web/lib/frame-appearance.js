const tokenNames = ['background', 'foreground', 'card', 'primary', 'primary-foreground', 'secondary', 'muted-foreground', 'border', 'success', 'danger', 'attention', 'active', 'mono'];

export function frameTokens() {
  const styles = getComputedStyle(document.documentElement);
  return Object.fromEntries(tokenNames.map(name => [name, styles.getPropertyValue(`--${name}`).trim()]));
}
