/** Which painted background a life area gets until its owner chooses a photo. */
export const NAMED_COVERS = ["research", "career", "health", "personal", "music", "fitness", "finance"] as const;
export const OTHER_COVERS = ["dusk", "coast", "forest"] as const;
export type CoverKey = typeof NAMED_COVERS[number] | typeof OTHER_COVERS[number];

export function defaultCoverKey(title: string, id: string): CoverKey {
  const named = NAMED_COVERS.find((key) => title.toLocaleLowerCase().includes(key));
  if (named) return named;
  const sum = [...id].reduce((total, letter) => total + letter.charCodeAt(0), 0);
  return OTHER_COVERS[sum % OTHER_COVERS.length]!;
}
