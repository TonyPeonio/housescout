// Preloaded into the test server so it never leaves this computer.
globalThis.fetch = (url) => Promise.reject(new Error(`Offline test: ${new URL(url?.url ?? url).host}`));
