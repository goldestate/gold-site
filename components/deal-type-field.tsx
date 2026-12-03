'use client';

import { DEAL_TYPES, type DealTypeValue } from '@/lib/rental-taxonomy';

const labelClass = 'mb-2 block text-sm font-medium uppercase tracking-[0.18em] text-white/[0.72]';

/**
 * Rental or resale, side by side: two choices read faster than a dropdown.
 * Used by "Request a unit" and "List your property".
 */
export function DealTypeField({
  name,
  label,
  value,
  onChange,
  locale
}: {
  /** The radio group's name; unique per form. */
  name: string;
  label: string;
  value: DealTypeValue;
  onChange: (value: DealTypeValue) => void;
  locale: 'en' | 'ar';
}) {
  return (
    <fieldset className="sm:col-span-2">
      <legend className={labelClass}>{label}</legend>
      <div className="inline-flex gap-1 rounded-full border border-white/[0.12] bg-white/[0.04] p-1">
        {DEAL_TYPES.map((item) => (
          <label key={item.value} className="cursor-pointer">
            <input
              type="radio"
              name={name}
              value={item.value}
              checked={value === item.value}
              onChange={() => onChange(item.value)}
              className="peer sr-only"
            />
            <span
              className={`inline-flex min-h-[44px] items-center rounded-full px-6 text-sm font-medium uppercase tracking-[0.14em] transition peer-focus-visible:ring-2 peer-focus-visible:ring-[rgba(217,179,85,0.5)] ${
                value === item.value ? 'bg-[#D9B355] text-[#171314]' : 'text-white/70 hover:text-white'
              }`}
            >
              {item[locale]}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
