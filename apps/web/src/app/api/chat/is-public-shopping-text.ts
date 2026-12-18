import { expandVerifiedFamily } from '@/lib/ekaette-shopping/verifies-family-suffix';
import { hasCatalogProductCue } from './fast-catalog-language';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

// Data minimisation for the initial phone pilot. This set controls which
// vocabulary may leave Baci. Common words can still be names. It never selects an SKU, intent or response.
// Other language stays with Baci's full conversational assistant.
const finishes = `black white red yellow green
pink purple blue silver gold midnight starlight graphite titanium natural desert deep
space gray grey light dark orange coral lavender mint`;
const publicWords = new Set(
  `
a about actually again all also am an and any are as at be between both but by can
could current currently do does for from get give got had has have hello hey hi how i
if in instead into is it its just like look looking me more much my need no not now of
on only or other please pls right same see show should so still tell than that the them
these they this those to too want was we what when which why will with would you your
abeg dey e na una wetin
tecno infinix xiaomi redmi oppo huawei nokia laptops tablets smartphones android want
apple iphone iphones samsung galaxy google pixel phones phone smartphone smartphones
ipad tablet macbook laptop airpods charger case watch plus max pro se mini ultra fold
s fe x xr xs series version model models edition regular base exact one ones first
second original choice last previous selected selection option options configuration
variant change switch different vs versus compare difference differences better best
recommend pick choose buy buying under below over budget cheapest cheaper affordable
price prices pricing costs cost starts naira ngn stock available availability sold out
online listed brand new used condition open box uk refurbished storage capacity space
ram gb tb sim dual esim colour colours color colors finish ${finishes} camera cameras photo photos video
battery health screen display performance gaming flags check avoid advice downsides
`
    .trim()
    .split(/\s+/)
);
const galaxyModel = /^(?:s|a|m|f)\d{1,2}(?:s|e|fe)?$/;
const number = /^(?:\d{1,2}|16|32|64|128|256|512|1024)(?:gb|tb|s|th)?$/;
const catalogueNames = new Set(
  'Apple Samsung Galaxy Google Pixel Infinix Xiaomi Redmi Oppo Huawei Nokia Tecno Watch'.split(
    ' '
  )
);
// This check concerns ambiguous product names only. The recovery
// path already validates numeric context and never uses pilot vocabulary.
export function isUnambiguousProductText(text: string) {
  // Exempt known brand pairs, never a lone brand next to an unknown
  // capitalised word. Lookahead checks overlapping pairs in longer names.
  // Protect recognised model phrases as a unit before checking for names.
  const labels = text
    .replace(/\biPhone (\d{1,2}) Pro Max\b/giu, 'iphone $1 pro max')
    .replace(/\bApple Watch Series (\d{1,2})\b/giu, 'apple watch series $1');
  const pairs = labels.matchAll(
    /\b([A-Z][a-z]+)[\s.,?!'-]+(?=([A-Z][a-z]+)\b)/gu
  );
  for (const [, first, second] of pairs) {
    if (!catalogueNames.has(first) || !catalogueNames.has(second)) return false;
  }
  const value = text.toLowerCase().trim();
  if (!value || /[^a-z0-9\s.,?!'’-]/u.test(value)) return false;
  // A model suffix outside a model reference can be a personal name.
  // Keep ambiguous fragments local even if their component terms are public.
  const tokens = value.split(/[\s.,?!'-]+/).filter(Boolean);
  if (
    tokens.some(
      (token, index) =>
        token === 'max' && !/^(?:pro|xs|\d{1,2})$/.test(tokens[index - 1] ?? '')
    )
  )
    return false;
  return true;
}
export function isPublicShoppingText(
  text: string,
  additional?: ReadonlySet<string>
): boolean {
  if (!isUnambiguousProductText(text)) return false;
  const value = text
    .toLowerCase()
    .trim()
    .replace(/[’]/g, "'")
    .replace(/\bi'm\b/g, 'i am')
    .replace(/\b(don't|doesn't|can't|isn't|aren't)\b/g, 'not')
    .replace(/\b(what|it|that|how|which|there)'s\b/g, '$1 is')
    .replace(/\b(i|we|you|they)'(?:d|ll|ve|re)\b/g, '$1');
  if (
    !value ||
    /\bwill\b(?!\s+(?:i|it|you|they|this|that|the|a|an)\b)/u.test(value) ||
    // An introduction can contain a name even if typed entirely in lowercase.
    /\bi[\s.,?!'-]+am\b(?!\s+looking\s+for\b)/u.test(value) ||
    // Keep possible recipients local, including names made up of common
    // words. Only forward explicit catalogue use cases after "for".
    Array.from(value.matchAll(/\bfor[\s.,?!'-]+([a-z]+)/gu)).some(
      ([, subject]) =>
        !/^(?:photos?|gaming|videos?|an?|the|iphone|phones?|laptops?)$/.test(
          subject
        ) && !additional?.has(subject)
    ) ||
    /\b(?:to|at|from|by)[\s.,?!'-]+(?!(?:buy|choose|pick|avoid|look|check|get|see|the|an?)\b)[a-z]/u.test(
      value
    ) ||
    // Check the complete digit run before discounting labelled capacities.
    // Never hide a split phone number behind a trailing storage unit.
    /\d(?:[\s.,?!'-]*\d){8}/u.test(value) ||
    value
      .replace(/\b(?:16|32|64|128|256|512|1024)\s*gb\b|\b[1248]\s*tb\b/gu, '')
      .replace(/\D/g, '').length > 8
  )
    return false;
  const tokens = value.split(/[\s.,?!'-]+/).filter(Boolean);
  const galaxy = /\b(?:samsung|galaxy)\b/u.test(value);
  return tokens.every(
    (token) =>
      !token ||
      publicWords.has(token) ||
      additional?.has(token) ||
      number.test(token) ||
      (galaxy && galaxyModel.test(token))
  );
}

// Disclosure only. An unfamiliar word no longer rejects an entire turn.
// Only the model decides what to do with the resulting conversation.
const recoveryTerms = new Set(
  `
sizes size capacities finishes colours configurations chosen variants availability
compare compared comparing comparison comparisons recommend recommendation recommended tradeoffs decide deciding
family dad mum parent everyday kids school pictures taking shooting monochrome
photography pictures photos videos record recording edit editing locally local
offline cloud files lots lot games game play long sessions storage camera display
cheaper cheapest savings borrow borrowing credit today alternatives save saving
aside money put shopping before after spend limit per less than needs help works
worth unboxed sealed secondhand look watch for same still care matters down
remaining within pay afford enough changed dropped prefer only later take well
dey make abeg fit wan wey na be small
two three both either neither vs suggest suggesting suggested choosing torn between
life lasting lasts endurance charges charging charged daily routine commute charger electricity
priority priorities tradeoff tradeoffs prefer preferred work workload travel trips days shifts
filming skits outdoors outdoor outside indoors lighting low light moving motion children
portraits zoom recording record shoot heat warm hot reliable power drains cooler brightness
render rendering graphics architecture architectural walkthroughs sustained processing cooling
off grid field journalist editing heavy multitasking apps use uses everyday current switch
memory expandable microsd support update upgrades upgrade features compatible compatibility
fast speed reliable smooth lag longer need want why instead keep exclude except avoid
cannot hardly barely unlikely unsuitable unacceptable unable refuse refuse dislike hate reject never neither nor water resistance resistant waterproof dust splash proof ip68 ip67 5g 4g 3g lte wifi bluetooth nfc wireless stereo speakers audio sound brightness sunlight updates operating system software network coverage connectivity fingerprint face unlock sensor processor speed lag thermal refresh rate resolution panel oled amoled lcd hz durability drop drops scratches repairs repairability resale warranty accessories headphone jack night mode stabilization wide angle ultrawide telephoto optical portrait exposure shutter macro blur sharp detail focus calls music video editing streaming movies creator creation creator school classes notes study reading drawing design compact big large weight slim thin lightweight small power bank fast charging wired reverse support longevity years value reliability reliable repair spare parts hundred thousand million least most minimum maximum min max below above between within over strictly equal exactly around about roughly lower higher smaller larger more fewer less than only even plus including inclusive exclusive greater exceed up beyond anything but excluding not never without no don't doesn't can't shouldn't won't i'm I'd i'll what’s that's same
pick earlier original former latter first last recommendation recommended useful difference
`
    .toLowerCase()
    .replace(/[’‘]/gu, "'")
    .trim()
    .split(/\s+/u)
);
// When part of a message is opaque, detached values have no reliable
// owner. Only independently grounded product statements can supply evidence.
function shoppingStatements(question: string) {
  const statements = question
    .split(/(?<=[?!;]|\.(?!\d))\s*|\n+/u)
    .map((sentence) => {
      const projection = projectTokens(sentence);
      return { sentence, projection };
    });
  if (!statements.some((t) => t.projection.includes('…'))) return statements;
  return statements.filter(
    (t) =>
      hasCatalogProductCue(t.sentence) ||
      matchOgabasseyPhoneModels(t.sentence).length
  );
}
export function publicQuestionProjection(question: string) {
  return (
    shoppingStatements(question)
      .map(({ sentence, projection }) => {
        if (!projection.includes('…')) return projection;
        const models = matchOgabasseyPhoneModels(
          expandVerifiedFamily(sentence)
        );
        return models.length ? models.map((m) => m.model).join(' ') : '…';
      })
      .join(' ')
      .trim() || '…'
  );
}
export function localConfigurationEvidence(question: string) {
  // Keep unknown workloads local while retaining independently measured
  // attributes. Bare numbers never establish a storage requirement.
  return shoppingStatements(question)
    .map(({ sentence }) =>
      projectTokens(sentence).replace(/\b\d+\b(?!\s*(?:gb|tb)\b)/giu, ' ')
    )
    .join(' ');
}
function projectTokens(question: string) {
  // Numeric tokens require their own provenance. A plausible capacity or
  // model number alone is never evidence of a product attribute.
  const normalized = expandVerifiedFamily(question).replace(/[’‘]/gu, "'");
  const models = matchOgabasseyPhoneModels(normalized);
  return normalized.replace(
    /(\b\d{1,8}(?:\.\d{1,2})?\s+(?:naira|ngn)\b|(?:₦|\bNGN)\s*(?:\d{1,6}(?:\.\d{1,2})?[km]|\d{1,3}(?:,\d{3}){1,2}|\d{5,8})\b|\b\d{1,6}(?:\.\d{1,2})?(?:[km]|\s+(?:thousand|million)(?: naira)?)\b|\b\d{1,3}(?:,\d{3}){1,2}\b)|[\p{L}\p{N}]+(?:['’][\p{L}]+)?/giu,
    (part, amount: string | undefined, offset: number) => {
      if (amount) return part;
      const word = part.toLowerCase();
      if (word.endsWith("n't") && !recoveryTerms.has(word)) return 'not';
      return publicWords.has(word) ||
        recoveryTerms.has(word) ||
        (number.test(word) &&
          (/^\d+(?:gb|tb)$/u.test(word) ||
            /^\s*(?:gb|tb)\b/iu.test(
              normalized.slice(offset + part.length)
            ))) ||
        models.some(
          (model) => offset >= model.start && offset + part.length <= model.end
        )
        ? part
        : '…';
    }
  );
}
