import Link from "next/link";

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-zinc-950 px-5 py-10 text-zinc-200">
      <div className="mx-auto max-w-2xl space-y-6 rounded-3xl border border-zinc-800 bg-zinc-900/70 p-6 sm:p-8">
        <div className="space-y-1 border-b border-zinc-800 pb-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-400">
            <img src="/logo-64.png" alt="RivaanshPrep" className="h-6 w-6 rounded-full object-cover ring-1 ring-white/15" />
            <span>RivaanshPrep • Rivaansh Studio</span>
          </div>
          <h1 className="text-2xl font-bold text-white">Privacy Policy</h1>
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
            1. Overview
          </h2>
          <p>
            RivaanshPrep (&ldquo;we&rdquo;, &ldquo;our&rdquo;, or &ldquo;Rivaansh
            Studio&rdquo;) operates the web application at{" "}
            <span className="text-white">https://studio.rivaanshprep.com</span>.
            Rivaansh Studio enables authorized creators and channel operators to
            manage AI-generated video assets, store them in their connected
            Google Drive, and publish videos to their own connected YouTube,
            Facebook Page, and Instagram Business/Creator accounts.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
          <h2 className="text-base font-semibold text-white">
            2. Data We Collect &amp; Use
          </h2>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              <strong>Account Information:</strong> Username, channel display
              name, and role assigned by your studio administrator.
            </li>
            <li>
              <strong>Connected Platform OAuth Tokens:</strong> When you sign in
              with Google (YouTube / Google Drive) or Meta (Facebook Pages /
              Instagram Business), we store your encrypted OAuth access/refresh
              tokens, platform account ID, and channel/page display name solely
              to upload and manage content you explicitly request.
            </li>
            <li>
              <strong>Video Metadata:</strong> File name, title, duration,
              resolution, aspect ratio, file size, and cloud storage link so you
              can preview and publish your videos.
            </li>
          </ul>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
          <h2 className="text-base font-semibold text-white">
            3. How We Protect Your Data
          </h2>
          <p>
            All OAuth tokens are encrypted at rest using AES-256-GCM before
            storage and transmitted exclusively over HTTPS/TLS. We never sell,
            rent, or share your personal data or OAuth tokens with third-party
            advertisers or data brokers.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
          <h2 className="text-base font-semibold text-white">
            4. Third-Party Platform Policies
          </h2>
          <p>
            Use of Google Drive and YouTube APIs adheres to the Google API
            Services User Data Policy (including Limited Use requirements). Use
            of Facebook and Instagram APIs adheres to Meta Platform Terms and
            Developer Policies.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
          <h2 className="text-base font-semibold text-white">
            5. Data Retention &amp; Deletion
          </h2>
          <p>
            You may disconnect any YouTube, Facebook, Instagram, or Google Drive
            account at any time from the <strong>Social</strong> tab inside
            Rivaansh Studio, which immediately deletes the stored OAuth token. For
            full account and data deletion instructions, visit our{" "}
            <Link
              href="/data-deletion"
              className="text-indigo-400 hover:underline"
            >
              Data Deletion page
            </Link>{" "}
            or email{" "}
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
          <Link href="/terms" className="text-indigo-400 hover:underline">
            Terms of Service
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
