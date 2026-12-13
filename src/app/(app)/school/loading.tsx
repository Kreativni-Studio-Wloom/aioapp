import { Bone, SkCard, SkRows, SkSectionTitle, Skeleton } from "@/components/skeleton";

export default function Loading() {
  return (
    <Skeleton>
      <SkCard className="mb-3">
        <Bone tone="inset" className="h-3 w-24" />
        <Bone tone="inset" className="mt-3 h-7 w-2/3" />
        <Bone tone="inset" className="mt-3 h-3 w-1/3" />
      </SkCard>
      <SkSectionTitle />
      <SkCard>
        <SkRows count={4} tone="inset" />
      </SkCard>
      <SkSectionTitle />
      <SkCard>
        <SkRows count={3} tone="inset" />
      </SkCard>
    </Skeleton>
  );
}
