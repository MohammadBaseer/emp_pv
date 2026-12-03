import Link from "next/link";

export default function NotFound() {
  return (
    <div className="auth-wrap">
      <div className="card card-pad auth-card" style={{ textAlign: "center" }}>
        <h1 style={{ marginTop: 0 }}>Page not found</h1>
        <p className="muted">The page you are looking for does not exist.</p>
        <Link className="btn btn-primary" href="/start">Go to your team</Link>
      </div>
    </div>
  );
}
