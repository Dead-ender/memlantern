# Security

## Report a problem

Please do not open a public issue for a security problem. Use
[private reporting](https://github.com/Dead-ender/memlantern/security/advisories/new) instead, and include the version, what an
attacker could do and the steps to repeat it. Do not send your real memory file.

Only the newest version on npm gets fixes.

## What to expect from Memlantern

- **Your data stays on your computer** with the default settings. `ingest`, or a hosted search model, sends text to the server
  that you configure.
- **The memory file is not encrypted.** Anyone who can read your files can read it.
- **Refusing passwords and keys is a safety net, not a guarantee.** The [results](docs/RESULTS.md#4-safety) say what got through.
- **Forgotten facts stay in the file until you run `purge`.**
- **HTTP listens on this computer only** unless you change it. Put HTTPS in front before you open it to others.
- **Stored text can hold hidden orders** that try to steer an agent. The server tells agents to treat it as data, but an agent
  can still be fooled.
