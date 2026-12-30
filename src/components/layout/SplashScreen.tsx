export function SplashScreen() {
  return (
    <div className="app-splash" role="status" aria-live="polite" aria-label="Checking your CampusFlow session">
      <main className="app-splash-identity">
        <span className="app-splash-campus-mark">
          <img src="/campusflow-logo.svg" alt="" />
        </span>
        <p className="app-splash-eyebrow">Campus Event &amp; Attendance Platform</p>
        <h1>CampusFlow</h1>
        <div className="app-splash-progress" aria-hidden>
          <span />
        </div>
        <p className="app-splash-status">Preparing your secure environment</p>
      </main>

      <footer className="app-splash-footer">
        <span>Anti-Cheat Attendance Protection</span>
      </footer>
    </div>
  )
}
