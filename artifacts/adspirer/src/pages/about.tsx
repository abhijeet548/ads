import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { ArrowRight, Shield, Zap, Globe, Users, Sparkles, CheckCircle2 } from "lucide-react";
import { PublicNav, PublicFooter } from "@/components/public-layout";

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-zinc-50/70 dark:bg-zinc-950 flex flex-col justify-between text-foreground selection:bg-blue-500/20 transition-colors">
      <PublicNav />

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-12 sm:py-20">
        <div className="text-center mb-12 sm:mb-16">
          <div className="inline-flex items-center gap-2 bg-blue-50 dark:bg-blue-950/60 border border-blue-200/60 dark:border-blue-800 rounded-full px-4 py-1.5 text-xs sm:text-sm font-semibold text-blue-700 dark:text-blue-300 mb-6">
            <Users className="w-3.5 h-3.5 text-blue-600" />
            About Digital Rubix Ads
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 mb-6">
            The future of multi-platform ad management is conversational.
          </h1>
          <p className="text-base sm:text-lg md:text-xl text-zinc-600 dark:text-zinc-400 max-w-2xl mx-auto leading-relaxed">
            We built Digital Rubix because managing advertising campaigns shouldn't require juggling 7 different dashboards, brittle scripts, and an army of analysts.
          </p>
        </div>

        <div className="space-y-12 mb-16">
          {/* Mission Card */}
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-6 sm:p-8 shadow-2xs">
            <h2 className="text-xl sm:text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-3">Our Mission</h2>
            <p className="text-zinc-600 dark:text-zinc-300 text-base sm:text-lg leading-relaxed">
              To make sophisticated cross-network ad campaign management accessible to every business &mdash; not just enterprises with seven-figure agency retainers. By connecting the major advertising platforms to frontier AI agents via the open Model Context Protocol (MCP), we turn complex multi-channel management into natural, verified conversations.
            </p>
          </div>

          {/* Problem Statement */}
          <div className="space-y-4 text-zinc-600 dark:text-zinc-300 leading-relaxed text-sm sm:text-base">
            <h2 className="text-xl sm:text-2xl font-bold text-zinc-900 dark:text-zinc-100">The Problem We Solve</h2>
            <p>
              Modern growth teams are forced to operate across Google Ads, Meta Ads, LinkedIn Ads, TikTok, Amazon Ads, ChatGPT Ads, and Microsoft Ads simultaneously &mdash; each with its own walled garden, reporting schema, and rate limits. The context-switching alone costs hours every week.
            </p>
            <p>
              Frontier AI assistants like Claude, ChatGPT, Cursor, and Gemini CLI possess extraordinary reasoning capabilities &mdash; but lack direct, authenticated access to execute actions in advertising accounts.
            </p>
            <p>
              <strong>Digital Rubix Ads is that missing bridge.</strong> We provide schema-validated MCP tools for Google, Meta, LinkedIn and TikTok (Microsoft, Amazon and ChatGPT Ads coming soon), allowing your favorite AI clients to audit wasted spend, create ad creatives, reallocate budgets, and launch full-funnel campaigns safely.
            </p>
          </div>

          {/* Security Standards */}
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-6">
              Enterprise Security by Design
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                { icon: Shield, title: "Official OAuth 2.0 Only", desc: "We connect to your ad accounts strictly through sanctioned platform OAuth flows. We never see or store your account passwords." },
                { icon: Zap, title: "Granular Least-Privilege Scopes", desc: "You control which permissions to authorize, with read-only modes available for analytics audits." },
                { icon: Globe, title: "Encrypted at Rest & in Transit", desc: "All OAuth tokens and API secrets are encrypted using AES-256-GCM. Endpoints use strict TLS 1.3 encryption." },
                { icon: Users, title: "Human-in-the-Loop Safe", desc: "Campaign mutations require confirmation. Revoke account access anytime from your Digital Rubix dashboard or directly in provider settings." },
              ].map(({ icon: Icon, title, desc }) => (
                <div key={title} className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 shadow-2xs">
                  <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 flex items-center justify-center mb-3">
                    <Icon className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  </div>
                  <h3 className="font-bold text-sm text-zinc-900 dark:text-zinc-100 mb-1.5">{title}</h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">{desc}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* CTA Card */}
        <div className="bg-gradient-to-tr from-blue-600 to-cyan-500 rounded-2xl p-6 sm:p-10 text-center text-white shadow-lg shadow-blue-500/20">
          <h2 className="text-2xl sm:text-3xl font-bold mb-3">Ready to connect your AI agent?</h2>
          <p className="text-blue-100 text-sm sm:text-base mb-6 max-w-lg mx-auto">
            Get started with 15 free tool calls per month. No credit card required.
          </p>
          <Link href="/sign-up">
            <Button className="bg-white text-blue-600 hover:bg-blue-50 font-semibold px-7 h-10 rounded-xl shadow-xs">
              Get Started Free <ArrowRight className="w-4 h-4 ml-1.5" />
            </Button>
          </Link>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
