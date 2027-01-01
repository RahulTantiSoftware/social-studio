import Link from "next/link";

export default function TermsOfServicePage() {
  return (
    <main className="min-h-screen bg-zinc-950 px-5 py-10 text-zinc-200">
      <div className="mx-auto max-w-2xl space-y-6 rounded-3xl border border-zinc-800 bg-zinc-900/70 p-6 sm:p-8">
        <div className="space-y-1 border-b border-zinc-800 pb-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-400">
            <img src="/logo-64.png" alt="RivaanshPrep" className="h-6 w-6 rounded-full object-cover ring-1 ring-white/15" />
            <span>RivaanshPrep • Rivaansh Studio</span>
          </div>
          <h1 className="text-2xl font-bold text-white">Terms of Service</h1>
          <p className="text-xs text-zinc-400">
            Effective Date: November 28, 2026 • Contact:{" "}
            <a
              href="mailto:rivaanshprep@gmail.com"
              className="text-indigo-400 hover:underline"
            >
              rivaanshprep@gmail.com
            </a>
          </p>
        </div>

        <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
          <h2 className="text-base font-semibold text-white">
            1. Acceptance of Terms
          </h2>
          <p>
            By accessing or using Rivaansh Studio operated by RivaanshPrep at{" "}
            <span className="text-white">https://studio.rivaanshprep.com</span>,
            you agree to these Terms of Service and our{" "}
            <Link href="/privacy" className="text-indigo-400 hover:underline">
              Privacy Policy
            </Link>
            .
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
          <h2 className="text-base font-semibold text-white">
            2. Authorized Use &amp; Content Ownership
          </h2>
          <p>
            You retain 100% ownership of all videos, thumbnails, scripts,
            captions, and media you create or publish through Rivaansh Studio. You
            are responsible for ensuring that all content published to YouTube,
            Facebook, or Instagram complies with each platform&apos;s community
            guidelines, copyright laws, and terms of service.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
          <h2 className="text-base font-semibold text-white">
            3. Connected Social Accounts
          </h2>
          <p>
            Rivaansh Studio acts only on your explicit instructions when uploading
            videos to your connected YouTube, Facebook Page, Instagram Business,
            or Google Drive accounts. You may revoke access at any time inside
            the Social tab or directly in your Google / Meta account settings.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
          <h2 className="text-base font-semibold text-white">
            4. Service Availability
          </h2>
          <p>
            Rivaansh Studio is provided &ldquo;as is&rdquo; without warranties of
            any kind. We may update or discontinue features at any time to
            maintain security and compliance with third-party platform APIs.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
          <h2 className="text-base font-semibold text-white">5. Contact</h2>
          <p>
            For support or legal inquiries, contact RivaanshPrep at{" "}
            <a
              href="mailto:rivaanshprep@gmail.com"
              className="text-indigo-400 hover:underline"
            >
              rivaanshprep@gmail.com
            </a>
            .
          </p>
        </section>

        <div className="flex flex-wrap gap-4 border-t border-zinc-800 pt-4 text-xs text-zinc-400">
          <Link href="/privacy" className="text-indigo-400 hover:underline">
            Privacy Policy
          </Link>
          <Link
            href="/data-deletion"
            className="text-indigo-400 hover:underline"
          >
            User Data Deletion
          </Link>
          <Link href="/" className="text-zinc-300 hover:underline">
            Back to Rivaansh Studio
          </Link>
        </div>
      </div>
    </main>
  );
}
