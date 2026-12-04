export const PAGE_SIZE = 20;

/** "1–20 of 57" with previous and next. */
export function Pager({ offset, total, onChange }: { offset: number; total: number; onChange: (offset: number) => void }) {
  if (total <= PAGE_SIZE && offset === 0) return null;
  return (
    <div className="row card-pad" style={{ justifyContent: "flex-end" }}>
      <span className="small muted">{Math.min(offset + 1, total)}–{Math.min(offset + PAGE_SIZE, total)} of {total}</span>
      <button className="btn btn-secondary btn-sm" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - PAGE_SIZE))}>Previous</button>
      <button className="btn btn-secondary btn-sm" disabled={offset + PAGE_SIZE >= total} onClick={() => onChange(offset + PAGE_SIZE)}>Next</button>
    </div>
  );
}
