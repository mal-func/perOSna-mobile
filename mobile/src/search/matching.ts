export interface Option { id: string; title: string; meta?: string; }

/** Every option containing the words typed; those starting with them come first. */
export function matching(options: readonly Option[], query: string): Option[] {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return [...options];
  const found = options.filter((item) => item.title.toLocaleLowerCase().includes(term));
  const starts = (item: Option) => item.title.toLocaleLowerCase().startsWith(term) ? 0 : 1;
  return found.sort((a, b) => starts(a) - starts(b));
}
