import { ShieldCheck } from 'lucide-react'
import { APP_VERSION, ANTI_CHEAT_VERSION } from '../../config/versions'
import './about.css'

export function AboutPage() {
  return (
    <article className="about-page" aria-labelledby="about-title">
      <header className="about-heading">
        <img
          className="about-school-seal"
          src="/campusflow-logo.svg"
          alt="CampusFlow logo"
          width={96}
          height={96}
        />
        <div>
          <p className="about-label">About system</p>
          <h1 id="about-title">CampusFlow</h1>
          <p className="about-description">
            Campus event scheduling, student organizations, and anti-cheat attendance.
          </p>
        </div>
      </header>

      <footer className="about-versions" aria-label="Software versions">
        <div className="about-app-version">
          <span className="about-label">Application version</span>
          <span className="about-version-number">{APP_VERSION}</span>
        </div>
        <div className="about-security-version">
          <ShieldCheck size={36} aria-hidden="true" />
          <div>
            <div className="about-security-name">
              <strong>Anti-Cheat</strong>
              <span className="about-version-number" aria-label={`Anti-Cheat module version ${ANTI_CHEAT_VERSION}`}>
                {ANTI_CHEAT_VERSION}
              </span>
            </div>
            <p>Attendance Integrity Module</p>
          </div>
        </div>
      </footer>
    </article>
  )
}
