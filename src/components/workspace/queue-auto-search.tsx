'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

export function QueueAutoSearch({
  basePath,
  initialQuery,
  activeTab,
  asParam,
  placeholder = 'Search customer, VIN, model...',
  ariaLabel = 'Search queue',
  wrapClassName,
  inputClassName,
  clearClassName,
}: {
  basePath: string;
  initialQuery: string;
  activeTab: string;
  asParam?: string;
  placeholder?: string;
  ariaLabel?: string;
  wrapClassName?: string;
  inputClassName?: string;
  clearClassName?: string;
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
    if (activeTab && activeTab !== 'all') params.set('tab', activeTab);
    if (trimmed) params.set('q', trimmed);
    if (asParam) params.set('as', asParam);
    const qs = params.toString();
    startTransition(() => {
      router.replace(qs ? `${basePath}?${qs}` : basePath, { scroll: false });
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
      navigateSearch(next);
    }, 180);
  };

  const handleClear = () => {
    setValue('');
    if (timerRef.current) window.clearTimeout(timerRef.current);
    navigateSearch('');
  };

  return (
    <div className={wrapClassName}>
      <input
        type="search"
        name="q"
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={handleChange}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (timerRef.current) window.clearTimeout(timerRef.current);
            navigateSearch(value);
          }
        }}
        className={inputClassName}
        autoComplete="off"
      />
      {value && (
        <button
          type="button"
          onClick={handleClear}
          className={clearClassName}
          aria-label="Clear search"
          title="Clear search"
        >
          ×
        </button>
      )}
    </div>
  );
}
