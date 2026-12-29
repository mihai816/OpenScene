/** What a generated shot shows and who is in it, saved with the shot in the project. */
export type ShotCharacter = { readonly name: string; readonly description: string; readonly imageAssetId?: string | undefined };
export type ShotNotes = { readonly description: string; readonly characters: readonly ShotCharacter[] };

export function parseShotNotes(value: unknown): ShotNotes | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { description, characters } = value as Record<string, unknown>;
  if (typeof description !== 'string' || description.length > 4000 || !Array.isArray(characters) || characters.length > 8) return null;
  const parsed: ShotCharacter[] = [];
  for (const value of characters) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const { name, description, imageAssetId } = value as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim() || name.length > 80 ||
      typeof description !== 'string' || description.length > 600 ||
      (imageAssetId !== undefined && (typeof imageAssetId !== 'string' || !/^[\w-]{1,128}$/u.test(imageAssetId)))) return null;
    parsed.push({ name: name.trim(), description: description.trim(), ...(imageAssetId ? { imageAssetId } : {}) });
  }
  return { description: description.trim(), characters: parsed };
}
