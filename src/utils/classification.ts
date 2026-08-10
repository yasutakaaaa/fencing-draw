export const CLASSIFICATION_LEVELS = [4, 8, 16] as const;

export type ClassificationLevel = typeof CLASSIFICATION_LEVELS[number];

export function normalizeClassificationPlacements(levels: readonly number[] = []): ClassificationLevel[] {
  const deepest = [...levels]
    .filter((level): level is ClassificationLevel => CLASSIFICATION_LEVELS.includes(level as ClassificationLevel))
    .reduce<ClassificationLevel | null>((max, level) => max === null || level > max ? level : max, null);

  return deepest === null
    ? []
    : CLASSIFICATION_LEVELS.filter(level => level <= deepest);
}

export function toggleClassificationPlacement(
  current: readonly number[],
  level: ClassificationLevel,
  checked: boolean,
): ClassificationLevel[] {
  const normalized = normalizeClassificationPlacements(current);
  if (checked) return CLASSIFICATION_LEVELS.filter(candidate => candidate <= level);
  return normalized.filter(candidate => candidate < level);
}
