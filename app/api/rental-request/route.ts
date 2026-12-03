import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientKey } from '@/lib/rate-limit';
import { upsertBrokerByPhone, createRentalRequest } from '@/lib/rental-desk-store';
import { isLocation, type LocationValue } from '@/lib/property-taxonomy';
import {
  isDealType,
  isRentalPeriod,
  isRentalPropertyType,
  type DealTypeValue,
  type RentalPeriodValue,
  type RentalPropertyTypeValue
} from '@/lib/rental-taxonomy';
import { openNdaFor } from '@/lib/nda-store';
import { isEmailShaped, sendEmail, submissionEmailAddresses } from '@/lib/email';
import { adminSubmissionEmail, requestReceivedEmail } from '@/lib/email-templates';

type RentalRequestPayload = {
  name: string;
  phone: string;
  company?: string;
  whatsapp?: string;
  email?: string;
  /** Rental unless the website's form says resale. The app doesn't send it. */
  dealType?: DealTypeValue;
  propertyType: RentalPropertyTypeValue;
  location: LocationValue;
  budgetMin?: number;
  budgetMax?: number;
  bedrooms?: number;
  furnished?: boolean;
  moveInDate?: string;
  rentalPeriod?: RentalPeriodValue;
  notes?: string;
  // The website asks for these; the app doesn't send them yet.
  compoundName?: string;
  code?: string;
  /** The language the form was filled in. The app doesn't send it yet. */
  locale?: 'en' | 'ar';
};

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isOptionalFiniteNumber = (value: unknown) =>
  value === undefined || (typeof value === 'number' && Number.isFinite(value));

function isValidBody(body: unknown): body is RentalRequestPayload {
  if (!body || typeof body !== 'object') return false;
  const value = body as Record<string, unknown>;
  return (
    isNonEmptyString(value.name) &&
    isNonEmptyString(value.phone) &&
    (value.company === undefined || typeof value.company === 'string') &&
    (value.whatsapp === undefined || typeof value.whatsapp === 'string') &&
    (value.email === undefined || typeof value.email === 'string') &&
    (value.dealType === undefined || isDealType(value.dealType)) &&
    isRentalPropertyType(value.propertyType) &&
    isLocation(value.location) &&
    isOptionalFiniteNumber(value.budgetMin) &&
    isOptionalFiniteNumber(value.budgetMax) &&
    isOptionalFiniteNumber(value.bedrooms) &&
    (value.furnished === undefined || typeof value.furnished === 'boolean') &&
    (value.moveInDate === undefined || typeof value.moveInDate === 'string') &&
    (value.rentalPeriod === undefined || isRentalPeriod(value.rentalPeriod)) &&
    (value.notes === undefined || typeof value.notes === 'string') &&
    (value.compoundName === undefined || (typeof value.compoundName === 'string' && value.compoundName.trim().length <= 120)) &&
    (value.code === undefined || (typeof value.code === 'string' && value.code.trim().length <= 60)) &&
    (value.locale === undefined || value.locale === 'en' || value.locale === 'ar')
  );
}

export async function POST(request: NextRequest) {
  const clientKey = `rental-request:${getClientKey(request)}`;
  const rateLimit = checkRateLimit(clientKey);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: 'Too many submissions. Please wait before trying again.' },
      { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  if (!isValidBody(body)) {
    return NextResponse.json({ error: 'Missing or invalid fields.' }, { status: 400 });
  }

  if (!/^[+()0-9\s-]{7,}$/.test(body.phone.trim())) {
    return NextResponse.json({ error: 'Please enter a valid phone number.' }, { status: 400 });
  }

  try {
    const broker = await upsertBrokerByPhone({
      name: body.name.trim(),
      phone: body.phone.trim(),
      company: body.company,
      whatsapp: body.whatsapp,
      email: body.email
    });

    const rentalRequest = await createRentalRequest(broker.id, {
      dealType: body.dealType,
      propertyType: body.propertyType,
      location: body.location,
      budgetMin: body.budgetMin,
      budgetMax: body.budgetMax,
      bedrooms: body.bedrooms,
      furnished: body.furnished,
      moveInDate: body.moveInDate,
      rentalPeriod: body.rentalPeriod,
      notes: body.notes,
      compoundName: body.compoundName,
      code: body.code
    });

    const email = isEmailShaped(body.email) ? body.email.trim() : null;
    const nda = await openNdaFor(
      { rentalRequestId: rentalRequest.id },
      { name: broker.name, company: body.company?.trim() ?? '', phone: broker.phone, email: email ?? '' }
    );

    // After the response, not before it: a slow or failing email must not hold
    // up or fail a request that is already saved.
    const lang = body.locale ?? 'en';
    if (email) {
      void sendEmail(
        requestReceivedEmail({
          to: email,
          lang,
          name: broker.name,
          referenceCode: rentalRequest.referenceCode,
          dealType: rentalRequest.dealType,
          propertyType: body.propertyType,
          location: body.location,
          ndaToken: nda?.token ?? null
        })
      );
    }
    void sendEmail(
      adminSubmissionEmail({
        to: submissionEmailAddresses(),
        kind: 'request',
        name: broker.name,
        phone: broker.phone,
        email,
        dealType: rentalRequest.dealType,
        propertyType: body.propertyType,
        location: body.location,
        referenceCode: rentalRequest.referenceCode,
        details: [
          body.code?.trim() ? `Code: ${body.code.trim()}` : null,
          body.compoundName?.trim() ? `Compound: ${body.compoundName.trim()}` : null
        ].filter((line): line is string => Boolean(line))
      })
    );

    // ndaToken opens the signing page. Absent before migration 007; the form
    // then shows its usual thank-you instead.
    return NextResponse.json(
      { referenceCode: rentalRequest.referenceCode, ndaToken: nda?.token ?? null },
      { status: 201 }
    );
  } catch (error) {
    console.error('Failed to create rental request', error);
    return NextResponse.json({ error: 'Could not submit your request. Please try again.' }, { status: 500 });
  }
}
