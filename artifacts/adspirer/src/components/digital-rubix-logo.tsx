import { cn } from "@/lib/utils";

interface DigitalRubixLogoProps {
  className?: string;
  /** Cube icon only (collapsed sidebar, tight spaces) */
  iconOnly?: boolean;
  size?: "sm" | "md" | "lg";
  /** Show the small "Ads" product label next to the logo */
  showProduct?: boolean;
  /** "auto" follows light/dark theme; "onDark" always uses the white-text version (dark footers, navy panels) */
  tone?: "auto" | "onDark";
}

/**
 * Official Digital Rubix logo (brand kit v2, digitalrubix.com/brand-assets).
 * Uses the original artwork only: navy-text version on light, white-text version on dark.
 * Brand rule: never under 120 px wide (digital), never stretched or recoloured.
 */
export function DigitalRubixLogo({ className, iconOnly = false, size = "md", showProduct = true, tone = "auto" }: DigitalRubixLogoProps) {
  if (iconOnly) {
    const box = { sm: "h-8 w-8", md: "h-9 w-9", lg: "h-11 w-11" }[size];
    return (
      <img
        src="/brand/icon.svg"
        alt="Digital Rubix"
        width={44}
        height={44}
        className={cn("shrink-0 select-none object-contain", box, className)}
        draggable={false}
      />
    );
  }

  // Horizontal logo is 814 × 263; heights keep it at or above the 120 px minimum width.
  const h = { sm: "h-10", md: "h-11", lg: "h-14" }[size];
  return (
    <div className={cn("flex items-center gap-2 select-none min-w-0", className)}>
      {tone === "auto" && <img src="/brand/logo-light.svg" alt="Digital Rubix" width={814} height={263} className={cn("w-auto shrink-0 dark:hidden", h)} draggable={false} />}
      <img src="/brand/logo-dark.svg" alt="Digital Rubix" width={814} height={263} className={cn("w-auto shrink-0", tone === "auto" && "hidden dark:block", h)} draggable={false} />
      {showProduct && (
        <span className="font-display text-[10px] font-bold uppercase tracking-[0.14em] px-1.5 py-0.5 rounded-md bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 shrink-0 leading-none">
          Ads
        </span>
      )}
    </div>
  );
}
