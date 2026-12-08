import { Activity as ActivityIcon, CandlestickChart, Droplets, Wallet } from "lucide-react";
import { MotionConfig, motion } from "motion/react";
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
import { Landing } from "./pages/Landing.tsx";
import { Liquidity } from "./pages/Liquidity.tsx";
import { Markets } from "./pages/Markets.tsx";
import { Portfolio } from "./pages/Portfolio.tsx";
import { Risks } from "./pages/Risks.tsx";

const NAV = [
  { id: "markets", label: "Trade", icon: CandlestickChart },
  { id: "portfolio", label: "Portfolio", icon: Wallet },
  { id: "liquidity", label: "Liquidity", icon: Droplets },
  { id: "activity", label: "Activity", icon: ActivityIcon },
] as const;

/** The front page lives at the bare address; the app starts at #markets. */
const isLanding = (page: string) => page === "" || page === "home";
const isTrade = (page: string) =>
  !isLanding(page) && !["portfolio", "liquidity", "activity", "risks"].includes(page);

function useRoute() {
  const read = () => location.hash.slice(1).split("/");
  const [route, setRoute] = useState(read);
  useEffect(() => {
    let last = read()[0];
    const onHash = () => {
      const next = read();
      setRoute(next);
      // Picking another price line stays put; changing page starts at the top.
      if (isTrade(next[0]) !== isTrade(last) || !isTrade(next[0])) scrollTo(0, 0);
      last = next[0];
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

function Logo() {
  return (
    <a href="#" aria-label="Solvane home" className="flex items-center gap-2 rounded-lg">
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
        <defs>
          <linearGradient id="sun" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--brand)" />
            <stop offset="1" stopColor="var(--brand-2)" />
          </linearGradient>
        </defs>
        <path d="M5 20a11 11 0 0 1 22 0z" fill="url(#sun)" />
        <path d="M3 25h26" stroke="url(#sun)" strokeWidth="3" strokeLinecap="round" />
      </svg>
      <span className="font-display text-xl font-bold tracking-tight">Solvane</span>
    </a>
  );
}

export function App() {
  const [page = "", arg, side] = useRoute();
  const terms = useTermsState();
  const { data, error, refresh } = useChain();
  const histories = useHistories(data?.markets ?? []);
  const now = useNow();
  const active = isTrade(page) ? "markets" : page;

  const links = (mobile: boolean) =>
    NAV.map(({ id, label, icon: Icon }) => (
      <a
        key={id}
        href={`#${id}`}
        aria-current={active === id ? "page" : undefined}
        className={cn(
          "relative rounded-xl font-bold",
          mobile ? "flex flex-1 flex-col items-center gap-1 py-2 text-[11px]" : "px-3.5 py-2 text-sm",
          active === id ? "text-foreground" : "text-muted-foreground hover:text-foreground",
        )}
      >
        {active === id && (
          <motion.span
            layoutId={mobile ? "nav-mobile" : "nav"}
            // Behind every label, so it never covers one while sliding past.
            className="absolute inset-0 -z-10 rounded-xl bg-muted ring-1 ring-inset ring-border"
          />
        )}
        {mobile && <Icon className="relative size-5" />}
        <span className="relative">{label}</span>
        {id === "portfolio" && !!data?.positions.length && (
          <span className={cn("sunrise relative rounded-full px-1.5 text-[10px]", mobile ? "sr-only" : "ml-1.5")}>
            {data.positions.length}
          </span>
        )}
      </a>
    ));

  const landing = isLanding(page);
  let body;
  if (landing) body = <Landing />;
  else if (page === "risks") body = <Risks />;
  else if (page === "activity") body = <Activity data={data} histories={histories} />;
  else if (!data) {
    body = error ? (
      <Empty title="Could not read from the network">
        <p className="break-words">{error}</p>
        <Button onClick={refresh}>Try again</Button>
      </Empty>
    ) : (
      <div aria-busy="true" aria-label="Loading markets" className="grid gap-4 lg:grid-cols-[15rem_1fr_21rem]">
        <Skeleton className="h-96" />
        <Skeleton className="h-[32rem]" />
        <Skeleton className="h-96" />
      </div>
    );
  } else if (page === "portfolio") body = <Portfolio data={data} now={now} refresh={refresh} />;
  else if (page === "liquidity") body = <Liquidity data={data} refresh={refresh} />;
  else {
    body = (
      <Markets
        data={data}
        now={now}
        histories={histories}
        refresh={refresh}
        address={page === "market" ? arg : undefined}
        side={side === "no" ? "no" : "yes"}
      />
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <TermsContext.Provider value={terms}>
        <a
          href="#main"
          onClick={(e) => (e.preventDefault(), document.getElementById("main")?.focus())}
          className="sunrise sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:px-3 focus:py-2"
        >
          Skip to content
        </a>
        <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur-xl">
          <div className="mx-auto flex h-16 max-w-[90rem] items-center gap-3 px-4">
            <Logo />
            {!landing && (
              <nav aria-label="Main" className="isolate ml-4 hidden gap-1 md:flex">
                {links(false)}
              </nav>
            )}
            <div className="ml-auto flex items-center gap-2">
              {CLUSTER !== "mainnet-beta" && (
                <Badge className="hidden sm:inline-flex">
                  {CLUSTER === "localnet" ? "Local test chain" : `Test network: ${CLUSTER}`}
                </Badge>
              )}
              {landing ? (
                <Button asChild>
                  <a href="#markets">Open the app</a>
                </Button>
              ) : (
                <ConnectButton />
              )}
            </div>
          </div>
        </header>

        <main
          id="main"
          tabIndex={-1}
          className={cn(
            "mx-auto min-h-[75vh] outline-none",
            landing ? "" : "px-4 py-4 md:py-5",
            isTrade(page) ? "max-w-[90rem]" : landing ? "" : "max-w-6xl",
          )}
        >
          {import.meta.env.VITE_DEMO && !landing && (
            <p className="mb-4 rounded-xl bg-brand/12 px-3 py-2 text-xs">
              Local demo. The chain, money and Pyth price are made up, and a bot is trading so the charts
              move.
            </p>
          )}
          {error && data && !landing && (
            <p role="alert" className="mb-4 rounded-xl bg-bad/10 p-3 text-sm">
              Showing the last known data. Could not refresh: {error}
            </p>
          )}
          {body}
        </main>

        <footer
          className={cn(
            "border-t border-border px-4 pt-6 text-center text-xs text-muted-foreground md:pb-8",
            landing ? "pb-8" : "pb-24",
          )}
        >
          Unaudited hackathon software. Not insurance, and not a price guarantee.{" "}
          <a href="#risks" className="font-bold text-foreground underline underline-offset-2">
            Read the risks
          </a>
        </footer>

        {!landing && (
          <nav
            aria-label="Main"
            className="fixed inset-x-0 bottom-0 z-40 flex gap-1 border-t border-border bg-card p-1.5 md:hidden"
          >
            {links(true)}
          </nav>
        )}
        <Toaster theme="dark" position="bottom-right" mobileOffset={{ bottom: 84 }} richColors closeButton />
      </TermsContext.Provider>
    </MotionConfig>
  );
}
