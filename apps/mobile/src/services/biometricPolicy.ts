export function interactionRequiresBiometric(interaction: {
  risk_level?: string | null;
  kind?: string | null;
}): boolean {
  const kind = (interaction.kind ?? '').toLowerCase();
  const risk = (interaction.risk_level ?? '').toLowerCase();
  return (
    risk === 'high' ||
    kind === 'deploy' ||
    kind === 'run_command' ||
    kind === 'command' ||
    kind === 'file_edit' ||
    kind === 'permission'
  );
}
