export default function Loading() {
  return (
    <div>
      <div className="mb-6 h-9 w-40 animate-pulse rounded-xl bg-card" />
      <div className="flex flex-col gap-1 md:max-w-[400px]">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="h-[76px] animate-pulse rounded-2xl bg-card" />
        ))}
      </div>
    </div>
  );
}
