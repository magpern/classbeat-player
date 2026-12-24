// A page's life ends when it is left, also if the browser keeps it and brings it back
// (docs/design/site.md, "A page that the browser brings back"). What was asked for in one life is
// never answered in the next: whatever waits on a server or on the browser's own prompt waits
// through `whileHere`. Pure: no I/O.

let life = 0;

/** The page is left. */
export const endLife = (): void => void (life += 1);

/** What `asked` comes to, or nothing, ever, when the page was left meanwhile: the code that waits then goes no further. */
export async function whileHere<T>(asked: Promise<T>): Promise<T> {
  const mine = life;
  const settled = await Promise.allSettled([asked]);
  if (mine !== life) return new Promise<never>(() => undefined);
  const [result] = settled;
  if (result.status === "rejected") throw result.reason;
  return result.value;
}
