'use client';
import { useEffect, useId, useRef, useState } from 'react';
import styles from './search-select.module.css';
export type SelectOption = { value: string; label: string };
export function SearchSelect({ name, label, options, defaultValue = '', value, onChange, onAddCustom, required = false, allowCustom = false, maxLength = 200, missing = false, disabled = false, flush = false, size = 'md', placeholder: placeholderText }: {
  name: string; label: string; options: readonly SelectOption[]; defaultValue?: string; value?: string;
  onChange?: (value: string) => void; onAddCustom?: (value: string) => void; required?: boolean; allowCustom?: boolean; maxLength?: number; missing?: boolean; disabled?: boolean; flush?: boolean; size?: 'md' | 'lg'; placeholder?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const suppressOpenOnFocus = useRef(false);
  const [local, setLocal] = useState(defaultValue);
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const isOpen = open && !disabled;
  const activeQuery = disabled ? null : query;
  const selected = value ?? local;
  const selectedOption = options.find(o => o.value === selected);
  const selectedLabel = selected === '' ? '' : selectedOption?.label;
  const text = activeQuery ?? selectedLabel ?? (allowCustom ? selected : '');
  const placeholder = placeholderText ?? (selected === '' && selectedOption ? selectedOption.label : 'Search or select');
  const matches = options.filter(o =>
    o.label.toLocaleLowerCase().includes((activeQuery ?? '').toLocaleLowerCase()) ||
    o.value.toLocaleLowerCase().includes((activeQuery ?? '').toLocaleLowerCase())
  );

  function change(next: string) { setLocal(next); onChange?.(next); }

  function choose(option: SelectOption) {
    if (disabled || input.current?.matches(':disabled')) return;
    change(option.value);
    setQuery(null);
    setOpen(false);
    setActive(-1);
    suppressOpenOnFocus.current = true;
    input.current?.focus();
  }

  function addCustom(raw: string) {
    const clean = raw.trim();
    if (!clean || disabled || input.current?.matches(':disabled')) return;
    onAddCustom?.(clean);
    choose({ value: clean, label: clean });
  }

  const trimmedActiveQuery = (activeQuery ?? '').trim();
  const hasExactMatch = trimmedActiveQuery
    ? options.some(
        o =>
          o.label.toLocaleLowerCase() === trimmedActiveQuery.toLocaleLowerCase() ||
          o.value.toLocaleLowerCase() === trimmedActiveQuery.toLocaleLowerCase(),
      )
    : false;
  const canOfferAddCustom = allowCustom && Boolean(trimmedActiveQuery) && !hasExactMatch;

  useEffect(() => {
    input.current?.setCustomValidity(!disabled && !allowCustom && text && (!selectedLabel || activeQuery !== null) ? 'Choose an option from the list.' : '');
  }, [disabled, allowCustom, text, selectedLabel, activeQuery]);

  useEffect(() => {
    const form = input.current?.form;
    const reset = () => { setLocal(defaultValue); setQuery(null); setOpen(false); setActive(-1); };
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, [defaultValue]);

  useEffect(() => {
    if (open && active >= 0) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, id]);

  return (
    <div
      className={styles.root}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          if (query !== null) {
            if (!allowCustom) {
              const trimmed = query.trim().toLocaleLowerCase();
              const exact = trimmed
                ? options.find(o => o.label.toLocaleLowerCase() === trimmed || o.value.toLocaleLowerCase() === trimmed)
                : undefined;
              if (exact) change(exact.value);
              else if (!trimmed) change('');
            } else {
              const trimmed = query.trim();
              if (trimmed) onAddCustom?.(trimmed);
            }
            setQuery(null);
          }
          setOpen(false);
          setActive(-1);
        }
      }}
    >
      <input type="hidden" name={name} value={selected} />
      <div className={`${styles.control} ${flush ? styles.controlFlush : ''} ${size === 'lg' ? styles.controlLg : ''} ${missing ? styles.controlMissing : ''} ${disabled ? styles.controlDisabled : ''}`}>
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          aria-expanded={open && !disabled}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && !disabled && active >= 0 && matches[active] ? `${id}-${active}` : undefined}
          value={text}
          required={required}
          disabled={disabled}
          maxLength={maxLength}
          autoComplete="off"
          placeholder={placeholder}
          onFocus={() => {
            if (disabled) return;
            if (suppressOpenOnFocus.current) {
              suppressOpenOnFocus.current = false;
              return;
            }
            setOpen(true);
            setActive(-1);
          }}
          onClick={() => {
            if (disabled) return;
            if (!open) {
              setOpen(true);
              setActive(-1);
            }
          }}
          onChange={event => {
            if (disabled) return;
            const next = event.target.value;
            setQuery(next);
            change(allowCustom ? next : '');
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={event => {
            if (disabled) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
              setActive(n => Math.max(0, Math.min(matches.length - 1, n + (event.key === 'ArrowDown' ? 1 : -1))));
            } else if (event.key === 'Enter' && open) {
              event.preventDefault();
              if (active >= 0 && matches[active]) choose(matches[active]);
              else if (matches.length === 1) choose(matches[0]);
              else if (canOfferAddCustom) addCustom(trimmedActiveQuery);
              else setOpen(false);
            } else if (event.key === 'Escape' && open) {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              setActive(-1);
            }
          }}
        />
        <button
          type="button"
          className={styles.toggle}
          aria-label={`Show options for ${label}`}
          disabled={disabled}
          tabIndex={-1}
          onMouseDown={event => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onClick={event => {
            event.preventDefault();
            event.stopPropagation();
            if (disabled) return;
            if (open) {
              setOpen(false);
              setActive(-1);
            } else {
              setQuery(null);
              setOpen(true);
              setActive(-1);
              suppressOpenOnFocus.current = true;
              input.current?.focus();
            }
          }}
        >
          <svg width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
            <path d="M1 1L5 5L9 1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
      {isOpen && (
        <div
          id={`${id}-list`}
          role="listbox"
          aria-label={`${label} options`}
          className={styles.options}
          onMouseDown={event => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onClick={event => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {matches.map((option, index) => (
            <div
              key={option.value}
              id={`${id}-${index}`}
              role="option"
              aria-selected={selected === option.value}
              data-active={active === index}
              onMouseDown={event => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={event => {
                event.preventDefault();
                event.stopPropagation();
                choose(option);
              }}
              className={styles.option}
            >
              {option.label}
            </div>
          ))}
          {canOfferAddCustom && (
            <div
              role="option"
              aria-selected={false}
              onMouseDown={event => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={event => {
                event.preventDefault();
                event.stopPropagation();
                addCustom(trimmedActiveQuery);
              }}
              className={`${styles.option} ${styles.addOption}`}
            >
              + Add &ldquo;{trimmedActiveQuery}&rdquo; to dropdown
            </div>
          )}
          {!matches.length && !canOfferAddCustom && (
            <p className={styles.empty}>
              {allowCustom ? 'Type a new value to add it to the dropdown.' : 'No matching options.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
