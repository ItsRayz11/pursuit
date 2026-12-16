"use client";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="land slim">
      <main className="lost" role="alert">
        <h1>Something went wrong</h1>
        <p className="lede">This page didn&apos;t load. Nothing was lost. Try again.</p>
        <div className="cta">
          <button type="button" className="btn big" onClick={() => reset()}>Try again</button>
        </div>
      </main>
    </div>
  );
}
