import { getDomain, parse } from 'tldts';

/** Return a canonical registrable hostname, never a URL, path, query or subdomain. */
export function isLoopbackHost(host) {
  return host === 'localhost' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);
}

/** Only HTTPS is eligible for detection and filling; loopback HTTP is for local apps and tests. */
export function isEligibleUrl(input) {
  try {
    const url = new URL(input);
    if (url.username || url.password) return false;
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isSecurePage(input) {
  try {
    const url = new URL(input);
    return isEligibleUrl(input) && (url.protocol === 'https:' || isLoopbackHost(url.hostname.toLowerCase()));
  } catch { return false; }
}

export function siteFromUrl(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host.length > 253) return null;
  if (host === 'localhost' || /^[\d.]+$/.test(host) || host.includes(':')) {
    if (!isLoopbackHost(host)) return null;
    // Loopback ports distinguish separate local apps; non-loopback sites bind to the registrable domain only.
    const siteHost = host === '[::1]' ? 'localhost' : host;
    return { site: url.port ? `${siteHost}:${url.port}` : siteHost, host };
  }
  const site = getDomain(host, { allowPrivateDomains: true, detectIp: true });
  if (!site || site.length > 253 || !/^[a-z0-9.-]+$/.test(site)) return null;
  return { site, host };
}

export function siteFromInput(input) {
  const text = String(input ?? '').trim().toLowerCase();
  if (!text || /[\s/?#@\\]/.test(text)) return null;
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(text) || text.length > 259) return null;
  return siteFromUrl(`https://${text}`)?.site ?? null;
}

/** Registrable-domain equality, deliberately not substring or suffix matching. */
export function matchesSite(a, b) {
  return Boolean(a && b && a === b);
}

export function isValidSite(value) {
  return typeof value === 'string' && value.length <= 253 && siteFromInput(value) === value;
}

export { parse as parseHostname };
