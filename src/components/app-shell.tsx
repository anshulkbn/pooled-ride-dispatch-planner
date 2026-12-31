import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

const NAV = [
  { to: "/", label: "Batch dispatch" },
  { to: "/replay", label: "Rolling replay" },
  { to: "/benchmark", label: "Solver benchmark" },
  { to: "/tlc", label: "TLC demand & fleet" },
] as const;

function LogoMark() {
  return (
    <svg viewBox="0 0 32 32" className="size-7 shrink-0" aria-hidden="true">
      <path
        d="M7 8c5 0 6 8 9 8s4 8 9 8M7 24c5 0 6-8 9-8"
        fill="none"
        stroke="var(--primary)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <circle cx="7" cy="8" r="2.6" fill="var(--primary)" />
      <circle cx="7" cy="24" r="2.6" fill="var(--primary)" />
      <circle cx="25" cy="24" r="2.6" fill="var(--pool)" />
    </svg>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1500px] flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Link to="/" className="flex min-w-0 items-center gap-2.5">
            <LogoMark />
            <span className="truncate font-display text-base font-semibold tracking-tight">
              Ride-Pooling Dispatch Optimizer
            </span>
          </Link>
          <nav aria-label="Main" className="-mx-1 flex gap-1 overflow-x-auto">
            {NAV.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                activeOptions={{ exact: true }}
                className="whitespace-nowrap rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                activeProps={{ className: "bg-primary/15 !text-primary font-medium" }}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-6 sm:px-6">{children}</main>
      <footer className="border-t">
        <p className="mx-auto max-w-[1500px] px-4 py-4 text-xs text-muted-foreground sm:px-6">
          Offline prototype. Coordinates and travel times are approximate; route lines join
          representative points and are not street routes.
        </p>
      </footer>
    </div>
  );
}
