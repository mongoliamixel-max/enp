export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Ачаалж байна" className="space-y-3">
      <div className="h-7 w-2/3 animate-pulse rounded bg-white" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-28 animate-pulse rounded-[var(--radius-lg)] border border-border bg-white" />
      ))}
    </div>
  );
}
