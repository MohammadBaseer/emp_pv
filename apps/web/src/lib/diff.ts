export interface DiffLine { kind: "same" | "added" | "removed"; text: string }

/** Above this many line pairs the middle is shown as replaced, to keep the page responsive. */
const MAX_PAIRS = 4_000_000;

const split = (text: string) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"));

/** Line by line changes from `before` to `after` (longest common subsequence). */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = split(before);
  const b = split(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const line = (kind: DiffLine["kind"]) => (text: string) => ({ kind, text });

  let middle: DiffLine[];
  if (x.length * y.length > MAX_PAIRS) middle = [...x.map(line("removed")), ...y.map(line("added"))];
  else {
    // common[i][j]: lines shared by x from i and y from j.
    const common = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) common[i][j] = x[i] === y[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
    middle = [];
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        middle.push(line("same")(x[i]));
        i++;
        j++;
      } else if (i < x.length && (j === y.length || common[i + 1][j] >= common[i][j + 1])) middle.push(line("removed")(x[i++]));
      else middle.push(line("added")(y[j++]));
    }
  }
  return [...a.slice(0, start).map(line("same")), ...middle, ...a.slice(a.length - end).map(line("same"))];
}
