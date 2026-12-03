export type RentalPropertyTypeValue =
  | 'studio'
  | 'cabin'
  | 'chalet'
  | 'apartment'
  | 'loft'
  | 'duplex'
  | 'triplex'
  | 'penthouse'
  | 'townhouse'
  | 'twinhouse'
  | 'villa'
  | 'clinic'
  | 'office'
  | 'retail'
  | 'other';
export type RentalPeriodValue = 'monthly' | 'yearly' | 'short_term';
export type RentalListingStatusValue = 'pending_review' | 'active' | 'rented' | 'inactive';
export type RentalRequestStatusValue = 'pending_review' | 'new' | 'matching' | 'matches_sent' | 'closed' | 'expired';
/** What a broker's client wants: to rent, or to buy a resale unit. */
export type DealTypeValue = 'rental' | 'resale';

type TaxonomyOption<T extends string> = {
  value: T;
  en: string;
  ar: string;
};

// The order and words of GOLD's own unit types (property-taxonomy.ts), with
// Triplex, Retail and Other. Migration 012 lets the database take them all.
export const RENTAL_PROPERTY_TYPES: TaxonomyOption<RentalPropertyTypeValue>[] = [
  { value: 'studio', en: 'Studio', ar: 'استوديو' },
  { value: 'cabin', en: 'Cabin', ar: 'كابينة' },
  { value: 'chalet', en: 'Chalet', ar: 'شاليه' },
  { value: 'apartment', en: 'Apartment', ar: 'شقة' },
  { value: 'loft', en: 'Loft', ar: 'لوفت' },
  { value: 'duplex', en: 'Duplex', ar: 'دوبلكس' },
  { value: 'triplex', en: 'Triplex', ar: 'تريبلكس' },
  { value: 'penthouse', en: 'Penthouse', ar: 'بنتهاوس' },
  { value: 'townhouse', en: 'Townhouse', ar: 'تاون هاوس' },
  { value: 'twinhouse', en: 'Twinhouse', ar: 'توين هاوس' },
  { value: 'villa', en: 'Villa', ar: 'فيلا' },
  { value: 'clinic', en: 'Clinic', ar: 'عيادة' },
  { value: 'office', en: 'Office', ar: 'مكتب' },
  { value: 'retail', en: 'Retail', ar: 'محل تجاري' },
  { value: 'other', en: 'Other', ar: 'أخرى' }
];

/**
 * The six types the database took before migration 012. Until it runs, a new
 * type is saved as the one it belongs to (a duplex as an apartment).
 */
export function preMigrationRentalPropertyType(value: RentalPropertyTypeValue): RentalPropertyTypeValue {
  switch (value) {
    case 'studio':
    case 'loft':
    case 'duplex':
    case 'triplex':
    case 'penthouse':
      return 'apartment';
    case 'townhouse':
    case 'twinhouse':
      return 'villa';
    case 'cabin':
      return 'chalet';
    case 'clinic':
      return 'office';
    default:
      return value;
  }
}

export const RENTAL_PERIODS: TaxonomyOption<RentalPeriodValue>[] = [
  { value: 'monthly', en: 'Monthly', ar: 'شهري' },
  { value: 'yearly', en: 'Yearly', ar: 'سنوي' },
  { value: 'short_term', en: 'Short-term', ar: 'قصير الأجل' }
];

// Same words as the properties' own Rental and Resale types.
export const DEAL_TYPES: TaxonomyOption<DealTypeValue>[] = [
  { value: 'rental', en: 'Rental', ar: 'إيجار' },
  { value: 'resale', en: 'Resale', ar: 'إعادة بيع' }
];

const RENTAL_PROPERTY_TYPE_VALUES = RENTAL_PROPERTY_TYPES.map((item) => item.value);
const RENTAL_PERIOD_VALUES = RENTAL_PERIODS.map((item) => item.value);

export function isRentalPropertyType(value: unknown): value is RentalPropertyTypeValue {
  return typeof value === 'string' && (RENTAL_PROPERTY_TYPE_VALUES as string[]).includes(value);
}

export function isRentalPeriod(value: unknown): value is RentalPeriodValue {
  return typeof value === 'string' && (RENTAL_PERIOD_VALUES as string[]).includes(value);
}

export function rentalPropertyTypeLabel(value: RentalPropertyTypeValue, locale: 'en' | 'ar'): string {
  return RENTAL_PROPERTY_TYPES.find((item) => item.value === value)?.[locale] ?? value;
}

export function rentalPeriodLabel(value: RentalPeriodValue, locale: 'en' | 'ar'): string {
  return RENTAL_PERIODS.find((item) => item.value === value)?.[locale] ?? value;
}

export function isDealType(value: unknown): value is DealTypeValue {
  return value === 'rental' || value === 'resale';
}

export function dealTypeLabel(value: DealTypeValue, locale: 'en' | 'ar'): string {
  return DEAL_TYPES.find((item) => item.value === value)?.[locale] ?? value;
}

// Admin panel is English-only, so these statuses don't need Arabic labels.
export const RENTAL_LISTING_STATUSES: { value: RentalListingStatusValue; label: string }[] = [
  { value: 'pending_review', label: 'Pending review' },
  { value: 'active', label: 'Active' },
  { value: 'rented', label: 'Rented' },
  { value: 'inactive', label: 'Inactive' }
];

const RENTAL_LISTING_STATUS_VALUES = RENTAL_LISTING_STATUSES.map((item) => item.value);

export function isRentalListingStatus(value: unknown): value is RentalListingStatusValue {
  return typeof value === 'string' && (RENTAL_LISTING_STATUS_VALUES as string[]).includes(value);
}

export function rentalListingStatusLabel(value: RentalListingStatusValue): string {
  return RENTAL_LISTING_STATUSES.find((item) => item.value === value)?.label ?? value;
}

export const RENTAL_REQUEST_STATUS_LABELS: Record<RentalRequestStatusValue, string> = {
  pending_review: 'Pending review',
  new: 'New',
  matching: 'Matching',
  matches_sent: 'Matches sent',
  closed: 'Closed',
  expired: 'Expired'
};
