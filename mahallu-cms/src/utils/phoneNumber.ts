/**
 * Phone numbers of any country: the one form they are stored in, and how typed text becomes it.
 *
 * SHARED FILE. An identical copy lives in both projects:
 *   mahallu-api/src/shared/phoneNumber.ts
 *   mahallu-cms/src/utils/phoneNumber.ts
 * `phoneNumber.test.ts` in the API fails when the two differ, so edit one and copy it over.
 *
 * Stored form:
 *   - an Indian number is its bare ten digits, "9876543210", as every number here has always been;
 *   - any other is "+", the calling code and the number, "+971501234567". The "+" is never dropped: without it
 *     Singapore's +65 9123 4567 reads as the Indian number 6591234567.
 */

export interface PhoneCountry {
  /** ISO 3166 code: 'IN'. */
  iso: string;
  /** Calling code: '91'. */
  dial: string;
  /** How many digits a landline or mobile number has after the calling code. */
  lengths: number[];
}

/**
 * ISO code : calling code : number lengths, from Google's libphonenumber data (December 2026). Where countries
 * share a calling code, the first one listed stands for a number whose country was not chosen by hand.
 */
const TABLE =
  'IN:91:10 US:1:10 CA:1:10 GB:44:9,10 RU:7:10 AU:61:9 NO:47:8 IT:39:6,7,8,9,10,11,12 FI:358:5,6,7,8,9,10 ' +
  'MA:212:9 RE:262:9 GP:590:9 CW:599:7,8 ' +
  'AD:376:6,9 AE:971:8,9 AF:93:9 AG:1:10 AI:1:10 AL:355:8,9 AM:374:8 AO:244:9 AR:54:10,11 AS:1:10 ' +
  'AT:43:4,5,6,7,8,9,10,11,12,13 AW:297:7 AX:358:6,7,8,9,10 AZ:994:9 BA:387:8,9 BB:1:10 BD:880:6,7,8,9,10 ' +
  'BE:32:8,9 BF:226:8 BG:359:6,7,8,9 BH:973:8 BI:257:8 BJ:229:10 BL:590:9 BM:1:10 BN:673:7 BO:591:8 BQ:599:7 ' +
  'BR:55:10,11 BS:1:10 BT:975:7,8 BW:267:7,8 BY:375:9 BZ:501:7 CC:61:9 CD:243:7,8,9,10 CF:236:8 CG:242:9 ' +
  'CH:41:9 CI:225:10 CK:682:5 CL:56:9 CM:237:9 CN:86:7,8,9,10,11 CO:57:8,10 CR:506:8 CU:53:6,7,8,10 CV:238:7 ' +
  'CX:61:9 CY:357:8 CZ:420:9 DE:49:5,6,7,8,9,10,11,12,13 DJ:253:8 DK:45:8 DM:1:10 DO:1:10 DZ:213:8,9 EC:593:8,9 ' +
  'EE:372:7,8 EG:20:8,9,10 EH:212:9 ER:291:7 ES:34:9 ET:251:9 FJ:679:7 FK:500:5 FM:691:7 FO:298:6 FR:33:9 ' +
  'GA:241:7,8 GD:1:10 GE:995:9 GF:594:9 GG:44:10 GH:233:9 GI:350:8 GL:299:6 GM:220:7,9 GN:224:8,9 GQ:240:9 ' +
  'GR:30:10 GT:502:8 GU:1:10 GW:245:9 GY:592:7 HK:852:8 HN:504:8 HR:385:8,9 HT:509:8 HU:36:8,9 ' +
  'ID:62:7,8,9,10,11,12 IE:353:7,8,9,10 IL:972:8,9 IM:44:10 IO:246:7 IQ:964:8,9,10 IR:98:10 IS:354:7,9 JE:44:10 ' +
  'JM:1:10 JO:962:8,9 JP:81:9,10 KE:254:7,8,9 KG:996:9 KH:855:8,9 KI:686:5,8 KM:269:7 KN:1:10 KP:850:8,10 ' +
  'KR:82:8,9,10 KW:965:8 KY:1:10 KZ:7:10 LA:856:8,9,10 LB:961:7,8 LC:1:10 LI:423:7,9 LK:94:9 LR:231:7,8,9 ' +
  'LS:266:8 LT:370:8 LU:352:4,5,6,7,8,9,10,11 LV:371:8 LY:218:9 MC:377:8,9 MD:373:8 ME:382:8 MF:590:9 MG:261:9 ' +
  'MH:692:7 MK:389:8 ML:223:8 MM:95:6,7,8,9,10 MN:976:8,9,10 MO:853:8 MP:1:10 MQ:596:9 MR:222:8 MS:1:10 MT:356:8 ' +
  'MU:230:7,8 MV:960:7 MW:265:7,9 MX:52:10 MY:60:8,9,10 MZ:258:8,9 NA:264:8,9 NC:687:6 NE:227:8 NF:672:6 ' +
  'NG:234:10 NI:505:8 NL:31:9,11 NP:977:8,10 NR:674:7 NU:683:4,7 NZ:64:8,9,10 OM:968:8 PA:507:7,8 PE:51:8,9 ' +
  'PF:689:8 PG:675:7,8 PH:63:8,9,10 PK:92:9,10 PL:48:9 PM:508:6,9 PR:1:10 PS:970:8,9 PT:351:9 PW:680:7 ' +
  'PY:595:7,8,9 QA:974:8 RO:40:9 RS:381:7,8,9,10,11,12 RW:250:8,9 SA:966:9 SB:677:5,7 SC:248:7 SD:249:9 ' +
  'SE:46:7,8,9 SG:65:8 SH:290:4,5 SI:386:8 SJ:47:8 SK:421:9 SL:232:8 SM:378:8,10 SN:221:9 SO:252:6,7,8,9 ' +
  'SR:597:6,7 SS:211:9 ST:239:7 SV:503:8 SX:1:10 SY:963:8,9 SZ:268:8 TC:1:10 TD:235:8 TG:228:8 TH:66:8,9 ' +
  'TJ:992:9 TK:690:4,5,6,7 TL:670:7,8 TM:993:8 TN:216:8 TO:676:5,7 TR:90:10 TT:1:10 TV:688:5,6,7 TW:886:8,9 ' +
  'TZ:255:9 UA:380:9 UG:256:9 UY:598:8 UZ:998:9 VA:39:6,7,8,9,10,11 VC:1:10 VE:58:10 VG:1:10 VI:1:10 VN:84:9,10 ' +
  'VU:678:5,7 WF:681:6 WS:685:5,6,7,10 XK:383:8,9,10,11,12 YE:967:7,8,9 YT:262:9 ZA:27:9 ZM:260:9 ZW:263:9';

export const PHONE_COUNTRIES: PhoneCountry[] = TABLE.split(' ').map((entry) => {
  const [iso, dial, lengths] = entry.split(':');
  return { iso, dial, lengths: lengths.split(',').map(Number) };
});

export const HOME_COUNTRY = 'IN';
const HOME_DIGITS = 10;
/** The most digits an international number has, calling code included (E.164). */
const MAX_DIGITS = 15;

const byIso = new Map(PHONE_COUNTRIES.map((c) => [c.iso, c]));

/** Here a leading 0 is part of the number. Everywhere else it is only dialled inside the country. */
const KEEPS_ZERO = new Set(['IT', 'VA', 'SM', 'CI', 'CG', 'GA', 'BJ', 'BF', 'NC', 'NE', 'TO']);
const withoutTrunkZero = (country: PhoneCountry, national: string): string =>
  KEEPS_ZERO.has(country.iso) ? national : national.replace(/^0+/, '');

/** Calling codes never start with one another, so at most one matches. `chosen` wins among those that share it. */
const countryOf = (digits: string, chosen?: string): PhoneCountry | undefined => {
  const preferred = chosen ? byIso.get(chosen) : undefined;
  if (preferred && digits.startsWith(preferred.dial)) return preferred;
  return PHONE_COUNTRIES.find((c) => digits.startsWith(c.dial));
};

/** Spaces, brackets, dots, dashes, and the invisible direction marks that come along with a pasted contact. */
const SEPARATORS = /[\s().\-\u2010-\u2015\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * The stored form of a typed, pasted or imported number, or undefined when it is not a full number. Without a "+"
 * (or "00") a number is Indian: ten digits, with or without a leading 0 or 91.
 */
export const normalizePhone = (input: unknown): string | undefined => {
  const text = String(input ?? '').replace(SEPARATORS, '');
  if (/^\d{10}$/.test(text)) return text;
  if (/^(?:91|0)\d{10}$/.test(text)) return text.slice(-HOME_DIGITS);

  const digits = /^(?:\+|00)(\d+)$/.exec(text)?.[1];
  const country = digits ? countryOf(digits) : undefined;
  if (!digits || !country) return undefined;
  const national = withoutTrunkZero(country, digits.slice(country.dial.length));
  if (!country.lengths.includes(national.length) || country.dial.length + national.length > MAX_DIGITS) return undefined;
  return country.iso === HOME_COUNTRY ? national : `+${country.dial}${national}`;
};

/** True for a full number already in its stored form. */
export const isStoredPhone = (value: unknown): boolean => {
  const text = String(value ?? '');
  return text !== '' && normalizePhone(text) === text;
};

/** What to say about a number that is not a full one. */
export const phoneMessage = (value: unknown, label = 'phone number'): string =>
  /^\+(?!91)/.test(String(value ?? '').trim())
    ? `Please enter a valid ${label} for the selected country.`
    : `Please enter a 10-digit ${label}.`;

/** A stored (or half-typed) number as its country and the digits after the calling code. */
export const splitPhone = (value: string, chosen: string = HOME_COUNTRY): { iso: string; national: string } => {
  if (!value) return { iso: chosen, national: '' };
  const digits = value.replace(/\D/g, '');
  const country = value.startsWith('+') ? countryOf(digits, chosen) : undefined;
  return country ? { iso: country.iso, national: digits.slice(country.dial.length) } : { iso: HOME_COUNTRY, national: digits };
};

/** The reverse of splitPhone: what is typed so far for a country, in the stored form's shape. */
export const joinPhone = (iso: string, typed: string): string => {
  const digits = typed.replace(/\D/g, '');
  const country = byIso.get(iso);
  if (!country || iso === HOME_COUNTRY) return digits.slice(0, HOME_DIGITS);
  const national = withoutTrunkZero(country, digits).slice(0, MAX_DIGITS - country.dial.length);
  return national ? `+${country.dial}${national}` : '';
};

/** Digits with the calling code and no "+", as wa.me links take them: "919876543210", "971501234567". */
export const internationalDigits = (value: string): string => {
  const phone = normalizePhone(value) ?? value;
  const digits = phone.replace(/\D/g, '');
  return phone.startsWith('+') || digits.length !== HOME_DIGITS ? digits : `91${digits}`;
};
