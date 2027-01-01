import Link from "next/link";

export default function DataDeletionPage() {
  return (
    <main className="min-h-screen bg-zinc-950 px-5 py-10 text-zinc-200">
      <div className="mx-auto max-w-2xl space-y-6 rounded-3xl border border-zinc-800 bg-zinc-900/70 p-6 sm:p-8">
        <div className="space-y-1 border-b border-zinc-800 pb-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-400">
            <img src="/logo-64.png" alt="RivaanshPrep" className="h-6 w-6 rounded-full object-cover ring-1 ring-white/15" />
            <span>RivaanshPrep • Rivaansh Studio</span>
          </div>
          <h1 className="text-2xl font-bold text-white">
            User Data Deletion Instructions
          </h1>
          <p className="text-xs text-zinc-400">
            Last Updated: November 28, 2026 • Contact:{" "}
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
            Option 1: Instant Self-Service Disconnect (In-App)
          </h2>
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>
              Log in to{" "}
              <span className="text-white">
                https://studio.rivaanshprep.com
              </span>
              .
            </li>
            <li>
              Open the <strong>Social</strong> tab and tap the trash icon next
              to your connected Facebook, Instagram, YouTube, or Google Drive
              account. This immediately deletes your encrypted OAuth tokens from
              our database.
            </li>
            <li>
              Open the <strong>Videos</strong> tab and tap{" "}
              <strong>Clean Drive</strong> (or delete individual videos) to
              permanently remove synced media metadata and files.
            </li>
          </ol>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
          <h2 className="text-base font-semibold text-white">
            Option 2: Revoke Access via Facebook / Meta Settings
          </h2>
          <p>
            You may also revoke Rivaansh Studio&apos;s permissions at any time in
            your Facebook account under{" "}
            <strong>
              Settings &amp; Privacy → Settings → Business Integrations
            </strong>{" "}
            and remove <strong>Rivaansh Studio / RivaanshPrep</strong>.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
          <h2 className="text-base font-semibold text-white">
            Option 3: Full Account &amp; Data Deletion Request by Email
          </h2>
          <p>
            To request complete deletion of your Rivaansh Studio user account,
            chat history, media metadata, and all connected platform tokens,
            email{" "}
            <a
              href="mailto:rivaanshprep@gmail.com?subject=Rivaansh%20Studio%20Data%20Deletion%20Request"
              className="text-indigo-400 hover:underline"
            >
              rivaanshprep@gmail.com
            </a>{" "}
            with the subject{" "}
            <strong>&ldquo;Rivaansh Studio Data Deletion Request&rdquo;</strong>{" "}
            and include your username or connected Facebook/Instagram account
            name. We will permanently delete all associated records within{" "}
            <strong>48 hours</strong> and confirm via email.
          </p>
        </section>

        <div className="flex flex-wrap gap-4 border-t border-zinc-800 pt-4 text-xs text-zinc-400">
          <Link href="/privacy" className="text-indigo-400 hover:underline">
            Privacy Policy
          </Link>
          <Link href="/terms" className="text-indigo-400 hover:underline">
            Terms of Service
          </Link>
          <Link href="/" className="text-zinc-300 hover:underline">
            Back to Rivaansh Studio
          </Link>
        </div>
      </div>
    </main>
  );
}
