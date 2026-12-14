"use client";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="authwrap">
      <div className="authcard glass" role="alert">
        <h1 style={{ fontSize: 22 }}>Something went wrong</h1>
        <p className="sub">The page didn&apos;t load. It&apos;s usually a brief connection problem.</p>
        <button className="btn" onClick={() => reset()}>Try again</button>
      </div>
    </div>
  );
}
