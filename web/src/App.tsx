import { Activity as ActivityIcon, ChartNoAxesColumn, Droplets, Moon, Sun, Wallet } from "lucide-react";
import { MotionConfig } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { Toaster } from "sonner";
import { CLUSTER, useChain, useNow } from "./chain.ts";
import { TermsContext, type TermsState } from "./components/Terms.tsx";
import { Button } from "./components/ui/button.tsx";
import { Badge, Empty, Skeleton } from "./components/ui/misc.tsx";
import { ConnectButton } from "./components/Wallet.tsx";
import { useHistories } from "./lib/history.ts";
import { cn } from "./lib/utils.ts";
import { Activity } from "./pages/Activity.tsx";
import { Liquidity } from "./pages/Liquidity.tsx";
import { Market } from "./pages/Market.tsx";
import { Markets } from "./pages/Markets.tsx";
import { Portfolio } from "./pages/Portfolio.tsx";
import { Risks } from "./pages/Risks.tsx";

const NAV = [
  { id: "markets", label: "Markets", icon: ChartNoAxesColumn },
  { id: "portfolio", label: "Portfolio", icon: Wallet },
  { id: "liquidity", label: "Liquidity", icon: Droplets },
  { id: "activity", label: "Activity", icon: ActivityIcon },
] as const;

function useRoute() {
  const read = () => location.hash.slice(1).split("/");
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onHash = () => {
      setRoute(read());
      scrollTo(0, 0);
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);
  return route;
}

const GEO_URL: string | undefined = import.meta.env.VITE_GEO_URL;
const BLOCKED = String(import.meta.env.VITE_BLOCKED_COUNTRIES ?? "")
  .split(",")
  .map((c) => c.trim().toUpperCase())
  .filter(Boolean);

/**
 * Terms acceptance, and an interface-level region block that is active only when
 * a geolocation endpoint returning {"country":"XX"} is configured. Fails closed.
 */
function useTermsState(): TermsState {
  const [accepted, setAccepted] = useState(() => {
    try {
      return localStorage.getItem("floor.accepted") === "1";
    } catch {
      return false;
    }
  });
  const needed = !!GEO_URL && BLOCKED.length > 0;
  const [region, setRegion] = useState<TermsState["region"]>(needed ? "checking" : "ok");
  useEffect(() => {
    if (!needed) return;
    fetch(GEO_URL!)
      .then((r) => r.json())
      .then((j) => setRegion(typeof j.country === "string" && !BLOCKED.includes(j.country) ? "ok" : "blocked"))
      .catch(() => setRegion("blocked"));
  }, [needed]);
  return useMemo(
    () => ({
      accepted,
      region,
      accept: (v: boolean) => {
        setAccepted(v);
        try {
          localStorage.setItem("floor.accepted", v ? "1" : "0");
        } catch {
          // Storage unavailable: the choice lasts for this visit.
        }
      },
    }),
    [accepted, region],
  );
}

function useTheme() {
  const [theme, setTheme] = useState(() => (document.documentElement.dataset.theme === "dark" ? "dark" : "light"));
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      localStorage.setItem("floor.theme", next);
    } catch {
      // Not remembered.
    }
  };
  return { theme, toggle };
}

export function App() {
  const [page = "", arg, side] = useRoute();
  const terms = useTermsState();
  const { theme, toggle } = useTheme();
  const { data, error, refresh } = useChain();
  const histories = useHistories(data?.markets ?? []);
  const now = useNow();
  const current = NAV.some((n) => n.id === page) || page === "risks" ? page : "markets";
  const active = page === "market" ? "markets" : current;

  const links = (mobile: boolean) =>
    NAV.map(({ id, label, icon: Icon }) => (
      <a
        key={id}
        href={`#${id}`}
        aria-current={active === id ? "page" : undefined}
        className={cn(
          "rounded-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring",
          mobile
            ? "flex flex-1 flex-col items-center gap-1 py-2 text-[11px]"
            : "px-3 py-2 text-sm",
          active === id ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
        )}
      >
        {mobile && <Icon className="size-5" />}
        {label}
        {id === "portfolio" && !!data?.positions.length && (
          <span className={cn("rounded-full bg-brand px-1.5 text-[10px] text-brand-foreground", mobile ? "sr-only" : "ml-1.5")}>
            {data.positions.length}
          </span>
        )}
      </a>
    ));

  let body;
  if (page === "risks") body = <Risks />;
  else if (page === "activity") body = <Activity data={data} histories={histories} />;
  else if (!data) {
    body = error ? (
      <Empty title="Could not read from the network">
        <p className="break-words">{error}</p>
        <Button onClick={refresh}>Try again</Button>
      </Empty>
    ) : (
      <div aria-busy="true" aria-label="Loading markets" className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-24" />
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-52" />
          <Skeleton className="h-52" />
          <Skeleton className="h-52" />
        </div>
      </div>
    );
  } else if (page === "market") {
    body = <Market address={arg ?? ""} side={side === "no" ? "no" : "yes"} data={data} now={now} histories={histories} refresh={refresh} />;
  } else if (page === "portfolio") body = <Portfolio data={data} now={now} refresh={refresh} />;
  else if (page === "liquidity") body = <Liquidity data={data} refresh={refresh} />;
  else body = <Markets data={data} now={now} histories={histories} />;

  return (
    <MotionConfig reducedMotion="user">
      <TermsContext.Provider value={terms}>
        <a href="#main" onClick={(e) => (e.preventDefault(), document.getElementById("main")?.focus())} className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-brand focus:px-3 focus:py-2 focus:text-brand-foreground">
          Skip to content
        </a>
        <header className="sticky top-0 z-40 border-b border-border bg-card/90 backdrop-blur">
          <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4">
            <a href="#markets" className="mr-2 border-b-[5px] border-brand font-display text-2xl font-bold leading-none">
              Floor
            </a>
            <nav aria-label="Main" className="hidden gap-1 md:flex">
              {links(false)}
            </nav>
            <div className="ml-auto flex items-center gap-2">
              {CLUSTER !== "mainnet-beta" && (
                <Badge className="hidden sm:inline-flex">
                  {CLUSTER === "localnet" ? "Local test chain" : `Test network: ${CLUSTER}`}
                </Badge>
              )}
              <Button variant="ghost" size="icon" onClick={toggle} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>
                {theme === "dark" ? <Sun /> : <Moon />}
              </Button>
              <ConnectButton />
            </div>
          </div>
        </header>

        <main id="main" tabIndex={-1} className="mx-auto min-h-[70vh] max-w-6xl px-4 py-6 outline-none md:py-8">
          {import.meta.env.VITE_DEMO && (
            <p className="mb-4 rounded-lg bg-brand/15 px-3 py-2 text-xs">
              Local demo. The chain, money and Pyth price are made up, and a bot is trading so the
              charts move.
            </p>
          )}
          {error && data && (
            <p role="alert" className="mb-4 rounded-lg bg-bad/10 p-3 text-sm">
              Showing the last known data. Could not refresh: {error}
            </p>
          )}
          {body}
        </main>

        <footer className="border-t border-border px-4 pb-24 pt-6 text-center text-xs text-muted-foreground md:pb-8">
          Unaudited hackathon software. Not insurance, and not a price guarantee.{" "}
          <a href="#risks" className="font-semibold text-foreground underline underline-offset-2">
            Read the risks
          </a>
        </footer>

        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 flex gap-1 border-t border-border bg-card p-1.5 md:hidden">
          {links(true)}
        </nav>
        <Toaster
          theme={theme as "light" | "dark"}
          position="bottom-right"
          // Clear of the bottom navigation on phones.
          mobileOffset={{ bottom: 84 }}
          richColors
          closeButton
        />
      </TermsContext.Provider>
    </MotionConfig>
  );
}
