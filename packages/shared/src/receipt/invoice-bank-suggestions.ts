export interface InvoiceBankSuggestion {
  readonly name: string;
  readonly aliases?: readonly string[];
}

export const INVOICE_BANK_SUGGESTIONS: readonly InvoiceBankSuggestion[] = [
  { name: 'Access Bank Limited', aliases: ['access'] },
  { name: 'Citibank Nigeria Limited', aliases: ['citi', 'citibank'] },
  { name: 'Ecobank Nigeria Limited', aliases: ['ecobank'] },
  { name: 'Fidelity Bank Plc', aliases: ['fidelity'] },
  {
    name: 'First Bank of Nigeria Limited',
    aliases: ['fbn', 'firstbank', 'first bank'],
  },
  {
    name: 'First City Monument Bank Limited',
    aliases: ['fcmb', 'first city'],
  },
  { name: 'Globus Bank Limited', aliases: ['globus'] },
  {
    name: 'Guaranty Trust Bank Limited',
    aliases: ['gtb', 'gtbank', 'gtco'],
  },
  { name: 'Jaiz Bank Plc', aliases: ['jaiz'] },
  { name: 'Keystone Bank Limited', aliases: ['keystone'] },
  { name: 'Kuda Microfinance Bank', aliases: ['kuda'] },
  { name: 'Lotus Bank Limited', aliases: ['lotus'] },
  { name: 'Moniepoint Microfinance Bank', aliases: ['moniepoint'] },
  { name: 'OPay Digital Services Limited', aliases: ['opay'] },
  { name: 'Optimus Bank Limited', aliases: ['optimus'] },
  { name: 'PalmPay Limited', aliases: ['palmpay'] },
  { name: 'Parallex Bank Limited', aliases: ['parallex'] },
  { name: 'Polaris Bank Limited', aliases: ['polaris'] },
  { name: 'PremiumTrust Bank Limited', aliases: ['premiumtrust', 'premium'] },
  { name: 'Providus Bank Limited', aliases: ['providus'] },
  { name: 'Signature Bank Limited', aliases: ['signature'] },
  { name: 'Stanbic IBTC Bank Limited', aliases: ['stanbic', 'ibtc'] },
  {
    name: 'Standard Chartered Bank Nigeria Limited',
    aliases: ['scb', 'standard chartered'],
  },
  { name: 'Sterling Bank Limited', aliases: ['sterling'] },
  { name: 'SunTrust Bank Nigeria Limited', aliases: ['suntrust'] },
  { name: 'TAJBank Limited', aliases: ['taj', 'tajbank'] },
  { name: 'Titan Trust Bank Limited', aliases: ['titan'] },
  { name: 'Union Bank of Nigeria Plc', aliases: ['union'] },
  { name: 'United Bank for Africa Plc', aliases: ['uba'] },
  { name: 'Unity Bank Plc', aliases: ['unity'] },
  { name: 'VFD Microfinance Bank', aliases: ['vfd', 'vbank'] },
  { name: 'Wema Bank Plc', aliases: ['wema', 'alat'] },
  { name: 'Zenith Bank Plc', aliases: ['zenith'] },
];
