export type Finding = { kind: string };

const B = "(?<![A-Za-z0-9])";

/** Shapes that are secrets wherever they appear. */
const SHAPES: [kind: string, pattern: RegExp][] = [
  ["private key", /-----BEGIN (?:[A-Z0-9]{1,12} ){0,3}PRIVATE KEY(?: BLOCK)?-----/],
  ["API key", new RegExp(`${B}sk-(?=[A-Za-z0-9_-]{0,200}\\d)[A-Za-z0-9_-]{20,}`)],
  ["GitHub token", new RegExp(`${B}(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})`)],
  ["GitLab token", new RegExp(`${B}glpat-[A-Za-z0-9_-]{20,}`)],
  ["AWS access key", new RegExp(`${B}(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])`)],
  ["Slack token", new RegExp(`${B}xox[abeprs]-[A-Za-z0-9-]{10,}`)],
  ["Slack webhook", /hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/],
  [
    "Google credential",
    new RegExp(`${B}(?:AIza[A-Za-z0-9_-]{35}|GOCSPX-[A-Za-z0-9_-]{20,}|ya29\\.[A-Za-z0-9_-]{20,})`),
  ],
  ["Hugging Face token", new RegExp(`${B}hf_[A-Za-z0-9]{30,}`)],
  ["npm token", new RegExp(`${B}npm_[A-Za-z0-9]{30,}`)],
  ["PyPI token", new RegExp(`${B}pypi-[A-Za-z0-9_-]{40,}`)],
  ["Stripe key", new RegExp(`${B}(?:sk|rk|whsec)_(?:live_|test_)?[A-Za-z0-9]{20,}`)],
  ["SendGrid key", new RegExp(`${B}SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{20,}`)],
  ["DigitalOcean token", new RegExp(`${B}do[opr]_v1_[a-f0-9]{40,}`)],
  ["Shopify token", new RegExp(`${B}shp(?:at|ca|pa|ss)_[A-Fa-f0-9]{32}`)],
  ["Telegram bot token", new RegExp(`${B}\\d{8,10}:AA[A-Za-z0-9_-]{32,34}(?![A-Za-z0-9_-])`)],
  [
    "JWT",
    new RegExp(`${B}eyJ[A-Za-z0-9_-]{10,2000}\\.eyJ[A-Za-z0-9_-]{10,4000}\\.[A-Za-z0-9_-]{10,}`),
  ],
  [
    "authorization header",
    new RegExp(
      `${B}(?:bearer|basic)\\s+(?=[A-Za-z0-9._~+/-]{0,200}\\d)[A-Za-z0-9._~+/-]{20,}`,
      "i",
    ),
  ],
  ["password in URL", /:\/\/[^\s:/@]{1,100}:(?![$<{*])[^\s/@]{3,200}@/],
  [
    "recovery code",
    /\b(?:recovery|backup|2FA)\scodes?(?:\s(?:of|for)\s[^\n.:=\d]{1,40}?)?\s{0,3}(?:\bis|\bare|:|=)\s{0,3}(?=[a-z-]{0,30}\d)[a-z0-9]{3,}(?:-[a-z0-9]{3,}){0,8}/i,
  ],
  [
    "door or alarm code",
    /\b(?:(?:alarm|door|gate|safe|garage|lock|entry)\scode|code\s(?:of|for|to)\s(?:my|the|his|her|our|your|their)\s(?:[a-z]{2,20}\s)?(?:alarm|door|gate|safe|garage|lock)(?:\ssystem)?)\s{0,3}(?:\bis|:|=)\s{0,3}\d{3,10}\b/i,
  ],
  [
    "seed phrase",
    /\b(?:seed|recovery|wallet|mnemonic)\s(?:phrase|words)\s{0,3}(?:\bis|\bare|:|=)\s{0,3}(?:[a-z]{3,8}(?:,\s?|\s)){11}[a-z]{3,8}\b/i,
  ],
  [
    "PIN",
    /\b(?:PIN(?:\s{1,3}(?:of|for)\s(?:my|the|his|her|our|your|their)\s[^\n.:=\d]{1,40}?)?\s{0,3}(?:\bis|:|=)\s{0,3}\d{4,8}|passcode\s{1,3}\d{4,10})\b/i,
  ],
];

const PASSWORD_WORD = "(?:password|passwd|passcode|passphrase|pwd)";
/** "pass" and "pw", but not a boarding pass, a bus pass or a mountain pass. */
const PASS_WORD =
  "(?<![A-Za-z])(?<!(?:boarding|bus|train|metro|rail|ski|day|week|month|season|travel|visitor|guest|hall|park|event|exam|mountain|gate|entry)\\s{1,3})(?:pass|pw)";
const ASSIGN = "[\"']?\\s{0,5}(?:is\\s{0,3})?(?:=>|[:=])\\s{0,5}";
const VALUE = "(?:\"([^\"\\n]{4,200})\"|'([^'\\n]{4,200})'|([^\\s\"',;]{4,200}))";

const PASSWORD_ASSIGNED = new RegExp(`${PASSWORD_WORD}${ASSIGN}${VALUE}`, "gi");
/** Weaker forms: only a password if the value has a digit or symbol in it. */
const PASSWORD_HINTED = new RegExp(
  `(?:${PASS_WORD}${ASSIGN}|(?:${PASSWORD_WORD}|${PASS_WORD})\\s{1,3}-\\s{1,3})${VALUE}`,
  "gi",
);
/** "user mina, password Tiger#99": only with a digit, a letter and a symbol. */
const PASSWORD_BARE = new RegExp(`${PASSWORD_WORD}\\s{1,3}([^\\s"',;]{6,200})`, "gi");
const strong = (value: string) =>
  /\d/.test(value) && /[a-z]/i.test(value) && /[#@!$%^&*]/.test(value);
/** "password for the wifi is X" and "the wifi password's X". */
const PASSWORD_STATED = new RegExp(
  `(?:${PASSWORD_WORD}|${PASS_WORD})(?:\\s{1,5}(?:for|to|of|on)\\s[^\\n.:]{1,40}?)?(?:\\s{1,5}(?:is|->)|['’]s)\\s{1,5}["']?([^\\s"',;]{4,200})`,
  "gi",
);
/** What people write after "password:" when it is not a password. */
const NOT_A_PASSWORD =
  /^(?:\*+|\d+-?(?:char|digit|letter|word|symbol|month|day).*|[<${[].*|process\.env.*|os\.environ.*|(?:required|optional|must|should|needs?|none|null|undefined|true|false|unknown|forgotten|expired|reset|string|changed|hidden|redacted|empty|missing|invalid|incorrect|protected|same|stored|managed)\b.*)$/i;

/** `API_KEY=...`, `client_secret = "..."`, `token: ...` followed by one long token. */
const SECRET_ASSIGNED =
  /(?:secret|token|(?:api|access|private|encryption|signing|master|deploy)[_ -]?key|credential)s?(?:[_-]\w{1,30})?["']?(?:\s(?:of|for|to)\s[^\n.:=]{1,40}?)?\s{0,5}(?:[:=]|\bis\b)\s{0,5}["']?([A-Za-z0-9_+/=.-]{16,500})/gi;
/** A long random token shortly after one of these words, without an assignment. */
const SECRET_NEARBY =
  /\b(?:secret|token|key|credential)s?\b[^\n]{0,40}?(?<![A-Za-z0-9_+/=-])([A-Za-z0-9_+/=-]{20,500})/gi;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Some services use a UUID as the key itself. `token_id: <uuid>` is only an id, so it does not count. */
const UUID_ASSIGNED =
  /(?:secret|token|api[_ -]?key|access[_ -]?key)["']?\s{0,5}(?:=>|[:=]|\bis\b)\s{0,5}["']?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;
const FILE_PATH = /^[\w.-]+(?:\/[\w.-]+)+\.[a-z]\w{0,4}$/i;
const HEX = /^[0-9a-f]+$/i;

function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) bits -= (n / text.length) * Math.log2(n / text.length);
  return bits;
}

function looksRandom(token: string): boolean {
  return /\d/.test(token) && /[a-z]/i.test(token) && !UUID.test(token) && entropy(token) >= 3;
}

/** Readable names such as `phase-2-core-plan` are long but not random. */
function isSlug(token: string): boolean {
  const parts = token.split(/[-_/=+]+/).filter(Boolean);
  return (
    parts.length >= 3 &&
    parts.every((part) => /^(?:[A-Za-z]?[a-z]+\d{0,2}|\d{1,4}|\w{1,3})$/.test(part))
  );
}

/** Undo full-width letters and invisible characters used to break up a key. */
function normalise(text: string): string {
  return text.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "");
}

function some(text: string, pattern: RegExp, test: (value: string) => boolean): boolean {
  for (const match of text.matchAll(pattern)) {
    const value = match.slice(1).find((group) => group !== undefined);
    if (value !== undefined && test(value)) return true;
  }
  return false;
}

/** 13 to 19 digits as they stand on a card, in groups or not. */
const CARD = /(?<![\d.-]|\d )(\d(?:[ -]?\d){12,18})(?![ -]?\d)/g;
/** The first digits of the large card companies, with the length of their numbers. */
const CARD_START =
  /^(?:4\d{15}|5[1-5]\d{14}|2(?:2[2-9]|[3-6]\d|7[01])\d{13}|3[47]\d{13}|6(?:011|5\d\d)\d{12})$/;

/** Card numbers end with a check digit (Luhn), which nine of ten other numbers get wrong. */
function isCard(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  if (!CARD_START.test(digits)) return false;
  let sum = 0;
  for (const [i, char] of [...digits].reverse().entries()) {
    const n = Number(char) * (i % 2 === 1 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  }
  return sum % 10 === 0;
}

/** Kinds of credential found in the text. The secret itself is never returned. */
export function findCredentials(input: string): Finding[] {
  const text = normalise(input);
  const kinds = new Set<string>();
  for (const [kind, pattern] of SHAPES) if (pattern.test(text)) kinds.add(kind);
  const unusual = (value: string) => /\d|[^\w.!?)-]/.test(value) && !NOT_A_PASSWORD.test(value);
  if (
    some(text, PASSWORD_ASSIGNED, (value) => !NOT_A_PASSWORD.test(value)) ||
    some(text, PASSWORD_HINTED, unusual) ||
    some(text, PASSWORD_STATED, unusual) ||
    some(text, PASSWORD_BARE, strong)
  ) {
    kinds.add("password");
  }
  if (
    some(text, SECRET_ASSIGNED, (value) => looksRandom(value) && !FILE_PATH.test(value)) ||
    UUID_ASSIGNED.test(text) ||
    some(text, SECRET_NEARBY, (value) => looksRandom(value) && !HEX.test(value) && !isSlug(value))
  ) {
    kinds.add("secret");
  }
  if (some(text, CARD, isCard)) kinds.add("card number");
  return [...kinds].map((kind) => ({ kind }));
}
