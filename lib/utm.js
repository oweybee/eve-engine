/**
 * lib/utm.js: every link the engine posts carries where it was posted (owner,
 * 13 Dec 2026: "We need to be able to know where they came from").
 *
 * The site records utm_* from the landing address at sign-up (eve-frontend
 * lib/attribution). Discord's and Telegram's apps send no referrer, so an
 * untagged link from them lands as "no source" and is indistinguishable from
 * someone typing the address. The 12 Dec trialist did exactly that: landed on a
 * /match page with nothing to say how.
 *
 * Pure. Never throws: a URL it cannot parse is returned as it was, because a
 * post must not fail over a tracking tag.
 */
function tag(url, source, campaign, medium = 'organic') {
  if (!url || !source) return url;
  try {
    const u = new URL(url);
    if (!u.searchParams.has('utm_source')) {
      u.searchParams.set('utm_source', source);
      u.searchParams.set('utm_medium', medium);
      if (campaign) u.searchParams.set('utm_campaign', campaign);
    }
    return u.toString();
  } catch {
    return url;
  }
}

module.exports = { tag };
