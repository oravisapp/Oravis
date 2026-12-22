// Oravis social API on Cloudflare Workers.
// The static site (GitHub Pages) runs markets, analytics and MCP in the visitor's browser. The shared part (wallet
// sign-in, posts, follows, profiles, builder codes, action links, proposals, duels, points, referrals and the signal
// agents' call ledger) is served here, so every visitor sees the same feed, standings and agent track record. This entry Worker answers CORS and hands each social
// request to one Durable Object (worker/hub.js), which runs the same routes as the Node server.
import './env.js';

export { SocialHub } from './hub.js';

// The routes of server/social.js, as mounted under /api by the Node server, plus the signal ledger (worker/hub.js).
const ROUTES = /^\/api\/(auth\/(nonce|verify|me|logout)|v1\/(feed|posts|follow|users|traders|profile|builders|links|proposals|duels|points|referral|checkin|signals|agent\/run|orvs|vote|holder-agents))(\/|$)/;
const DEFAULT_ORIGINS = 'https://useoravis.app,https://www.useoravis.app';
const MAX_BODY = 64 * 1024;

function allowedOrigin(origin, env) {
  if (!origin) return null;
  const list = String(env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  if (list.includes(origin)) return origin;
  // A locally run copy of the site (npm run dev, or dist/site served on a local port).
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin)) return origin;
  return null;
}

function corsHeaders(origin) {
  const h = { vary: 'Origin' };
  if (origin) {
    h['access-control-allow-origin'] = origin;
    h['access-control-max-age'] = '86400';
  }
  return h;
}

function reply(obj, status, cors) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors } });
}

const hostOf = (u) => {
  try {
    return new URL(u).host;
  } catch {
    return '';
  }
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = allowedOrigin(request.headers.get('origin'), env);
    const cors = corsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
          'access-control-allow-headers': 'authorization, content-type, accept',
        },
      });
    }
    if (url.pathname === '/' || url.pathname === '') {
      return reply({ name: 'Oravis social API', site: env.PUBLIC_URL || 'https://useoravis.app', health: '/health', routes: ['/api/auth/*', '/api/v1/feed', '/api/v1/posts', '/api/v1/points', '/api/v1/duels', '/api/v1/signals', '...'] }, 200, cors);
    }
    if (url.pathname !== '/health' && !ROUTES.test(url.pathname)) return reply({ error: 'not found' }, 404, cors);
    if (!['GET', 'POST', 'DELETE'].includes(request.method)) return reply({ error: 'method not allowed' }, 405, cors);
    if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return reply({ error: 'request body too large' }, 413, cors);

    // The sign-in message names the site the visitor is on, not this Worker's own host.
    const headers = new Headers(request.headers);
    headers.set('x-forwarded-host', hostOf(origin) || hostOf(env.PUBLIC_URL) || 'useoravis.app');
    // Calls from the site's own pages are not rate limited; anything else (scripts, bots) is, in the hub.
    headers.set('x-oravis-site', origin ? '1' : '0');

    let res;
    try {
      const hub = env.SOCIAL.get(env.SOCIAL.idFromName('main'));
      res = await hub.fetch(new Request(request, { headers }));
    } catch (e) {
      console.error('[oravis] hub error', e);
      return reply({ error: 'The social API is restarting. Try again in a moment.' }, 503, cors);
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    out.headers.set('cache-control', 'no-store');
    return out;
  },

  // Cron Trigger (wrangler.toml, every 5 minutes): the signal agents, duel settlement and cleanup run in the hub.
  async scheduled(controller, env, ctx) {
    const hub = env.SOCIAL.get(env.SOCIAL.idFromName('main'));
    ctx.waitUntil(hub.tick('cron').then((r) => console.log('tick', JSON.stringify(r))).catch((e) => console.error('[oravis] tick failed', e)));
  },
};
