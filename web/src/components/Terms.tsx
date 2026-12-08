import { createContext, useContext } from "react";

export interface TermsState {
  accepted: boolean;
  accept: (v: boolean) => void;
  region: "checking" | "ok" | "blocked";
}

export const TermsContext = createContext<TermsState>({
  accepted: false,
  accept: () => {},
  region: "checking",
});

export const useTerms = () => useContext(TermsContext);

/** Required before buying or depositing. Claims and withdrawals never need it. */
export function TermsCheck() {
  const { accepted, accept, region } = useTerms();
  if (region === "blocked") {
    return (
      <p className="rounded-lg bg-bad/10 p-3 text-xs">
        Buying and depositing are not available in your region. Claims and withdrawals still work.
      </p>
    );
  }
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-xs text-muted-foreground">
      <input
        type="checkbox"
        checked={accepted}
        onChange={(e) => accept(e.target.checked)}
        className="mt-0.5 size-4 shrink-0 accent-[var(--ring)]"
      />
      <span>
        I have read the{" "}
        <a href="#risks" className="font-semibold text-foreground underline underline-offset-2">
          risks
        </a>
        , I am allowed to use fixed-payout markets where I live, and I understand this software is
        unaudited and is not insurance.
      </span>
    </label>
  );
}
