"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="not-found">
      <h1>The club desk could not load.</h1>
      <p>Your saved tables and bills remain in the database.</p>
      <button className="button primary" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
