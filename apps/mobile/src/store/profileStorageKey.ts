export function profileStorageKey(prefix: string, profileId: string): string {
  if (!profileId) throw new Error('A profile is required for profile-scoped storage.');
  const encoded = profileId.split('').map((char) => char.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  return `${prefix}_${encoded}`;
}
