export const projectFields = ['project', 'decision', 'technology', 'goal'] as const;

export function projectId(name: string): string {
  return name.normalize('NFC').toLowerCase().trim().replace(/\s+/gu, ' ');
}
