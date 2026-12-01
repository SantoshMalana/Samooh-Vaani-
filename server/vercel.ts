/*
 * Samooh Vaani - the API as a Vercel Function.
 * `npm run build` bundles this file into api/index.js (one file, no relative
 * imports left to resolve). vercel.json sends every /api/* request to it, and
 * Vercel's CDN serves the web app from dist/web.
 * Keys come from the project's Environment Variables in the Vercel dashboard.
 */
import { createApi, notFound } from './app';

const app = createApi();
// Behind Vercel's proxy: take the visitor's address from X-Forwarded-For, so
// the per-address limit counts each visitor, not the proxy.
app.set('trust proxy', true);
app.use(notFound);

export default app;
