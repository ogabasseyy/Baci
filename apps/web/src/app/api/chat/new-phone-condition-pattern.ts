export const NEW_PHONE_CONDITION =
  /\b(?:brand[ -]+new|new)\b(?!\s+(?:features?|specs?|specifications?|upgrades?|improvements?|changes?|updates?|processors?|chipsets?|cameras?|batter(?:y|ies)|displays?|colors?|colours?)\b)/gi;

export const USED_CONDITION =
  /\b(?:used(?!\s+(?:as(?![ -]is\b|\s+well\s+as\s+(?:brand[ -]+new|new|open[ -]?box)\b)|in|by|for|on|to|with)\b)|pre[ -]?owned|second[ -]?hand|like[ -]+new)\b/gi;
