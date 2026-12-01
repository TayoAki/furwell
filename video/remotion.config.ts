import { Config } from "@remotion/cli/config";
// Locally: point at any Chromium, e.g. Config.setBrowserExecutable(process.env.CHROME_PATH)
if (process.env.CHROME_PATH) Config.setBrowserExecutable(process.env.CHROME_PATH);
Config.setChromiumOpenGlRenderer("swangle");
