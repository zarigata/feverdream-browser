export const GROUP_COLORS = ['#ff5d8f', '#c2410c', '#39d98a', '#d9a441', '#4cc38a', '#ef5b60'];

/** First free "Group N": counting groups repeats a name once one has been deleted. */
export function nextGroupName(groups: { name: string }[]): string {
  const taken = new Set(groups.map((g) => g.name.trim().toLowerCase()));
  let n = 1;
  while (taken.has(`group ${n}`)) n++;
  return `Group ${n}`;
}
