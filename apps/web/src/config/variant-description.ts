export const MAX_VARIANT_OPTION_LENGTH = 40;
export const MAX_CAPACITY_INPUT_LENGTH = 180;
export const MAX_VARIANT_DESCRIPTION_LENGTH = 150;

export const touchDisplayPattern =
  /^(?:\d{1,2}(?:\.\d)?(?:-inch|") )?(?:(?:FHD|UHD|QHD|WUXGA|WQXGA)\+? )?(?:(?:4K|\d{3,4}[x×]\d{3,4}) )?(non[- ])?touch(?:screen)?(?: display)?$/i;

// Use option-specific formats rather than copying arbitrary catalog text into JSON-LD.
export const optionPatterns: readonly [string, RegExp][] = [
  [
    'platform',
    /^(?:(?:PlayStation |PS)[45]|(?:Nintendo )?Switch(?: 2)?|Xbox(?: Series [XS])?|Google Stadia)$/i,
  ],
  [
    'connectivity',
    /^(?:Wi-?Fi(?: \+ (?:Cellular|Ethernet))?|[45]G|LTE|GPS(?: \+ (?:Cellular|LTE))?|Bluetooth|Wired|USB-[AC])$/i,
  ],
  ['case_size', /^\d{2}mm$/i],
  ['size', /^(?:\d{2}|\d{1,2}(?:\.\d)?(?:-inch|"|mm))$/i],
  [
    'band',
    /^(?:[A-Za-z]{2,15} ){1,3}(?:Ocean Band|Alpine Loop|Trail Loop|Milanese Loop)$/i,
  ],
  [
    'processor',
    /^(?:(?:\d{1,2}th Gen )?(?:Intel )?(?:Core )?(?:i[3579](?:-\d{4,5}[a-z]{1,2}\d?)?|Ultra [579](?: \d{3}[a-z])?)(?:[ -]\d{1,2}th Gen)?|M[1-9](?: Pro| Max)?(?: \d{1,2}-core)?)$/i,
  ],
  ['band_size', /^(?:XS|S|M|L|XL)$/i],
  ['region', /^(?:Japan|Europe|US|UK)$/i],
  ['series', /^(?:Real|Crystal) UHD$/i],
  ['generation', /^(?:1st|2nd|3rd|\d{1,2}th) Generation$/i],
  ['model', /^(?:Lite|Standard - Extended Battery|Fat|Slim(?: Digital)?)$/i],
  ['compatibility', /^Galaxy Z Fold\d{1,2}(?: Ultra)?$/i],
  ['touchbar', /^(?:Non-)?TouchBar$/i],
  ['keyboard', /^(?:With|Without|(?:RGB )?Backlit) Keyboard$/i],
  ['chip_configuration', /^\d{1,2}-core CPU and \d{1,2}-core GPU$/i],
  [
    'display_type',
    /^(?:\d{1,2}(?:\.\d)?(?:-inch|") )?(?:\d{2,3}Hz )?(?:FHD|UHD|QHD|WUXGA|WQXGA)\+?(?: IPS| Touchscreen| Non-Touch)?(?: Display)?$/i,
  ],
  [
    'gpu',
    /^(?:\d{1,2}GB (?:NVIDIA (?:GeForce )?)?RTX \d{4}(?: Ti)?|Integrated|Intel Iris Xe) Graphics$/i,
  ],
  ['wattage', /^\d{1,3}(?:\.\d)?W$/i],
  ['plug_type', /^(?:UK 3-Pin|EU 2-Pin)$/i],
  ['device_count', /^(?:1 Device|[2-9] Devices)$/i],
  ['format', /^Digital code$/i],
  ['charging_case', /^(?:USB-C|Wireless) Charging Case$/i],
  ['glass', /^(?:Nano-texture|Standard) glass$/i],
  ['connector', /^(?:Lightning|USB-C)$/i],
];
