import Link from "next/link";

export default function NotFound() {
  return (
    <main className="app">
      <div className="content" style={{ justifyContent: "center" }}>
        <h1 className="title">Nothing here</h1>
        <p className="muted">That page doesn&apos;t exist. Check the link, or head back to the start.</p>
        <Link className="btn primary" href="/">
          Back to start
        </Link>
      </div>
    </main>
  );
}
