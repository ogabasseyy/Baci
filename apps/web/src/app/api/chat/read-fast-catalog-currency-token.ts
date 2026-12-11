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
