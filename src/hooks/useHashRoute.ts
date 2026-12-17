import { useCallback, useEffect, useState } from "react";

export type ModuleRoute =
  | "dashboard"
  | "players"
  | "open-play"
  | "ratings"
  | "events"
  | "tournaments"
  | "settings";

/** Transitional route: only resumes an existing valid legacy v1 snapshot. */
export type LegacyRoute = "live";

export type AppRoute = ModuleRoute | LegacyRoute;

export const ROUTE_PATHS: Record<AppRoute, string> = {
  dashboard: "/dashboard",
  players: "/players",
  "open-play": "/open-play",
  ratings: "/ratings",
  events: "/events",
  tournaments: "/tournaments",
  settings: "/settings",
  live: "/live",
};

export const MODULE_ROUTES: ReadonlyArray<{ id: ModuleRoute; label: string; path: string }> = [
  { id: "dashboard", label: "Dashboard", path: ROUTE_PATHS.dashboard },
  { id: "players", label: "Players", path: ROUTE_PATHS.players },
  { id: "open-play", label: "Open Play", path: ROUTE_PATHS["open-play"] },
  { id: "ratings", label: "Ratings", path: ROUTE_PATHS.ratings },
  { id: "events", label: "Events", path: ROUTE_PATHS.events },
  { id: "tournaments", label: "Tournaments", path: ROUTE_PATHS.tournaments },
  { id: "settings", label: "Settings", path: ROUTE_PATHS.settings },
];

const ROUTE_BY_PATH = new Map<string, AppRoute>(
  (Object.entries(ROUTE_PATHS) as [AppRoute, string][]).map(([route, path]) => [path.toLowerCase(), route]),
);

export type RouteParams = Record<string, string>;

export function hashForRoute(route: AppRoute, params?: RouteParams): string {
  const query =
    params && Object.keys(params).length > 0 ? `?${new URLSearchParams(params).toString()}` : "";
  return `#${ROUTE_PATHS[route]}${query}`;
}

/** Parses `?player=<id>` style parameters from a hash URL. */
export function parseHashParams(hash: string): RouteParams {
  const queryIndex = hash.indexOf("?");
  if (queryIndex < 0) return {};
  const params: RouteParams = {};
  for (const part of hash.slice(queryIndex + 1).split("&")) {
    if (!part) continue;
    const equals = part.indexOf("=");
    const key = equals < 0 ? part : part.slice(0, equals);
    const value = equals < 0 ? "" : part.slice(equals + 1);
    try {
      params[decodeURIComponent(key)] = decodeURIComponent(value);
    } catch {
      // Ignore a malformed pair; the route itself is still valid.
    }
  }
  return params;
}

/** Parses `#/players` (and harmless variants) into a known route, or null. */
export function parseHash(hash: string): AppRoute | null {
  if (!hash) return null;
  let path = hash.replace(/^#/, "");
  path = path.split("?")[0]?.split("&")[0] ?? "";
  if (!path.startsWith("/")) path = `/${path}`;
  if (path.length > 1) path = path.replace(/\/+$/, "");
  return ROUTE_BY_PATH.get(path.toLowerCase()) ?? null;
}

/**
 * Small hand-rolled hash router. Hash URLs work on GitHub Pages project sites
 * without server rewrites, survive reloads, and create normal back/forward
 * history entries.
 */
export function useHashRoute(): {
  route: AppRoute;
  params: RouteParams;
  navigate: (route: AppRoute, params?: RouteParams) => void;
} {
  const [route, setRoute] = useState<AppRoute>(() => {
    if (typeof window === "undefined") return "dashboard";
    return parseHash(window.location.hash) ?? "dashboard";
  });
  const [params, setParams] = useState<RouteParams>(() => {
    if (typeof window === "undefined") return {};
    return parseHashParams(window.location.hash);
  });

  useEffect(() => {
    const sync = () => {
      const hash = window.location.hash;
      const parsed = parseHash(hash);
      if (parsed) {
        setRoute(parsed);
        setParams(parseHashParams(hash));
        return;
      }
      const fallback = hashForRoute("dashboard");
      if (hash !== fallback) {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${fallback}`);
      }
      setRoute("dashboard");
      setParams({});
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const navigate = useCallback((next: AppRoute, nextParams?: RouteParams) => {
    const nextHash = hashForRoute(next, nextParams);
    if (window.location.hash === nextHash) {
      setRoute(next);
      setParams(nextParams ?? {});
      return;
    }
    window.location.hash = nextHash;
  }, []);

  return { route, params, navigate };
}
