/** Built-in photographic covers available offline. Unknown categories use a neutral default. */
export const NAMED_COVERS = ["research", "career", "health", "personal", "music", "fitness", "finance"] as const;
export const OTHER_COVERS = ["dusk", "coast", "forest"] as const;
export type CoverKey = typeof NAMED_COVERS[number] | typeof OTHER_COVERS[number];

export const COVER_CHOICES: ReadonlyArray<{ key: CoverKey; label: string }> = [
  { key: "research", label: "Study & reading" }, { key: "career", label: "Work & coding" },
  { key: "health", label: "Health" }, { key: "personal", label: "Personal" },
  { key: "music", label: "Music & creative" }, { key: "fitness", label: "Fitness & sport" },
  { key: "finance", label: "Finance" }, { key: "coast", label: "Travel & outdoors" },
  { key: "forest", label: "Nature" }, { key: "dusk", label: "Atmospheric" },
];

const KEYWORDS: Array<[string, CoverKey]> = [
  ["research", "research"], ["study", "research"], ["reading", "research"], ["learn", "research"],
  ["career", "career"], ["work", "career"], ["coding", "career"], ["program", "career"],
  ["health", "health"], ["wellness", "health"], ["medical", "health"],
  ["personal", "personal"], ["people", "personal"], ["relationship", "personal"], ["social", "personal"],
  ["music", "music"], ["creative", "music"], ["art", "music"], ["podcast", "music"],
  ["fitness", "fitness"], ["gym", "fitness"], ["sport", "fitness"], ["climb", "fitness"],
  ["finance", "finance"], ["money", "finance"], ["budget", "finance"],
  ["travel", "coast"], ["outing", "coast"], ["outdoor", "coast"], ["trip", "coast"],
  ["nature", "forest"], ["garden", "forest"], ["environment", "forest"],
  ["sleep", "dusk"], ["chill", "dusk"], ["rest", "dusk"],
];

export function defaultCoverKey(title: string, id: string): CoverKey {
  const normalized = title.toLocaleLowerCase();
  // Match the start of a word, so "Network" is not "work". Very short words must be whole: "Start" is not "art".
  for (const [word, key] of KEYWORDS) {
    if (new RegExp(word.length > 4 || word === "gym" ? `\\b${word}` : `\\b${word}s?\\b`).test(normalized)) return key;
  }
  const sum = [...id].reduce((total, letter) => total + letter.charCodeAt(0), 0);
  return OTHER_COVERS[sum % OTHER_COVERS.length]!;
}
