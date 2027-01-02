'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import styles from './booking.module.css';

export function BookingsAutoSearch({
  initialQuery,
  asParam,
}: {
  initialQuery: string;
  asParam: string;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [value, setValue] = useState(initialQuery);
  const [prevInitial, setPrevInitial] = useState(initialQuery);
  const timerRef = useRef<number | null>(null);

  if (initialQuery !== prevInitial) {
    setPrevInitial(initialQuery);
    setValue(initialQuery);
  }

  const navigateSearch = (nextVal: string) => {
    const trimmed = nextVal.trim();
    const params = new URLSearchParams();
    if (trimmed) params.set('q', trimmed);
    if (asParam) params.set('as', asParam);
    const qs = params.toString();
    startTransition(() => {
      router.replace(qs ? `/bookings?${qs}` : '/bookings', { scroll: false });
    });
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    setValue(next);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      navigateSearch(next);
    }, 220);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    navigateSearch(value);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className={styles.searchWrap}
    >
      <input
        name="q"
        value={value}
        onChange={handleChange}
        maxLength={200}
        placeholder="Search name, mobile, Order ID..."
        aria-label="Search bookings"
        type="search"
        className={styles.searchInput}
      />
      {value && (
        <button
          type="button"
          className={styles.clearSearchBtn}
          aria-label="Clear search"
          onClick={() => {
            setValue('');
            navigateSearch('');
          }}
        >
          ×
        </button>
      )}
    </form>
  );
}
