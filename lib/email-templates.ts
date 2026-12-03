import { SITE_URL } from './site-content';
import { locationLabel, type LocationValue } from './property-taxonomy';
import { dealTypeLabel, rentalPropertyTypeLabel, type DealTypeValue, type RentalPropertyTypeValue } from './rental-taxonomy';
import type { Email } from './email';
import type { FollowUpText } from './follow-up-emails';

/**
 * The emails the site sends. Guests get both languages in one message, the one
 * they used on the site first: nothing about an email address says which
 * language its owner reads. Staff notifications are English, like the admin.
 */

type Lang = 'en' | 'ar';

function escape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const FONT = 'Helvetica, Arial, sans-serif';
const FONT_AR = 'Tahoma, Arial, sans-serif';

function button(href: string, label: string): string {
  return `<a href="${escape(href)}" style="display:inline-block;background:#D9B355;color:#231F20;text-decoration:none;font-weight:bold;font-size:14px;letter-spacing:1px;padding:12px 22px;border-radius:999px;">${escape(label)}</a>`;
}

/** One language's part of a message: paragraphs, then an optional button. */
type Part = { paragraphs: string[]; action?: { href: string; label: string }; footnote?: string };

function partHtml(part: Part, lang: Lang): string {
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const align = lang === 'ar' ? 'right' : 'left';
  const font = lang === 'ar' ? FONT_AR : FONT;
  const paragraphs = part.paragraphs
    .map((text) => `<p style="margin:0 0 14px;">${escape(text)}</p>`)
    .join('');
  const action = part.action ? `<p style="margin:20px 0 14px;">${button(part.action.href, part.action.label)}</p>` : '';
  const footnote = part.footnote
    ? `<p style="margin:0;color:#A39D94;font-size:13px;">${escape(part.footnote)}</p>`
    : '';
  return `<div dir="${dir}" style="text-align:${align};font-family:${font};color:#F2EEE6;font-size:15px;line-height:1.65;">${paragraphs}${action}${footnote}</div>`;
}

function layout(parts: { lang: Lang; part: Part }[]): string {
  const body = parts
    .map(({ lang, part }, index) =>
      (index > 0 ? '<hr style="border:none;border-top:1px solid #3d3637;margin:24px 0;">' : '') + partHtml(part, lang)
    )
    .join('');
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f1ea;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#231F20;border-radius:16px;">
<tr><td style="padding:28px 28px 6px;font-family:${FONT};color:#D9B355;font-size:13px;letter-spacing:5px;">GOLD</td></tr>
<tr><td style="padding:12px 28px 30px;">${body}</td></tr>
</table>
<p style="margin:16px 0 0;font-family:${FONT};color:#8a847c;font-size:12px;">GOLD Investment Opportunities · <a href="${SITE_URL}" style="color:#8a847c;">gold-eg.com</a></p>
</td></tr></table></body></html>`;
}

function partText(part: Part): string {
  return [
    ...part.paragraphs,
    ...(part.action ? [`${part.action.label}: ${part.action.href}`] : []),
    ...(part.footnote ? [part.footnote] : [])
  ].join('\n\n');
}

function bilingual(first: Lang, parts: Record<Lang, Part>, subjects: Record<Lang, string>): Omit<Email, 'to'> {
  const order: Lang[] = first === 'ar' ? ['ar', 'en'] : ['en', 'ar'];
  return {
    subject: subjects[first],
    html: layout(order.map((lang) => ({ lang, part: parts[lang] }))),
    text: order.map((lang) => partText(parts[lang])).join('\n\n—\n\n')
  };
}

export function ndaUrl(token: string, lang: Lang): string {
  return `${SITE_URL}/${lang}/nda/${token}`;
}

/** To a broker, after "Request a unit". */
export function requestReceivedEmail(input: {
  to: string;
  lang: Lang;
  name: string;
  referenceCode: string;
  dealType: DealTypeValue;
  propertyType: RentalPropertyTypeValue;
  location: LocationValue;
  ndaToken: string | null;
}): Email {
  // A rental reads as before; a resale says so first.
  const unit = (lang: Lang) =>
    `${input.dealType === 'resale' ? `${dealTypeLabel('resale', lang)} · ` : ''}${rentalPropertyTypeLabel(input.propertyType, lang)} — ${locationLabel(input.location, lang)}`;
  const sign = (lang: Lang) =>
    input.ndaToken
      ? {
          action: {
            href: ndaUrl(input.ndaToken, lang),
            label: lang === 'ar' ? 'وقّع الاتفاقية' : 'Sign the agreement'
          },
          footnote:
            lang === 'ar'
              ? 'إذا كنت قد وقّعتها بالفعل، فلا داعي لأي شيء آخر.'
              : 'If you have already signed it, there is nothing else to do.'
        }
      : {};
  return {
    to: input.to,
    ...bilingual(
      input.lang,
      {
        en: {
          paragraphs: [
            `Hello ${input.name},`,
            `Thank you. GOLD's team has your request: ${unit('en')}, reference ${input.referenceCode}. We will contact you on WhatsApp with units that match.`,
            ...(input.ndaToken ? ['Next step: sign GOLD’s confidentiality agreement.'] : [])
          ],
          ...sign('en')
        },
        ar: {
          paragraphs: [
            `مرحباً ${input.name}،`,
            `شكراً لك. وصل طلبك إلى فريق جولد: ${unit('ar')}، المرجع ${input.referenceCode}. سنتواصل معك على واتساب بالوحدات المناسبة.`,
            ...(input.ndaToken ? ['الخطوة التالية: وقّع اتفاقية السرية الخاصة بجولد.'] : [])
          ],
          ...sign('ar')
        }
      },
      {
        en: `We received your request · ${input.referenceCode}`,
        ar: `استلمنا طلبك · ${input.referenceCode}`
      }
    )
  };
}

/** To an owner, after "List your property". */
export function listingReceivedEmail(input: {
  to: string;
  lang: Lang;
  name: string;
  propertyType: RentalPropertyTypeValue;
  location: LocationValue;
  ndaToken: string | null;
}): Email {
  const unit = (lang: Lang) =>
    `${rentalPropertyTypeLabel(input.propertyType, lang)} — ${locationLabel(input.location, lang)}`;
  const sign = (lang: Lang) =>
    input.ndaToken
      ? {
          action: {
            href: ndaUrl(input.ndaToken, lang),
            label: lang === 'ar' ? 'وقّع الاتفاقية' : 'Sign the agreement'
          },
          footnote:
            lang === 'ar'
              ? 'إذا كنت قد وقّعتها بالفعل، فلا داعي لأي شيء آخر.'
              : 'If you have already signed it, there is nothing else to do.'
        }
      : {};
  return {
    to: input.to,
    ...bilingual(
      input.lang,
      {
        en: {
          paragraphs: [
            `Hello ${input.name},`,
            `Thank you for listing your property with GOLD: ${unit('en')}. Our team reviews every listing before it goes live, and will contact you on WhatsApp.`,
            ...(input.ndaToken ? ['Next step: sign GOLD’s confidentiality agreement.'] : [])
          ],
          ...sign('en')
        },
        ar: {
          paragraphs: [
            `مرحباً ${input.name}،`,
            `شكراً لعرض عقارك مع جولد: ${unit('ar')}. يراجع فريقنا كل عقار قبل نشره، وسنتواصل معك على واتساب.`,
            ...(input.ndaToken ? ['الخطوة التالية: وقّع اتفاقية السرية الخاصة بجولد.'] : [])
          ],
          ...sign('ar')
        }
      },
      {
        en: 'We received your property listing',
        ar: 'استلمنا عرض عقارك'
      }
    )
  };
}

/**
 * To an owner or broker staff ticked on the Rental Desk. The words come from
 * lib/follow-up-emails.ts, where the admin's preview reads them too.
 */
export function followUpEmail(to: string, message: FollowUpText): Email {
  const parts = message.parts.map(({ lang, paragraphs, footnote }) => ({ lang, part: { paragraphs, footnote } }));
  return {
    to,
    subject: message.subject,
    html: layout(parts),
    text: parts.map(({ part }) => partText(part)).join('\n\n—\n\n')
  };
}

const ADMIN_RENTAL_DESK = `${SITE_URL}/goldenadmin2026/rental-desk`;

function adminEmail(to: string | string[], subject: string, lines: string[], action: { href: string; label: string }): Email {
  const part: Part = { paragraphs: lines, action };
  return { to, subject, html: layout([{ lang: 'en', part }]), text: partText(part) };
}

/** To GOLD staff, when a request or a listing arrives. */
export function adminSubmissionEmail(input: {
  to: string | string[];
  kind: 'request' | 'listing';
  name: string;
  phone: string;
  email: string | null;
  /** Rental or resale. */
  dealType?: DealTypeValue;
  propertyType: RentalPropertyTypeValue;
  location: LocationValue;
  referenceCode?: string;
  /** More about it, one line each: the code, the compound, a resale's amounts. */
  details?: string[];
}): Email {
  const what = `${rentalPropertyTypeLabel(input.propertyType, 'en')} — ${locationLabel(input.location, 'en')}`;
  const listing = `${input.dealType === 'resale' ? 'resale' : 'rental'} listing`;
  const request = `${input.dealType === 'resale' ? 'resale' : 'rental'} request`;
  return adminEmail(
    input.to,
    input.kind === 'request'
      ? `To approve: new ${request} ${input.referenceCode ?? ''} · ${input.name}`
      : `To approve: new ${listing} · ${input.name}`,
    [
      input.kind === 'request' ? `New ${request}${input.referenceCode ? ` (${input.referenceCode})` : ''}.` : `New ${listing}.`,
      `${input.name} · ${input.phone}${input.email ? ` · ${input.email}` : ''}`,
      what,
      ...(input.details ?? []),
      'It is waiting for you on the Rental Desk. Approve or reject it there.'
    ],
    { href: ADMIN_RENTAL_DESK, label: 'Approve or reject' }
  );
}

/** To GOLD staff, when someone signs the agreement. */
export function adminNdaSignedEmail(input: {
  to: string | string[];
  ndaId: string;
  name: string;
  method: 'drawn' | 'uploaded';
  /** The signed PDF, attached when it could be made. */
  pdf?: { filename: string; content: string } | null;
}): Email {
  const email = adminEmail(
    input.to,
    `Agreement signed · ${input.name}`,
    [
      `${input.name} signed GOLD’s confidentiality agreement${input.method === 'drawn' ? ' on screen' : ' and uploaded the signed copy'}.`,
      ...(input.pdf ? ['The signed agreement is attached as a PDF.'] : [])
    ],
    { href: `${SITE_URL}/goldenadmin2026/nda/${input.ndaId}`, label: 'View the agreement' }
  );
  return input.pdf ? { ...email, attachments: [input.pdf] } : email;
}

// ---------------------------------------------------------------------------
// The owner–broker chat. Each person gets their own private link; the emails
// never carry the other side's details, only a role and the unit.
// ---------------------------------------------------------------------------

export function chatUrl(token: string, lang: Lang): string {
  return `${SITE_URL}/${lang}/chat/${token}`;
}

type ChatUnit = { propertyType: RentalPropertyTypeValue; location: LocationValue };

const chatUnit = (unit: ChatUnit, lang: Lang) =>
  `${rentalPropertyTypeLabel(unit.propertyType, lang)} — ${locationLabel(unit.location, lang)}`;

const CHAT_LINK_NOTE: Record<Lang, string> = {
  en: 'This link is yours alone. Please don’t forward it.',
  ar: 'هذا الرابط خاص بك وحدك. من فضلك لا تُرسله لأحد.'
};

/** To the owner and the broker, when staff send a match and its chat opens. */
export function chatOpenedEmail(input: {
  to: string;
  side: 'owner' | 'broker';
  name: string;
  token: string;
  unit: ChatUnit;
  referenceCode: string;
}): Email {
  const open = (lang: Lang) => ({
    href: chatUrl(input.token, lang),
    label: lang === 'ar' ? 'افتح المحادثة' : 'Open the chat'
  });
  const parts: Record<Lang, Part> =
    input.side === 'broker'
      ? {
          en: {
            paragraphs: [
              `Hello ${input.name},`,
              `GOLD has sent you a unit for your request ${input.referenceCode}: ${chatUnit(input.unit, 'en')}. You can now chat with the owner on GOLD’s site.`,
              'Your phone number and email stay private, and GOLD’s team can read the chat.'
            ],
            action: open('en'),
            footnote: CHAT_LINK_NOTE.en
          },
          ar: {
            paragraphs: [
              `مرحباً ${input.name}،`,
              `أرسلت لك جولد وحدة لطلبك ${input.referenceCode}: ${chatUnit(input.unit, 'ar')}. يمكنك الآن التحدث مع المالك على موقع جولد.`,
              'رقم هاتفك وبريدك الإلكتروني يبقيان خاصين، ويمكن لفريق جولد قراءة المحادثة.'
            ],
            action: open('ar'),
            footnote: CHAT_LINK_NOTE.ar
          }
        }
      : {
          en: {
            paragraphs: [
              `Hello ${input.name},`,
              `GOLD has shared your property (${chatUnit(input.unit, 'en')}) with a broker looking for a unit like it. If they have questions, they will write to you in a private chat on GOLD’s site.`,
              'Your phone number and email stay private, and GOLD’s team can read the chat.'
            ],
            action: open('en'),
            footnote: CHAT_LINK_NOTE.en
          },
          ar: {
            paragraphs: [
              `مرحباً ${input.name}،`,
              `شاركت جولد عقارك (${chatUnit(input.unit, 'ar')}) مع وسيط يبحث عن وحدة مثله. إذا كانت لديه أسئلة، سيكتب لك في محادثة خاصة على موقع جولد.`,
              'رقم هاتفك وبريدك الإلكتروني يبقيان خاصين، ويمكن لفريق جولد قراءة المحادثة.'
            ],
            action: open('ar'),
            footnote: CHAT_LINK_NOTE.ar
          }
        };
  return {
    to: input.to,
    ...bilingual('en', parts, {
      en: input.side === 'broker' ? `Chat with the owner · ${input.referenceCode}` : 'A broker may write to you about your property',
      ar: input.side === 'broker' ? `تحدّث مع المالك · ${input.referenceCode}` : 'قد يكتب لك وسيط بخصوص عقارك'
    })
  };
}

const CHAT_SENDER_LABEL: Record<'owner' | 'broker' | 'staff', Record<Lang, string>> = {
  owner: { en: 'the owner', ar: 'المالك' },
  broker: { en: 'the broker', ar: 'الوسيط' },
  staff: { en: 'GOLD’s team', ar: 'فريق جولد' }
};

/** To the owner or broker, when the other side (or GOLD) writes and they aren't on the chat. */
export function chatMessageEmail(input: {
  to: string;
  name: string;
  token: string;
  unit: ChatUnit;
  from: 'owner' | 'broker' | 'staff';
}): Email {
  const part = (lang: Lang): Part => ({
    paragraphs: [
      lang === 'ar' ? `مرحباً ${input.name}،` : `Hello ${input.name},`,
      lang === 'ar'
        ? `لديك رسالة جديدة من ${CHAT_SENDER_LABEL[input.from].ar} بخصوص ${chatUnit(input.unit, 'ar')}.`
        : `You have a new message from ${CHAT_SENDER_LABEL[input.from].en} about ${chatUnit(input.unit, 'en')}.`
    ],
    action: { href: chatUrl(input.token, lang), label: lang === 'ar' ? 'اقرأ ورُدّ' : 'Read and reply' },
    footnote: lang === 'ar' ? 'رُدّ داخل المحادثة، وليس على هذا البريد.' : 'Reply in the chat, not to this email.'
  });
  return {
    to: input.to,
    ...bilingual('en', { en: part('en'), ar: part('ar') }, {
      en: `New message about ${chatUnit(input.unit, 'en')}`,
      ar: `رسالة جديدة بخصوص ${chatUnit(input.unit, 'ar')}`
    })
  };
}

/** To GOLD staff, when a broker writes about one of GOLD's own units: staff are its owner side. */
export function adminChatMessageEmail(input: { to: string | string[]; referenceCode: string; unit: ChatUnit }): Email {
  return adminEmail(
    input.to,
    `New chat message · ${input.referenceCode}`,
    [
      `The broker on ${input.referenceCode} wrote in the chat about GOLD’s own unit: ${chatUnit(input.unit, 'en')}.`,
      'Reply as GOLD under Chats on the Rental Desk.'
    ],
    { href: `${ADMIN_RENTAL_DESK}#rental-desk-chats`, label: 'Open the Rental Desk' }
  );
}
