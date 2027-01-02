'use client';

import { useState, useRef, useEffect, useId } from 'react';
import styles from './in-house-select.module.css';

export type SelectOption = {
  value: string;
  label: string;
};

export function InHouseSelect({
  id,
  name,
  label,
  options,
  defaultValue = '',
  value,
  onChange,
  placeholder,
  required = false,
  disabled = false,
  compact = false,
  size = 'default',
  tone = 'default',
}: {
  id?: string;
  name: string;
  label: string;
  options: readonly SelectOption[];
  defaultValue?: string;
  value?: string;
  onChange?: (val: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  compact?: boolean;
  size?: 'default' | 'sm';
  tone?: 'default' | 'green' | 'amber';
}) {
  const [internalValue, setInternalValue] = useState(
    defaultValue || (placeholder ? '' : (options[0]?.value ?? '')),
  );
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const selectedValue = value !== undefined ? value : internalValue;
  const currentOption =
    options.find((opt) => opt.value === selectedValue) ||
    (placeholder ? undefined : options[0]);

  function handleSelect(val: string) {
    if (disabled) return;
    setInternalValue(val);
    onChange?.(val);
    setIsOpen(false);
  }

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  return (
    <div className={`${styles.wrapper} ${compact || size === 'sm' ? styles.wrapperCompact : ''}`} ref={containerRef}>
      <input type="hidden" name={name} value={selectedValue} required={required} />
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => setIsOpen((prev) => !prev)}
        className={`${styles.trigger} ${compact ? styles.triggerCompact : ''} ${size === 'sm' ? styles.triggerSm : ''} ${tone === 'green' ? styles.triggerToneGreen : tone === 'amber' ? styles.triggerToneAmber : ''} ${isOpen ? styles.triggerOpen : ''} ${disabled ? styles.triggerDisabled : ''}`}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={menuId}
        aria-label={label}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setIsOpen(false);
          } else if (e.key === 'ArrowDown' && !isOpen) {
            e.preventDefault();
            setIsOpen(true);
          }
        }}
      >
        <span
          className={styles.label}
          style={!currentOption ? { color: '#94a3b8', fontWeight: 500 } : undefined}
        >
          {currentOption ? currentOption.label : placeholder || 'Select an option'}
        </span>
        <svg
          className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ''}`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {isOpen && (
        <ul
          id={menuId}
          role="listbox"
          className={styles.menu}
          aria-label={label}
          onMouseDown={(e) => {
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.stopPropagation();
          }}
        >
          {options.map((opt) => {
            const isSelected = opt.value === selectedValue;
            return (
              <li
                key={opt.value}
                role="option"
                aria-selected={isSelected}
                tabIndex={0}
                className={`${styles.item} ${isSelected ? styles.itemSelected : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleSelect(opt.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    handleSelect(opt.value);
                  }
                }}
              >
                <span>{opt.label}</span>
                {isSelected && (
                  <svg
                    className={styles.checkIcon}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
