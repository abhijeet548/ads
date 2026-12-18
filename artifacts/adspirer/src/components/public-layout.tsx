import { useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Zap, ChevronDown, Menu, X, LayoutDashboard, ArrowRight, Sparkles } from "lucide-react";
import { useAuth } from "@/context/auth";
import { DigitalRubixLogo } from "@/components/digital-rubix-logo";

const DOCS_LINKS = [
  { label: "Introduction", href: "/docs" },
  { label: "Google Ads Setup", href: "/docs/google-ads" },
  { label: "Meta Ads Setup", href: "/docs/meta-ads" },
  { label: "LinkedIn Ads Setup", href: "/docs/linkedin-ads" },
  { label: "TikTok Ads Setup", href: "/docs/tiktok-ads" },
  { label: "Amazon Ads Setup", href: "/docs/amazon-ads" },
  { label: "ChatGPT Ads Setup", href: "/docs/chatgpt-ads" },
  { label: "Microsoft Ads Setup", href: "/docs/microsoft-ads" },
  { label: "Claude Integration", href: "/docs/claude" },
  { label: "Cursor Integration", href: "/docs/cursor" },
  { label: "Claude Code CLI", href: "/docs/claude-code" },
  { label: "Windsurf & VS Code", href: "/setup" },
];

const PRICING_LINKS = [
  { label: "View All Plans", href: "/pricing" },
  { label: "Free Tier — $0/mo", href: "/pricing" },
  { label: "Plus Tier — $49/mo", href: "/pricing" },
  { label: "Pro Tier — $99/mo", href: "/pricing" },
  { label: "Max Tier — $199/mo", href: "/pricing" },
];

function NavDropdown({ label, items }: { label: string; items: { label: string; href: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button className="flex items-center gap-1 text-xs font-semibold text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white transition-colors py-2">
        {label} <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
      </button>
      {open && (
        <div className="absolute top-full left-0 mt-1 w-56 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-xl py-1.5 z-50">
          {items.map((item) => (
            <Link
              key={item.href + item.label}
              href={item.href}
              className="block px-4 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
            >
              {item.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function PublicNav() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { user, loading } = useAuth();
  const isLoggedIn = !loading && !!user;

  return (
    <>
      <nav className="border-b border-zinc-200/80 dark:border-zinc-800 px-4 sm:px-6 py-3.5 flex items-center justify-between max-w-7xl mx-auto sticky top-0 bg-white/90 dark:bg-zinc-950/90 backdrop-blur-md z-40 w-full transition-colors">
        <Link href={isLoggedIn ? "/dashboard" : "/"} className="flex items-center gap-2.5 flex-shrink-0 group">
          <DigitalRubixLogo size="md" />
        </Link>

        <div className="hidden md:flex items-center gap-7">
          <Link href="/#how-it-works" className="text-xs font-semibold text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white transition-colors">
            How it works
          </Link>
          <NavDropdown label="Pricing" items={PRICING_LINKS} />
          <NavDropdown label="Docs" items={DOCS_LINKS} />
          <Link href="/about" className="text-xs font-semibold text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white transition-colors">
            About
          </Link>

          {isLoggedIn ? (
            <Link href="/dashboard">
              <Button size="sm" className="h-8 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white gap-1.5 rounded-xl shadow-xs">
                <LayoutDashboard className="w-3.5 h-3.5" />
                Go to Dashboard
              </Button>
            </Link>
          ) : (
            <div className="flex items-center gap-2">
              <Link href="/sign-in">
                <Button variant="ghost" size="sm" className="h-8 text-xs font-semibold">
                  Sign In
                </Button>
              </Link>
              <Link href="/sign-up">
                <Button size="sm" className="h-8 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-xs">
                  Start Free Trial
                </Button>
              </Link>
            </div>
          )}
        </div>

        <button
          className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
          aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
        >
          {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </nav>

      {mobileMenuOpen && (
        <div className="md:hidden border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-4 py-4 space-y-3 z-30 relative shadow-xl">
          <Link href="/#how-it-works" className="block text-sm font-semibold py-1" onClick={() => setMobileMenuOpen(false)}>
            How it works
          </Link>
          <Link href="/pricing" className="block text-sm font-semibold py-1" onClick={() => setMobileMenuOpen(false)}>
            Pricing
          </Link>
          <Link href="/docs" className="block text-sm font-semibold py-1" onClick={() => setMobileMenuOpen(false)}>
            Documentation
          </Link>
          <Link href="/about" className="block text-sm font-semibold py-1" onClick={() => setMobileMenuOpen(false)}>
            About
          </Link>
          <div className="flex gap-2 pt-2 border-t">
            {isLoggedIn ? (
              <Link href="/dashboard" onClick={() => setMobileMenuOpen(false)} className="w-full">
                <Button size="sm" className="w-full bg-blue-600 text-white">
                  Dashboard
                </Button>
              </Link>
            ) : (
              <>
                <Link href="/sign-in" onClick={() => setMobileMenuOpen(false)} className="flex-1">
                  <Button variant="outline" size="sm" className="w-full">
                    Sign In
                  </Button>
                </Link>
                <Link href="/sign-up" onClick={() => setMobileMenuOpen(false)} className="flex-1">
                  <Button size="sm" className="w-full bg-blue-600 text-white">
                    Start Free
                  </Button>
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export function PublicFooter() {
  return (
    <footer className="border-t border-zinc-200/80 dark:border-zinc-800 bg-zinc-950 text-zinc-400">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-8 mb-12">
          <div className="col-span-2 md:col-span-1">
            <div className="mb-4">
              <DigitalRubixLogo size="md" tone="onDark" />
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Universal MCP server and control plane connecting AI agents to 7 advertising networks with 253 live tools.
            </p>
          </div>

          <div>
            <h4 className="font-semibold text-white text-xs uppercase tracking-wider mb-3">Product</h4>
            <ul className="space-y-2 text-xs">
              <li><Link href="/" className="hover:text-white transition-colors">How it Works</Link></li>
              <li><Link href="/pricing" className="hover:text-white transition-colors">Pricing</Link></li>
              <li><Link href="/docs" className="hover:text-white transition-colors">Documentation</Link></li>
              <li><Link href="/about" className="hover:text-white transition-colors">About Us</Link></li>
            </ul>
          </div>

          <div>
            <h4 className="font-semibold text-white text-xs uppercase tracking-wider mb-3">7 Ad Networks</h4>
            <ul className="space-y-2 text-xs">
              <li><Link href="/docs/google-ads" className="hover:text-white transition-colors">Google Ads</Link></li>
              <li><Link href="/docs/meta-ads" className="hover:text-white transition-colors">Meta Ads</Link></li>
              <li><Link href="/docs/linkedin-ads" className="hover:text-white transition-colors">LinkedIn Ads</Link></li>
              <li><Link href="/docs/tiktok-ads" className="hover:text-white transition-colors">TikTok Ads</Link></li>
              <li><Link href="/docs/amazon-ads" className="hover:text-white transition-colors">Amazon Ads</Link></li>
              <li><Link href="/docs/chatgpt-ads" className="hover:text-white transition-colors">ChatGPT Ads</Link></li>
              <li><Link href="/docs/microsoft-ads" className="hover:text-white transition-colors">Microsoft Ads</Link></li>
            </ul>
          </div>

          <div>
            <h4 className="font-semibold text-white text-xs uppercase tracking-wider mb-3">AI Integrations</h4>
            <ul className="space-y-2 text-xs">
              <li><Link href="/docs/claude" className="hover:text-white transition-colors">Claude.ai</Link></li>
              <li><Link href="/docs/cursor" className="hover:text-white transition-colors">Cursor</Link></li>
              <li><Link href="/docs/claude-code" className="hover:text-white transition-colors">Claude Code CLI</Link></li>
              <li><Link href="/docs/chatgpt" className="hover:text-white transition-colors">ChatGPT</Link></li>
              <li><Link href="/setup" className="hover:text-white transition-colors">Windsurf</Link></li>
              <li><Link href="/setup" className="hover:text-white transition-colors">Gemini CLI</Link></li>
            </ul>
          </div>

          <div>
            <h4 className="font-semibold text-white text-xs uppercase tracking-wider mb-3">Resources</h4>
            <ul className="space-y-2 text-xs">
              <li><Link href="/docs" className="hover:text-white transition-colors">API Reference</Link></li>
              <li><Link href="/privacy" className="hover:text-white transition-colors">Privacy Policy</Link></li>
              <li><Link href="/terms" className="hover:text-white transition-colors">Terms of Service</Link></li>
              <li><Link href="/setup" className="hover:text-white transition-colors">MCP Quickstart</Link></li>
            </ul>
          </div>
        </div>

        <div className="border-t border-zinc-800/80 pt-6 flex flex-col md:flex-row items-center justify-between gap-4 text-xs">
          <p className="text-zinc-500">© 2026 Digital Rubix Ads. All rights reserved.</p>
          <div className="flex items-center gap-6">
            <Link href="/privacy" className="hover:text-white transition-colors">Privacy</Link>
            <Link href="/terms" className="hover:text-white transition-colors">Terms</Link>
            <Link href="/docs" className="hover:text-white transition-colors">Docs</Link>
            <Link href="/sign-up" className="hover:text-white transition-colors">Sign Up</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
