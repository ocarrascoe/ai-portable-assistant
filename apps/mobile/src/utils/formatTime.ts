export function formatRelativeTime(isoOrSql?: string | null): string {
  if (!isoOrSql) return '';
  const trimmed = isoOrSql.trim();
  if (!trimmed) return '';
  const normalized = trimmed.includes(' ') && !trimmed.includes('T')
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const parsedMs = Date.parse(normalized);
  if (Number.isNaN(parsedMs)) return '';

  const diffMin = Math.max(0, Math.floor((Date.now() - parsedMs) / 60000));
  if (diffMin < 1) return 'Ahora';
  if (diffMin < 60) return `Hace ${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Hace ${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Ayer';
  return `Hace ${diffDays}d`;
}
