# affiliate repo (kengamp2555/affiliate)
Affiliate content tools. Talk to the owner in Thai. Never commit API keys or secrets.

## Contents
- `autopost-studio/` — Chrome extension "AutoPost Studio" (side panel): grab product from Shopee / TikTok Shop / Lazada, Gemini writes captions + hashtags per platform, Shopee Affiliate link (via affiliate.shopee.co.th custom link page), post queue with reminders, 🔥 hot-product scan of listing pages (`scanListingInPage` in grab.js, sorted by sold count), ⚡ batch affiliate links + AI captions for ticked products, 💰 high-commission search: Shopee Affiliate Open API `productOfferV2` (`shopee-api.js`, AppID/Secret in settings) or capture of the portal's own JSON on affiliate.shopee.co.th (`aff-hook.js` MAIN world → `readAffOffersInPage`).
  Release (every change): bump `manifest.json` + `version.json` (same version, Thai notes) → rebuild `autopost-studio.zip` (`cd autopost-studio && rm -f autopost-studio.zip && zip -qr autopost-studio.zip . -x autopost-studio.zip`) → commit "autopost-studio x.y.z: …" → push. The extension reads version.json from raw.githubusercontent.com and shows a download link.
