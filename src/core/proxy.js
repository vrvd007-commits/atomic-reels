// The cloud agent sandbox reaches the internet through an HTTPS proxy, and Node's built-in fetch ignores it.
// Importing this file first makes fetch use the proxy from HTTPS_PROXY / NO_PROXY when one is set. Harmless everywhere else.
try {
  if (process.env.HTTPS_PROXY || process.env.https_proxy) {
    const { setGlobalDispatcher, EnvHttpProxyAgent } = await import('undici');
    setGlobalDispatcher(new EnvHttpProxyAgent());
  }
} catch { /* never stop the run over this */ }
