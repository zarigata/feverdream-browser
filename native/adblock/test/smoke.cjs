// Smoke test for the native addon (only meaningful after `cargo build`).
const addon = require('..');
if (!addon) {
  console.log('adblock-native: addon not built, skipping smoke test');
  process.exit(0);
}
const engine = addon.newEngine(['||doubleclick.net^', '||ads.example.com^$third-party', 'example.com##.ad-banner'], null);
const blocked = addon.check(engine, 'https://doubleclick.net/pixel.js', 'https://news.example.org/', 'script');
console.log('blocked doubleclick:', blocked);
const cosmetics = JSON.parse(addon.cosmeticResources(engine, 'https://example.com/page'));
console.log('cosmetics:', JSON.stringify(cosmetics).slice(0, 200));
const buf = addon.serialize(engine);
const engine2 = addon.deserialize(buf);
console.log('roundtrip blocked:', addon.check(engine2, 'https://doubleclick.net/x', 'https://news.example.org/', 'script'));
if (!blocked) process.exit(1);
