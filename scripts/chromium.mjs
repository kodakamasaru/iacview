import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const CHROMIUM_BINARIES = ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-win/chrome.exe'];

function installedChromium() {
  const dir = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!dir || !existsSync(dir)) return undefined;
  const builds = readdirSync(dir).filter((name) => /^chromium-\d+$/.test(name)).toSorted((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  return builds.flatMap((build) => CHROMIUM_BINARIES.map((binary) => join(dir, build, binary))).find((path) => existsSync(path));
}

export async function launchChromium() {
  if (process.env.CHROMIUM_PATH) return chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    return await chromium.launch();
  } catch (err) {
    const fallback = installedChromium();
    if (!fallback) throw new Error(`Chromium なし（pnpm exec playwright install chromium か、CHROMIUM_PATH で指定）\n${err.message}`);
    return chromium.launch({ executablePath: fallback });
  }
}
