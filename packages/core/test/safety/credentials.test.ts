import { describe, expect, test } from "vitest";
import { findCredentials } from "../../src/safety/credentials.ts";

// Built at run time so that no complete fake key is ever committed.
const ALPHABET = "aB3dE5gH7jK9mN2pQ4rS6tU8vW0xYz1C";
const body = (n: number) =>
  Array.from({ length: n }, (_, i) => ALPHABET[(i * 7 + 3) % 32]).join("");
const upper = (n: number) =>
  body(n * 2)
    .toUpperCase()
    .slice(0, n);
const hex = (n: number) =>
  Array.from({ length: n }, (_, i) => "3f9a0c7be1d2"[(i * 5) % 12]).join("");
const j = (...parts: string[]) => parts.join("");
const jwt = j("ey", "J", body(20), ".", "ey", "J", body(30), ".", body(43));

const secrets: [string, string][] = [
  ["OpenAI key", j("sk", "-", body(48))],
  ["OpenAI project key", j("sk", "-proj-", body(60))],
  ["Anthropic key", j("sk", "-ant-api03-", body(80))],
  ["OpenRouter key", j("sk", "-or-v1-", hex(64))],
  ["GitHub classic", j("gh", "p_", body(36))],
  ["GitHub OAuth", j("gh", "o_", body(36))],
  ["GitHub server", j("gh", "s_", body(36))],
  ["GitHub fine-grained", j("github", "_pat_", body(22), "_", body(59))],
  ["GitLab", j("gl", "pat-", body(20))],
  ["AWS access key", j("AK", "IA", upper(16))],
  ["AWS temporary key", j("AS", "IA", upper(16))],
  ["Slack bot", j("xo", "xb-", "123456789012-", body(24))],
  ["Slack user", j("xo", "xp-", "123456789012-", body(24))],
  [
    "Slack webhook",
    j("https://hooks.slack", ".com/services/T", upper(8), "/B", upper(8), "/", body(24)),
  ],
  ["Google API", j("AI", "za", body(35))],
  ["Google OAuth secret", j("GOC", "SPX-", body(28))],
  ["Google access token", j("ya", "29.", body(60))],
  ["Hugging Face", j("h", "f_", body(34))],
  ["npm", j("np", "m_", body(36))],
  ["PyPI", j("py", "pi-", body(60))],
  ["Stripe live", j("sk", "_live_", body(24))],
  ["Stripe restricted", j("rk", "_live_", body(24))],
  ["Stripe test", j("sk", "_test_", body(24))],
  ["SendGrid", j("S", "G.", body(22), ".", body(43))],
  ["DigitalOcean", j("do", "p_v1_", hex(64))],
  ["Shopify", j("shp", "at_", hex(32))],
  ["Telegram bot", j("123456789", ":", "AA", body(33))],
  ["JWT", jwt],
  ["bearer header", `Authorization: Bearer ${body(32)}`],
  ["basic auth header", `Authorization: Basic ${body(28)}==`],
  ["RSA private key", j("-----BEGIN RSA ", "PRIVATE KEY-----\nMIIE", body(40))],
  ["OpenSSH private key", j("-----BEGIN OPENSSH ", "PRIVATE KEY-----\nb3Bl", body(40))],
  ["PKCS8 private key", j("-----BEGIN ", "PRIVATE KEY-----")],
  ["PGP private key", j("-----BEGIN PGP ", "PRIVATE KEY BLOCK-----")],
  ["password colon", "password: Mango!tree42"],
  ["password equals", "password=blue-Harbor-9"],
  ["pwd equals", "pwd=k9Lm2x"],
  ["passwd in a connection string", "Server=db;User=app;Passwd=Winter2031;"],
  ["password in JSON", '{"user":"mina","password":"tulip77garden"}'],
  ["password in prose", "my wifi password is Sunflower88"],
  ["passphrase", 'passphrase: "correct horse battery staple"'],
  ["PIN", "the PIN is 4821"],
  ["PIN of something", "The PIN of my card is 4821"],
  ["PIN for something", "PIN for the garage door: 48213"],
  ["env api key", `API_KEY=${body(24)}`],
  ["hex api key", `api key: ${hex(32)}`],
  ["client secret", `client_secret = "${body(32)}"`],
  ["AWS secret", `aws_secret_access_key = ${body(40)}`],
  ["env secret name", `STRIPE_SECRET=${body(24)}`],
  ["token near word", `here is the token you wanted ${body(32)}`],
  ["database URL", j("postgres://app:", "s3cr3tPw", "@db.example.com:5432/main")],
  ["https userinfo", j("https://mina:", "Hunter2x", "@example.com/repo.git")],
  ["password for a site", "my password for netflix is Tiger@99"],
  ["password dash", "password - Tiger@99"],
  ["password is colon", "Password is: Tiger@99"],
  ["possessive password", "the wifi password's Tiger@99"],
  ["short words", "pw: Tiger@99"],
  ["pass colon", "pass: Tiger@99x"],
  ["passcode", "passcode 4821"],
  ["password on next line", "password:\nTiger@99"],
  ["UUID used as an API key", `api key: ${j("3f9a0c7b-e1d2", "-4a5b-8c9d-0e1f2a3b4c5d")}`],
  ["UUID in an env key", `HEROKU_API_KEY=${j("3f9a0c7b-e1d2", "-4a5b-8c9d-0e1f2a3b4c5d")}`],
  ["password arrow", "password => Tiger@99"],
  ["env pass", "DB_PASS=Tiger@99"],
  ["plain word after password colon", "password: sunflower"],
  ["Visa card", j("My card is 4111 1111", " 1111 1111")],
  ["Mastercard without spaces", j("55555555", "55554444")],
  ["Amex", j("Amex 3782-822463", "-10005")],
  ["key of something", `The API key for our map service is ${hex(32)}`],
  ["encryption key", `ENCRYPTION_KEY=${body(43)}=`],
  ["signing key", `signing key: ${body(32)}`],
  ["password without is", "user mina, password Harbor#31"],
  ["password thin arrow", "password of the server -> mango462!"],
  ["recovery code", "My recovery code is 8841-2207-9135"],
  ["backup codes", "Backup codes: k3f9-22xq, 77ab-c0d1"],
  ["alarm code", "The code for the alarm is 7731"],
  ["door code", "Our door code is 2580"],
  ["safe code", "code of the safe: 90417"],
  [
    "seed phrase",
    "My seed phrase is lemon basket winter copper window tiger planet guitar yellow bridge ocean pencil",
  ],
  [
    "wallet words with commas",
    "recovery phrase: lemon, basket, winter, copper, window, tiger, planet, guitar, yellow, bridge, ocean, pencil",
  ],
  ["zero-width inside a key", j("gh", "p_", body(10), "\u200b", body(26))],
  ["full-width password word", "ｐａｓｓｗｏｒｄ: Mango42tree"],
];

const lookalikes: [string, string][] = [
  ["UUID v4", "3f9a0c7b-e1d2-4a5b-8c9d-0e1f2a3b4c5d"],
  ["UUID in prose", "The session id is 0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"],
  ["git SHA", `Fixed in commit ${hex(40)}`],
  ["short SHA", "Reverted 3f9a0c7"],
  ["sha256 digest", `sha256:${hex(64)}`],
  ["integrity hash", `integrity sha512-${body(86)}==`],
  ["order number", "Order ZX-4417-2209 has shipped"],
  ["tracking number", "Tracking number 1Z999AA10123456784"],
  ["invoice", "Invoice INV-2026-000482 is paid"],
  ["phone India", "Call me on +91 98765 43210"],
  ["phone US", "Her number is (555) 010-4477"],
  ["ISBN", "ISBN 978-0-13-468599-1"],
  ["IP and port", "The printer is at 192.168.1.40:9100"],
  ["date and time", "Meeting on 2026-12-24T13:22:42Z"],
  ["coordinates", "Pin the map at 18.5204, 73.8567"],
  ["pin verb", "Pin 4 recipes to the board"],
  ["PIN code address", "Her postal PIN code is 411001"],
  ["password required", "Password: required"],
  ["password policy", "The password must be at least 12 characters"],
  ["password expired", "My password is expired again"],
  ["password manager", "Tara's password manager is Bitwarden"],
  ["password placeholder", "password: <your password>"],
  ["password stars", "password: ********"],
  ["password variable", "password=$DB_PASSWORD"],
  ["password code", "password: process.env.DB_PASSWORD"],
  ["reset link", "Wants a password reset flow in the app"],
  ["token budget", "token budget: 4096 per call"],
  ["max tokens", "max_tokens=1024"],
  ["token count", "The prompt used 8260 tokens"],
  ["secret prose", "Her secret ingredient is cardamom"],
  ["secret colon prose", "The secret: rest the dough overnight"],
  ["key prose", "The key is under the blue flowerpot"],
  ["key idea", "Key takeaway: ship smaller changes"],
  ["keyboard", "Prefers a keyboard with brown switches"],
  ["api key topic", "Wants to rotate the API key every month"],
  ["env name", "Reads the key from OPENROUTER_API_KEY"],
  ["sk prefix word", "Uses sk-learn-contrib-packages-for-modelling"],
  ["public key block", "-----BEGIN PUBLIC KEY-----"],
  ["certificate block", "-----BEGIN CERTIFICATE-----"],
  ["plain URL", "https://example.com/docs/getting-started?tab=install"],
  ["URL with at sign", "https://example.com/@mina/recipes"],
  ["URL with port", "http://localhost:11434/v1/chat"],
  ["email", "Write to mina.rao@example.com"],
  ["ssh remote", "git@github.com:example/recipes.git"],
  ["file path", "/Users/mina/projects/recipes/src/tokenizer/index.ts"],
  ["package version", "Uses @huggingface/transformers 4.3.2"],
  ["camel case near token", "The tokenizer class is AutoModelForSequenceClassification"],
  ["dotted names", "Call com.example.project.module.Handler"],
  ["Hindi text", "तारा पुणे में रहती है"],
  ["dated file name near key", "key: 2026-12-24-phase-2-core-implementation-plan"],
  ["slug near key", "key result: revenue_up_20_percent_in_2026_q3"],
  ["password length", "password is 12-characters long"],
  ["password stored", "password is stored in 1Password"],
  ["password too short", "The password is too short"],
  ["boarding pass", "Her boarding pass is on the fridge"],
  ["mountain pass", "The pass is closed in winter"],
  ["exam pass", "Her exam pass rate is 82 percent"],
  ["PIN code of a town", "The PIN for Pune is 411001"],
  ["pin on clothes", "The pin on the jacket is 1950 vintage"],
  ["PIN digits", "The PIN is 4 digits"],
  ["boarding pass gate", "Boarding pass - Gate B12"],
  ["boarding pass code", "Boarding pass: 6E2341"],
  ["bus pass", "Bus pass: monthly"],
  ["ski pass", "Ski pass: January only"],
  ["mountain pass colon", "Mountain pass: closed"],
  ["password dash prose", "Password - Bitwarden stores it"],
  ["secret file path", "secret: packages/core/src/file2.ts"],
  ["token id", "token_id: 3f9a0c7b-e1d2-4a5b-8c9d-0e1f2a3b4c5d"],
  ["16 digits that are no card", "The parcel number is 4111 1111 1111 1112"],
  ["IMEI-like number", "The device number is 490154203237518"],
  ["long order number", "Order 9400 1000 0000 0000 0000 00 is on its way"],
  ["door prose", "The door code changes every month"],
  ["postal code", "The code of the town is 411001"],
  ["dress code", "The dress code of the club is 1920s"],
  ["code of a course", "The code of the course is CS 2459"],
  ["area code", "The area code is 0211"],
  ["error code at a door", "Error code 4021 appears at the door"],
  ["password change", "Changed the password 2 days ago"],
  ["password question", "Did you change the password on 12/05?"],
  ["password arrow prose", "Settings -> password -> change it"],
  ["recovery prose", "The recovery code is in the safe"],
  [
    "seed prose",
    "The seed phrase is something I keep in a drawer at home and never on any computer or phone",
  ],
  [
    "key phrase",
    "The key phrase of the talk was: start small and then grow with every person who joins the team",
  ],
  ["API key page", "The API key for the map service is on the settings page"],
  ["bearer prose", "The bearer of this ticket gets free entry"],
];

describe("findCredentials", () => {
  test("has at least 40 cases on each side", () => {
    expect(secrets.length).toBeGreaterThanOrEqual(40);
    expect(lookalikes.length).toBeGreaterThanOrEqual(40);
  });
  test.each(secrets)("catches: %s", (_, text) => {
    expect(findCredentials(text)).not.toEqual([]);
  });
  test.each(secrets)("catches inside a sentence: %s", (_, text) => {
    expect(findCredentials(`Please remember this for later, ${text} thanks!`)).not.toEqual([]);
  });
  test.each(lookalikes)("allows: %s", (_, text) => {
    expect(findCredentials(text)).toEqual([]);
  });
  test("never returns the secret itself", () => {
    const key = j("gh", "p_", body(36));
    expect(JSON.stringify(findCredentials(`token ${key}`))).not.toContain(body(12));
  });
  test("stays fast on long hostile input", () => {
    const inputs = [
      "a".repeat(100_000),
      "password ".repeat(12_000),
      "eyJ".repeat(33_000),
      "://a:".repeat(20_000),
      "4".repeat(100_000),
      "4 ".repeat(50_000),
      "seed phrase is ".concat("word ".repeat(20_000)),
      "door code of the alarm ".repeat(5_000),
      "api key for the ".repeat(6_000),
    ];
    const start = performance.now();
    for (const input of inputs) findCredentials(input);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
