'use client';

import type { ChangeEvent, FormEvent } from 'react';
import { useState } from 'react';
import type { SiteCopy } from '@/lib/site-content';
import { LOCATIONS } from '@/lib/property-taxonomy';
import { RENTAL_PROPERTY_TYPES, type DealTypeValue } from '@/lib/rental-taxonomy';
import { useRouter } from '@/i18n/navigation';
import { DealTypeField } from './deal-type-field';
import { GMark } from './gmark';
import { GoldSelect, type GoldSelectOption } from './gold-select';
import { SectionTitle, SurfaceShell, ArrowIcon } from './section-ui';

const inputClass =
  'w-full rounded-xl border bg-white/[0.04] px-4 py-3.5 text-[0.95rem] text-white outline-none transition placeholder:text-white/30 focus:border-[#D9B355] focus:ring-2 focus:ring-[rgba(217,179,85,0.22)]';
const labelClass = 'mb-2 block text-sm font-medium uppercase tracking-[0.18em] text-white/[0.72]';

type PhotoItem = {
  key: string;
  previewUrl: string;
  uploadedUrl: string | null;
  status: 'uploading' | 'done' | 'error';
  error?: string;
};

type FormState = {
  name: string;
  phone: string;
  whatsapp: string;
  email: string;
  dealType: DealTypeValue;
  propertyType: string;
  location: string;
  compoundName: string;
  code: string;
  /** A rental's monthly rent. */
  price: string;
  /** m²: optional for a rental, the total area of a resale. */
  area: string;
  downPayment: string;
  remaining: string;
  furnished: '' | 'yes' | 'no';
  availableFrom: string;
  description: string;
};

const emptyForm: FormState = {
  name: '',
  phone: '',
  whatsapp: '',
  email: '',
  dealType: 'rental',
  propertyType: '',
  location: '',
  compoundName: '',
  code: '',
  price: '',
  area: '',
  downPayment: '',
  remaining: '',
  furnished: '',
  availableFrom: '',
  description: ''
};

/** A typed amount, or null when it's empty or not a number of zero or more. */
function amount(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Phone numbers and email addresses read left to right even on Arabic pages
 * (otherwise "+20 1..." shows as "...1 20+"). Those are the fields whose example
 * is written in Latin characters, so the example decides.
 */
function fieldDirection(isRtl: boolean, placeholder?: string): 'rtl' | 'ltr' {
  return isRtl && !/^[\x21-\x7E]/.test(placeholder ?? '') ? 'rtl' : 'ltr';
}

function Field({
  label,
  value,
  onChange,
  error,
  isRtl,
  type = 'text',
  placeholder,
  maxLength
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  isRtl: boolean;
  type?: string;
  placeholder?: string;
  maxLength?: number;
}) {
  return (
    <label className="block">
      <span className={labelClass}>{label}</span>
      <input
        type={type}
        min={type === 'number' ? 0 : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        dir={fieldDirection(isRtl, placeholder)}
        className={`${inputClass} ${error ? 'border-red-400/70' : 'border-white/[0.12]'}`}
      />
      {error ? <p className="mt-2 text-xs text-red-300">{error}</p> : null}
    </label>
  );
}

function SelectField({
  label,
  value,
  onChange,
  error,
  isRtl,
  options,
  placeholder
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  isRtl: boolean;
  options: GoldSelectOption[];
  placeholder?: string;
}) {
  return (
    <div className="block">
      <span className={labelClass}>{label}</span>
      <GoldSelect
        label={label}
        value={value}
        onChange={onChange}
        options={options}
        placeholder={placeholder}
        isRtl={isRtl}
        triggerClassName={`${inputClass} ${error ? 'border-red-400/70' : 'border-white/[0.12]'}`}
      />
      {error ? <p className="mt-2 text-xs text-red-300">{error}</p> : null}
    </div>
  );
}

export function ListPropertySection({
  copy,
  locale,
  isRtl
}: {
  copy: SiteCopy['listPropertyPage'];
  locale: 'en' | 'ar';
  isRtl: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState<FormState>(emptyForm);
  // The dropdown's text before a required choice is made.
  const chooseLabel = locale === 'ar' ? 'اختر' : 'Choose';
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const isUploading = photos.some((photo) => photo.status === 'uploading');
  const isRental = form.dealType === 'rental';
  const downPayment = amount(form.downPayment);
  const remaining = amount(form.remaining);
  const totalPrice =
    downPayment !== null && remaining !== null
      ? copy.totalPrice.replace(
          '{price}',
          locale === 'ar'
            ? `${(downPayment + remaining).toLocaleString('ar-EG')} جنيه`
            : `EGP ${(downPayment + remaining).toLocaleString('en-US')}`
        )
      : null;

  const update = (field: keyof FormState, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFormError('');
  };

  const handleFilesSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;

    setFormError('');

    const newItems: PhotoItem[] = files.map((file) => ({
      key: crypto.randomUUID(),
      previewUrl: URL.createObjectURL(file),
      uploadedUrl: null,
      status: 'uploading'
    }));
    setPhotos((prev) => [...prev, ...newItems]);

    await Promise.all(
      files.map(async (file, index) => {
        const item = newItems[index];
        try {
          const body = new FormData();
          body.append('file', file);
          const response = await fetch('/api/rental-upload', { method: 'POST', body });
          const result = await response.json().catch(() => ({}));

          if (!response.ok) {
            setPhotos((prev) =>
              prev.map((photo) =>
                photo.key === item.key ? { ...photo, status: 'error', error: result.error || 'Upload failed.' } : photo
              )
            );
            return;
          }

          setPhotos((prev) =>
            prev.map((photo) => (photo.key === item.key ? { ...photo, uploadedUrl: result.url, status: 'done' } : photo))
          );
        } catch {
          setPhotos((prev) =>
            prev.map((photo) => (photo.key === item.key ? { ...photo, status: 'error', error: 'Upload failed.' } : photo))
          );
        }
      })
    );
  };

  const removePhoto = (key: string) => {
    setPhotos((prev) => prev.filter((photo) => photo.key !== key));
  };

  const validate = () => {
    const nextErrors: Partial<Record<keyof FormState, string>> = {};
    if (!form.name.trim()) nextErrors.name = copy.errors.name;
    if (!/^[+()0-9\s-]{7,}$/.test(form.phone.trim())) nextErrors.phone = copy.errors.phone;
    if (!form.propertyType) nextErrors.propertyType = copy.errors.propertyType;
    if (!form.location) nextErrors.location = copy.errors.location;
    if (!form.code.trim()) nextErrors.code = copy.errors.code;
    // Required here, so the confirmation and the agreement have somewhere to go.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) nextErrors.email = copy.errors.email;
    if (isRental) {
      if (amount(form.price) === null) nextErrors.price = copy.errors.price;
    } else {
      if (downPayment === null) nextErrors.downPayment = copy.errors.downPayment;
      if (remaining === null) nextErrors.remaining = copy.errors.remaining;
      if (!amount(form.area)) nextErrors.area = copy.errors.totalArea;
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!validate()) return;

    const uploadedPhotos = photos.filter((photo) => photo.status === 'done' && photo.uploadedUrl).map(
      (photo) => photo.uploadedUrl as string
    );
    if (isUploading) {
      setFormError(copy.errors.photos);
      return;
    }
    if (uploadedPhotos.length === 0) {
      setFormError(copy.errors.photos);
      return;
    }

    setIsSubmitting(true);
    setFormError('');

    try {
      const response = await fetch('/api/list-property', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          phone: form.phone.trim(),
          whatsapp: form.whatsapp.trim() || undefined,
          email: form.email.trim() || undefined,
          locale,
          dealType: form.dealType,
          propertyType: form.propertyType,
          location: form.location,
          compoundName: form.compoundName.trim() || undefined,
          code: form.code.trim(),
          area: amount(form.area) ?? undefined,
          description: form.description.trim() || undefined,
          // A resale's total is worked out from these two by the server. The
          // rental-only fields stay out of a resale, whatever was picked before switching.
          ...(isRental
            ? {
                price: Number(form.price),
                furnished: form.furnished ? form.furnished === 'yes' : undefined,
                availableFrom: form.availableFrom || undefined
              }
            : { downPayment: downPayment ?? 0, remainingAmount: remaining ?? 0 }),
          photos: uploadedPhotos
        })
      });

      const body = await response.json().catch(() => ({}));

      if (!response.ok) {
        setFormError(body.error || copy.errors.generic);
        return;
      }

      // The agreement's signing page comes next, in place of the thank-you.
      // Without a token (agreements not set up yet) the thank-you shows as before.
      if (typeof body.ndaToken === 'string' && body.ndaToken) {
        router.push(`/nda/${body.ndaToken}`);
        return;
      }
      setSubmitted(true);
    } catch {
      setFormError(copy.errors.generic);
    } finally {
      setIsSubmitting(false);
    }
  };

  const startOver = () => {
    setForm(emptyForm);
    setPhotos([]);
    setErrors({});
    setFormError('');
    setSubmitted(false);
  };

  return (
    <SurfaceShell variant="spotlight" className="px-4 pb-20 pt-32 sm:px-6 sm:pt-36 lg:px-8">
      <GMark tone="gold" size={560} className={`-bottom-24 opacity-[0.05] ${isRtl ? '-right-24' : '-left-24'}`} />
      <div className="relative mx-auto max-w-3xl">
        <SectionTitle eyebrow={copy.eyebrow} title={copy.title} intro={copy.intro} isRtl={isRtl} />

        <div className="mt-12 rounded-[1.5rem] bg-[#1B1718] p-6 shadow-[0_30px_70px_-35px_rgba(0,0,0,0.7)] ring-1 ring-white/10 sm:p-9">
          {submitted ? (
            <div className="py-6 text-center">
              <div className="font-serif text-xs uppercase tracking-[0.4em] text-[rgba(217,179,85,0.9)]">
                {copy.successTitle}
              </div>
              <p className="mx-auto mt-4 max-w-md text-sm leading-7 text-white/[0.74]">{copy.successBody}</p>
              <div className="mt-8">
                <button
                  type="button"
                  onClick={startOver}
                  className="btn-gold inline-flex h-12 items-center gap-3 rounded-full px-8 text-sm font-medium uppercase tracking-[0.2em]"
                >
                  {copy.submitAnother}
                  <ArrowIcon rtl={isRtl} />
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-8">
              <div>
                <div className="font-serif text-xs uppercase tracking-[0.4em] text-[rgba(217,179,85,0.9)]">
                  {copy.ownerSectionTitle}
                </div>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <Field label={copy.name} value={form.name} onChange={(v) => update('name', v)} error={errors.name} isRtl={isRtl} />
                  <Field
                    label={copy.phone}
                    value={form.phone}
                    onChange={(v) => update('phone', v)}
                    error={errors.phone}
                    isRtl={isRtl}
                    placeholder="+20 1..."
                  />
                  <Field label={copy.whatsapp} value={form.whatsapp} onChange={(v) => update('whatsapp', v)} isRtl={isRtl} placeholder="+20 1..." />
                  <Field label={copy.email} type="email" value={form.email} onChange={(v) => update('email', v)} error={errors.email} isRtl={isRtl} placeholder="name@example.com" />
                </div>
              </div>

              <div>
                <div className="font-serif text-xs uppercase tracking-[0.4em] text-[rgba(217,179,85,0.9)]">
                  {copy.listingSectionTitle}
                </div>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <DealTypeField name="listingDealType" label={copy.dealTypeLabel} value={form.dealType} onChange={(v) => update('dealType', v)} locale={locale} />
                  <SelectField label={copy.propertyTypeLabel} value={form.propertyType} onChange={(v) => update('propertyType', v)} error={errors.propertyType} isRtl={isRtl} placeholder={chooseLabel} options={[...RENTAL_PROPERTY_TYPES.map((item) => ({ value: item.value, label: item[locale] }))]} />
                  <SelectField label={copy.locationLabel} value={form.location} onChange={(v) => update('location', v)} error={errors.location} isRtl={isRtl} placeholder={chooseLabel} options={[...LOCATIONS.map((item) => ({ value: item.value, label: item[locale] }))]} />
                  <Field label={copy.compoundNameLabel} value={form.compoundName} onChange={(v) => update('compoundName', v)} isRtl={isRtl} maxLength={120} />
                  <Field label={copy.codeLabel} value={form.code} onChange={(v) => update('code', v)} error={errors.code} isRtl={isRtl} maxLength={60} />
                  {isRental ? (
                    <>
                      <Field label={copy.priceLabel} type="number" value={form.price} onChange={(v) => update('price', v)} error={errors.price} isRtl={isRtl} />
                      <Field label={copy.areaLabel} type="number" value={form.area} onChange={(v) => update('area', v)} isRtl={isRtl} />
                      <SelectField label={copy.furnishedLabel} value={form.furnished} onChange={(v) => update('furnished', v as FormState['furnished'])} isRtl={isRtl} placeholder={chooseLabel} options={[{ value: 'yes', label: copy.furnishedYes }, { value: 'no', label: copy.furnishedNo }]} />
                      <Field label={copy.availableFromLabel} type="date" value={form.availableFrom} onChange={(v) => update('availableFrom', v)} isRtl={isRtl} />
                    </>
                  ) : (
                    <>
                      <Field label={copy.downPaymentLabel} type="number" value={form.downPayment} onChange={(v) => update('downPayment', v)} error={errors.downPayment} isRtl={isRtl} />
                      <Field label={copy.remainingLabel} type="number" value={form.remaining} onChange={(v) => update('remaining', v)} error={errors.remaining} isRtl={isRtl} />
                      <Field label={copy.totalAreaLabel} type="number" value={form.area} onChange={(v) => update('area', v)} error={errors.area} isRtl={isRtl} />
                      {totalPrice ? (
                        <p aria-live="polite" className="self-end pb-3.5 text-sm font-medium text-[#D9B355]">
                          {totalPrice}
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
                <label className="mt-4 block">
                  <span className={labelClass}>{copy.descriptionLabel}</span>
                  <textarea
                    value={form.description}
                    onChange={(event) => update('description', event.target.value)}
                    rows={4}
                    maxLength={2000}
                    placeholder={copy.descriptionPlaceholder}
                    dir={isRtl ? 'rtl' : 'ltr'}
                    className={`${inputClass} border-white/[0.12]`}
                  />
                </label>
              </div>

              <div>
                <span className={labelClass}>{copy.photosLabel}</span>
                <p className="mb-3 text-xs text-white/50">{copy.photosHint}</p>

                {photos.length > 0 ? (
                  <div className="mb-4 grid grid-cols-3 gap-3 sm:grid-cols-4">
                    {photos.map((photo) => (
                      <div key={photo.key} className="relative aspect-square overflow-hidden rounded-[0.75rem] border border-white/[0.12] bg-white/5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={photo.previewUrl} alt="" className="h-full w-full object-cover" />
                        {photo.status === 'uploading' ? (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/55 text-[10px] font-medium text-white">
                            Uploading...
                          </div>
                        ) : null}
                        {photo.status === 'error' ? (
                          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-red-900/70 p-1 text-center text-[9px] font-medium text-red-100">
                            {photo.error || 'Upload failed'}
                          </div>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => removePhoto(photo.key)}
                          aria-label="Remove photo"
                          className="absolute right-1 top-1 rounded-full bg-black/60 px-1.5 text-xs text-white/80 transition hover:text-red-300"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/avif"
                  multiple
                  onChange={handleFilesSelected}
                  className="block w-full text-sm text-white/70 file:mr-4 file:rounded-full file:border-0 file:bg-white/10 file:px-4 file:py-2 file:text-xs file:font-semibold file:uppercase file:tracking-[0.18em] file:text-white hover:file:bg-white/15"
                />
              </div>

              <button
                type="submit"
                disabled={isSubmitting || isUploading}
                className="btn-gold inline-flex h-12 items-center gap-3 rounded-full px-8 text-sm font-medium uppercase tracking-[0.2em] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting ? copy.submitting : copy.submit}
                <ArrowIcon rtl={isRtl} />
              </button>

              {formError ? <p className="text-sm text-red-300">{formError}</p> : null}
            </form>
          )}
        </div>
      </div>
    </SurfaceShell>
  );
}
