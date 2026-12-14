// Decides whether this build may talk to a Supabase database. Pure, so the
// rule that keeps previews and local development away from the live database
// can be tested without a browser or any environment variables.

export type DatabaseDecision =
  | { status: "off" }
  | { status: "production" }
  | { status: "test" }
  | { status: "blocked"; message: string };

export type DatabaseConfig = {
  /** NEXT_PUBLIC_SUPABASE_URL */
  url: string | undefined;
  /** NEXT_PUBLIC_SUPABASE_ANON_KEY */
  anon: string | undefined;
  /** The Vercel environment this build was made for. Unset anywhere but Vercel. */
  deployment: string | undefined;
  /** NEXT_PUBLIC_PRODUCTION_SUPABASE_URL: the live database, named in every environment. */
  productionUrl: string | undefined;
};

const clean = (value: string | undefined): string => value?.trim() ?? "";

function address(value: string): string {
  try {
    return new URL(value.includes("://") ? value : `https://${value}`).host.toLowerCase();
  } catch {
    return value.toLowerCase();
  }
}

/**
 * Only a Vercel production build may use the live database. Every other build
 * (previews, local development, tests) needs a database that is known not to
 * be the live one, and otherwise falls back to saving on the device only.
 */
export function decideDatabase({ url, anon, deployment, productionUrl }: DatabaseConfig): DatabaseDecision {
  const db = clean(url);
  if (!db || !clean(anon)) return { status: "off" };
  if (deployment === "production") return { status: "production" };

  const live = clean(productionUrl);
  if (!live) {
    return {
      status: "blocked",
      message:
        "This is not the live site, and NEXT_PUBLIC_PRODUCTION_SUPABASE_URL is not set, so it cannot tell whether its database is the live one. Saving on this device only.",
    };
  }
  if (address(db) === address(live)) {
    return {
      status: "blocked",
      message: "This is not the live site but it is pointed at the live database. Saving on this device only.",
    };
  }
  return { status: "test" };
}
