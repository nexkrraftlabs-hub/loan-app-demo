/**
 * Public Supabase client configuration (publishable key only — protected by RLS).
 * Override via window.__SRS_CONFIG__ or regenerate with: npm run build:env
 */
(function (globalScope) {
  const existing = globalScope.__SRS_CONFIG__ || {};
  globalScope.__SRS_CONFIG__ = Object.assign(
    {
      supabaseUrl: "https://vwanmqrxucabkslmwyuo.supabase.co",
      supabasePublishableKey: "sb_publishable_sFW1xe3vsi8VsfB3Ug3xsQ_wrA4yAy4",
      siteUrl: globalScope.location ? globalScope.location.origin : ''
    },
    existing
  );
})(typeof window !== 'undefined' ? window : globalThis);
