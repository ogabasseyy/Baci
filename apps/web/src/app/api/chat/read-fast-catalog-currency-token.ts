const SYMBOL_CODES: Readonly<Record<string, string>> = {
  $: 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '₹': 'INR',
  '₩': 'KRW',
};
const AMBIGUOUS_WORD_CODES = new Set(
  'ALL TOP TRY PEN MOP COP MAD BOB GEL SOS CUP BAM RUB'.split(' ')
);
const PRODUCT_QUALIFIERS: Readonly<Record<string, RegExp>> = {
  AMD: /^\s+(?:ryzen|athlon|epyc|threadripper|radeon|processors?|cpus?|gpus?|graphics|chips?|chipsets?|powered)\b/i,
  CAD: /^\s+(?:software|apps?|applications?|design|work|workstations?|modeling|modelling|drafting|rendering)\b/i,
};
type CurrencyToken = { length: number; code?: string; ambiguous?: boolean };
const CURRENCY_CODES = new Set(
  'AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BOV BRL BSD BTN BWP BYN BZD CAD CDF CHE CHF CHW CLF CLP CNY COP COU CRC CUC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD USN UYI UYU UYW UZS VED VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWL'.split(
    ' '
  )
);

/** Identify currency immediately attached to an amount, without converting it. */
export function readFastCatalogCurrencyToken(
  text: string,
  includeNaira = false
): CurrencyToken | undefined {
  const symbol = /^\s*(\p{Sc})/u.exec(text);
  if (symbol) {
    if (symbol[1] === '₦')
      return includeNaira
        ? { length: symbol[0].length, code: 'NGN' }
        : undefined;
    const code = SYMBOL_CODES[symbol[1]];
    return { length: symbol[0].length, code };
  }
  const word = /^\s*([A-Za-z]{3,})(?=\b|\d)/.exec(text);
  if (!word) return undefined;
  const raw = word[1];
  const code = raw.toUpperCase();
  if (
    raw !== 'ALL' &&
    code === 'ALL' &&
    /^\s+(?:brands?|models?)\b/i.test(text.slice(word[0].length))
  )
    return undefined;
  if (PRODUCT_QUALIFIERS[code]?.test(text.slice(word[0].length)))
    return undefined;
  if (code === 'NGN' || code === 'NAIRA')
    return includeNaira ? { length: word[0].length, code: 'NGN' } : undefined;
  if (CURRENCY_CODES.has(code))
    return {
      length: word[0].length,
      code,
      ambiguous: raw !== code && AMBIGUOUS_WORD_CODES.has(code),
    };
  if (
    /^(?:dollars?|pounds?|euros?|yen|yuan|rupees?|kobo|pesos?|cedis?|dirhams?|francs?|shillings?|won|rands?|dinars?)$/i.test(
      raw
    )
  )
    return { length: word[0].length };
  return undefined;
}

export const FAST_CATALOG_AMOUNT =
  /^\s*(?:(₦|ngn\s*|n(?=\d))\s*)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s*(million|thousand|[km]))?(?:\s*(naira|ngn|₦))?(?![\p{L}\p{N}_]|[,.]\d)/iu;

/** Read adjacent currency qualifiers without consuming product preferences. */
export function readFastCatalogCurrencySuffix(text: string): {
  length: number;
  tokens: CurrencyToken[];
  boundaries: number[];
} {
  let length = 0;
  const tokens: CurrencyToken[] = [];
  const boundaries = [0];
  for (let count = 0; count <= 4; count++) {
    const tail = text.slice(length);
    if (
      /^\s{0,64}(?:(?:converted|convert)\s{1,32}(?:to|into)|(?:denominated|priced|payable|charged|quoted|listed)\s{1,32}in)\b/iu.test(
        tail
      )
    ) {
      tokens.push({ length: 0, ambiguous: true });
      break;
    }
    const prefix =
      /^(?:\s{0,64})(?:[-,;:./–—]{1,3}\s{0,64})?(?:in\s{1,64})?(?:([([])\s{0,64})?/iu.exec(
        tail
      );
    if (!prefix) break;
    const crossesSentence = prefix[0].includes('.');
    const rest = tail.slice(prefix[0].length);
    if (/^\s/u.test(rest)) {
      if (!crossesSentence) tokens.push({ length: 0, ambiguous: true });
      break;
    }
    const qualifiedDollar =
      /^(?:(?:[\p{L}.]{1,20}\s{1,32}){1,3}dollars?\b|[a-z]{1,4}\$)/iu.exec(
        rest
      );
    const token = qualifiedDollar
      ? { length: qualifiedDollar[0].length }
      : readFastCatalogCurrencyToken(rest, true);
    if (!token || (crossesSentence && token.ambiguous)) break;
    if (count === 4) {
      tokens.push({ length: 0, ambiguous: true });
      break;
    }
    let consumed = prefix[0].length + token.length;
    if (prefix[1]) {
      const closer = prefix[1] === '(' ? ')' : ']';
      const closing = /^\s{0,64}[)\]]/u.exec(tail.slice(consumed));
      if (!closing?.[0].endsWith(closer)) {
        tokens.push({ length: 0, ambiguous: true });
        break;
      }
      consumed += closing[0].length;
    }
    // A standalone denomination can correct an amount across a full stop.
    if (
      crossesSentence &&
      !/^\s*(?:only\s*)?[.!?'"”’)\]]*$/iu.test(tail.slice(consumed))
    )
      break;
    tokens.push(token);
    length += consumed;
    boundaries.push(length);
  }
  return { length, tokens, boundaries };
}
