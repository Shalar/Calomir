/**
 * Purpose: The one icon resolver configuration, shared by the server and the browser.
 * Responsibilities: Build an IconResolver with the providers the dashboard allows, sending every remote
 *                   image through the dashboard's own icon cache route.
 * Public APIs: createIconResolver, ICON_ROUTE, iconCacheUrl
 * Dependencies: @diademwom/icon-resolver (no Node or DOM APIs, so the frontend can import this file)
 * Notes: Server and browser must build the resolver the same way, or cache keys won't match.
 *        Providers: the package defaults (Font Awesome Free, dashboard-icons hl-, selfh.st sh-, emoji,
 *        favicon, generative) plus Material Design Icons (mdi-) and Simple Icons (si-) fetched one SVG at a
 *        time, and custom:<name> for the instance's own uploaded icons (served from the database). Direct URLs and third-party favicon APIs stay off, so browsers never contact other sites:
 *        remote icons are grabbed by the server when an admin saves an item and served from ICON_ROUTE.
 */
import { CustomProvider, getDefaultProviders, IconResolver, RemoteIconSetProvider } from "@diademwom/icon-resolver";

export const ICON_ROUTE = "/api/icons";

export function iconCacheUrl(key: string): string {
  return `${ICON_ROUTE}/${key}`;
}

export function createIconResolver(): IconResolver {
  return new IconResolver({
    providers: [
      // The instance's own uploaded icons (Settings → Appearance → Icons), served by the icon route.
      new CustomProvider((name) => (/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(name) ? `${ICON_ROUTE}/custom/${name}` : null)),
      ...getDefaultProviders(),
      new RemoteIconSetProvider({ set: "mdi" }),
      new RemoteIconSetProvider({ set: "simple-icons" }),
    ],
    fallback: "fa-circle-question",
    cacheUrl: iconCacheUrl,
  });
}
