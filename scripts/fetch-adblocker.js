'use strict';

const fs = require('fs');
const path = require('path');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

async function main() {
  const outPath = path.resolve(__dirname, '..', 'assets', 'adblocker-engine.bin');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  console.log('Fetching prebuilt Ads & Tracking filter lists...');
  const blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch);
  const serialized = Buffer.from(blocker.serialize());
  fs.writeFileSync(outPath, serialized);
  console.log(`Saved prebuilt adblocker engine (${serialized.length} bytes) -> ${outPath}`);
}

main().catch((err) => {
  console.error('Failed to fetch adblocker engine:', err);
  process.exit(1);
});
