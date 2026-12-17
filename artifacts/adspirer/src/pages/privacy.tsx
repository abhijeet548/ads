import { PublicNav, PublicFooter } from "@/components/public-layout";

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-zinc-50/70 dark:bg-zinc-950 flex flex-col justify-between text-foreground selection:bg-blue-500/20 transition-colors">
      <PublicNav />

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-16">
        <div className="mb-8 sm:mb-10">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 mb-2">
            Privacy Policy
          </h1>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
            Last updated: {new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}
          </p>
        </div>

        <div className="space-y-6">
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-6 text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed shadow-2xs">
            <section>
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 mb-2">1. Introduction</h2>
              <p>
                Digital Rubix Ads (&ldquo;we&rdquo;, &ldquo;our&rdquo;, &ldquo;us&rdquo;) operates an autonomous cross-network advertising management and MCP server platform. This Privacy Policy outlines how we collect, store, and process your data when you use our platform and APIs.
              </p>
            </section>

            <section>
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 mb-2">2. Information We Collect</h2>
              <div className="space-y-3">
                <div>
                  <h3 className="font-semibold text-zinc-800 dark:text-zinc-200">Account Credentials</h3>
                  <p>When you create an account, we securely store your email, encrypted password hash (Argon2/bcrypt), and optional profile display name. We never store plain text passwords.</p>
                </div>
                <div>
                  <h3 className="font-semibold text-zinc-800 dark:text-zinc-200">Ad Platform OAuth Tokens</h3>
                  <p>When connecting Google Ads, Meta Ads, LinkedIn Ads, TikTok, Amazon, ChatGPT Ads, or Microsoft Ads, we securely store OAuth access and refresh tokens. These tokens are encrypted at rest using AES-256-GCM.</p>
                </div>
                <div>
                  <h3 className="font-semibold text-zinc-800 dark:text-zinc-200">API Usage &amp; MCP Tool Execution</h3>
                  <p>We log execution metadata (tool name, parameters, execution timestamp, and HTTP status) to enforce your monthly quota and provide audit transparency. We do not sell or harvest your advertising data.</p>
                </div>
              </div>
            </section>

            <section>
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 mb-2">3. How We Use Your Data</h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>To authenticate your AI agents via bearer tokens and Model Context Protocol (SSE).</li>
                <li>To dispatch authorized campaign actions to your connected ad networks.</li>
                <li>To calculate monthly tool call consumption and manage subscription tier quotas.</li>
                <li>To detect anomalies and provide wasted-spend and creative fatigue diagnostics.</li>
              </ul>
            </section>

            <section>
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 mb-2">4. Third-Party Data Sharing</h2>
              <p className="mb-2">We share information only with authorized service providers necessary to operate the service:</p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li><strong>Ad Platforms:</strong> Google, Meta, LinkedIn, TikTok, Amazon, OpenAI, Microsoft (strictly to execute actions you instruct).</li>
                <li><strong>Payment Processors:</strong> Stripe and Razorpay (encrypted payment tokenization).</li>
                <li><strong>Cloud Infrastructure:</strong> PostgreSQL database with encrypted volume storage.</li>
              </ul>
            </section>

            <section>
              <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 mb-2">5. Data Retention &amp; Revocation</h2>
              <p>
                You retain complete ownership of your advertising accounts. You may disconnect any ad network or delete your account at any time from your Workspace Settings, which immediately purges all OAuth tokens from our databases.
              </p>
            </section>
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
