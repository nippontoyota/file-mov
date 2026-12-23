import "server-only";
import { unstable_cache, updateTag } from "next/cache";

export const CACHE_TAGS = {
  suggestions: "suggestions",
  queues: {
    bookings: "queue-bookings",
    salesManager: "queue-sales-manager",
    backOffice: "queue-back-office",
    pdi: "queue-pdi",
    insurance: "queue-insurance",
    accounts: "queue-accounts",
    finance: "queue-finance",
    accessories: "queue-accessories",
    security: "queue-security",
    cashier: "queue-cashier",
  },
} as const;

export function cachedQuery<T>(
  keyParts: string[],
  tags: string[],
  revalidateSeconds: number,
  fetcher: () => Promise<T>,
): Promise<T> {
  const fn = unstable_cache(fetcher, keyParts, {
    tags,
    revalidate: revalidateSeconds,
  });
  return fn();
}

export function invalidateTags(...tags: string[]) {
  for (const tag of new Set(tags)) {
    updateTag(tag);
  }
}
