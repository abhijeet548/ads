import { cn } from "@/lib/utils";

interface DigitalRubixLogoProps {
  className?: string;
  iconOnly?: boolean;
  size?: "sm" | "md" | "lg";
}

export function DigitalRubixLogo({
  className,
  iconOnly = false,
  size = "md",
}: DigitalRubixLogoProps) {
  const iconSizeClasses = {
    sm: "w-7 h-7 rounded-lg",
    md: "w-8 h-8 rounded-xl",
    lg: "w-10 h-10 rounded-2xl",
  }[size];

  const svgSizeClasses = {
    sm: "w-3.5 h-3.5",
    md: "w-4 h-4",
    lg: "w-5 h-5",
  }[size];

  return (
    <div className={cn("flex items-center gap-2.5 group select-none", className)}>
      <div
        className={cn(
          "bg-gradient-to-tr from-blue-600 via-indigo-600 to-blue-500 flex items-center justify-center shadow-md shadow-blue-500/20 group-hover:scale-105 transition-transform text-white shrink-0",
          iconSizeClasses
        )}
      >
        {/* Official Digital Rubix # Emblem */}
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={svgSizeClasses}
          aria-label="Digital Rubix"
        >
          <line x1="4" y1="9" x2="20" y2="9" />
          <line x1="4" y1="15" x2="20" y2="15" />
          <line x1="10" y1="3" x2="8" y2="21" />
          <line x1="16" y1="3" x2="14" y2="21" />
        </svg>
      </div>

      {!iconOnly && (
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 leading-none">
            <span className="font-bold text-[14px] tracking-tight text-zinc-900 dark:text-zinc-100 truncate">
              Digital Rubix
            </span>
            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300 shrink-0 leading-none">
              Ads
            </span>
          </div>
          <span className="text-[10.5px] text-zinc-400 dark:text-zinc-500 font-medium leading-none block mt-1 truncate">
            AI Automation Suite
          </span>
        </div>
      )}
    </div>
  );
}

