import { PublicNav, PublicFooter } from "@/components/public-layout";

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-zinc-50/70 dark:bg-zinc-950 flex flex-col justify-between text-foreground selection:bg-blue-500/20 transition-colors">
      <PublicNav />

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-16">
        <div className="mb-8 sm:mb-10">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 mb-2">
            Terms of Service
          </h1>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
            Last updated: {new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}
          </p>
        </div>

        <div className="space-y-6">
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-6 text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed shadow-2xs">
            <section>
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 mb-2">1. Agreement to Terms</h2>
              <p>
                By creating an account, connecting API keys, or using Digital Rubix Ads (&ldquo;the Service&rdquo;), you agree to be bound by these Terms of Service. If you disagree with any part of these terms, you may not use the Service.
              </p>
            </section>

            <section>
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 mb-2">2. Description of Service</h2>
              <p>
                Digital Rubix Ads provides an enterprise Model Context Protocol (MCP) server enabling conversational AI agents (Claude, ChatGPT, Cursor, Windsurf, Gemini CLI, Zed) to interface securely with supported advertising networks (currently Google Ads, Meta Ads, LinkedIn Ads and TikTok Ads).
              </p>
            </section>

            <section>
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 mb-2">3. Account Responsibilities</h2>
              <p className="mb-2">You are responsible for:</p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>Safeguarding your account credentials and Bearer API keys.</li>
                <li>Ensuring compliance with ad network policies (Google Ads Policy, Meta Advertising Standards, etc.).</li>
                <li>All advertising campaign spends and billing incurred directly on connected ad platforms.</li>
              </ul>
            </section>

            <section>
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 mb-2">4. Access</h2>
              <p>
                Digital Rubix Ads is an internal tool of Digital Rubix. Logins are created by the Digital Rubix admin for staff
                and partners; there is no public sign-up and no subscription or usage fee. Ad spend is billed by the ad
                platforms (Google, Meta) to the ad account owner, never by this tool.
              </p>
            </section>

            <section>
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 mb-2">5. Limitation of Liability</h2>
              <p>
                Digital Rubix Ads provides tools to assist and automate ad workflows. We are not liable for ad spend choices, auction fluctuations, campaign ROI, or platform account suspensions imposed by third-party ad networks. Always maintain human review before executing budget adjustments.
              </p>
            </section>
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
