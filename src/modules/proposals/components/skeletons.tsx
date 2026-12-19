import { Skeleton } from "@/components/ui/skeleton";

export function ProposalListSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading proposals">
      <div className="space-y-2">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-4 w-[30rem] max-w-full" />
      </div>
      <div className="divide-y divide-line rounded-xl border">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex items-center justify-between gap-4 px-5 py-4">
            <div className="w-1/2 space-y-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
            <Skeleton className="h-8 w-56" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ProposalBodySkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading proposal">
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
      </div>
      <Skeleton className="h-72 rounded-xl" />
      <Skeleton className="h-40 rounded-xl" />
    </div>
  );
}
