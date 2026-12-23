export default function NotFound() {
  return (
    <main className="site">
      <section className="panel empty">
        <h1>Page not found</h1>
        <p>This address does not match any page in Folio.</p>
        <a className="primary row" href="/">
          Back to Today
        </a>
      </section>
    </main>
  )
}
