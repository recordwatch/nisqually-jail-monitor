import { useState } from 'react'
import { displayName } from '../names'
import {
  formatDate, formatTime, formatDateTime, formatMoney, timeHeld, agencyName,
  levelName, raceName, sexName, formatHeight, bookingStart, releaseTime
} from '../format'

// One person as a ruled row that opens to show details, as on Mason's roster
// page. Same fields as before; only the layout changed.
export default function BookingCard({ entry }) {
  // Details are only built once a row is opened (the Released page is long).
  const [open, setOpen] = useState(false)

  const isReleased = entry.status === 'released'
  const held = isReleased ? timeHeld(bookingStart(entry), entry.releasedAt) : null
  // The roster gives a booking date only; show when we first saw them for new bookings.
  const seen = !entry.baseline && !entry.fromReleaseList && entry.firstSeen ? ` (seen ${formatTime(entry.firstSeen)})` : ''

  return (
    <details className="inmate-row" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>
        <span className="inmate-name">{displayName(entry.name)}</span>
        <span className="inmate-meta">
          {held && <span className="inmate-held">Held {held}</span>}
          <span className="inmate-time">Booked {entry.bookedAt ? formatDate(entry.bookedAt) : 'N/A'}{seen}</span>
          <span className={`tag ${isReleased ? 'tag-released' : 'tag-custody'}`}>
            {isReleased ? 'Released' : 'In Custody'}
          </span>
        </span>
        <svg className="chevron" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6"/></svg>
      </summary>

      {open && <div className="inmate-details">
        <div className="detail-row">
          <span className="detail-label">Booking</span>
          <span className="detail-value">#{entry.id}</span>
        </div>
        {isReleased && entry.releasedAt && (
          <div className="detail-row">
            <span className="detail-label">Released</span>
            <span className="detail-value">
              {releaseTime(entry, formatDateTime)}
              {held && <span className="inmate-held"> · Time held: {held}</span>}
            </span>
          </div>
        )}
        {entry.fromReleaseList && (
          <div className="detail-row">
            <span className="detail-value">
              Booked and released between our checks — taken from the jail's release list.
            </span>
          </div>
        )}
        {!isReleased && entry.schedRelease && (
          <div className="detail-row">
            <span className="detail-label">Scheduled release</span>
            <span className="detail-value">{formatDate(entry.schedRelease)}</span>
          </div>
        )}

        <dl className="detail-grid">
          <div><dt className="detail-label">Age</dt><dd className="detail-value">{entry.age || 'N/A'}</dd></div>
          <div><dt className="detail-label">Sex</dt><dd className="detail-value">{sexName(entry.sex)}</dd></div>
          <div><dt className="detail-label">Race</dt><dd className="detail-value">{raceName(entry.race)}</dd></div>
          <div><dt className="detail-label">Height</dt><dd className="detail-value">{formatHeight(entry.height)}</dd></div>
          <div><dt className="detail-label">Weight</dt><dd className="detail-value">{entry.weight ? `${entry.weight} lbs` : 'N/A'}</dd></div>
          <div><dt className="detail-label">Arresting Agency</dt><dd className="detail-value">{agencyName(entry.arrestingAgency)}</dd></div>
          <div><dt className="detail-label">Total Bond</dt><dd className="detail-value">{formatMoney(entry.bondTotal) || 'None'}</dd></div>
        </dl>

        {entry.charges?.length > 0 && (
          <div className="charges">
            <h4 className="detail-label">Charges ({entry.charges.length})</h4>
            {entry.charges.map((c, i) => (
              <div key={i} className="charge-row">
                <div className="charge-violation">
                  {c.violation}
                  {c.level && <span className="charge-add-desc"> — {levelName(c.level)}</span>}
                  {c.cleared && <span className="charge-cleared"> ✓ Cleared</span>}
                </div>
                {c.clearance && <div className="charge-sub">Clearance: {c.clearance}</div>}
                {(c.bondBailType || c.bondAmount || c.cashAmount) && (
                  <div className="charge-sub">
                    Bond: {[c.bondBailType, formatMoney(c.bondAmount), c.cashAmount ? `cash ${formatMoney(c.cashAmount)}` : null].filter(Boolean).join(' · ')}
                  </div>
                )}
                {c.nextCourtDate && <div className="charge-sub">Next court: {formatDate(c.nextCourtDate)}</div>}
                {c.arrestAgency && <div className="charge-sub">Arrested by: {agencyName(c.arrestAgency)}</div>}
              </div>
            ))}
          </div>
        )}
      </div>}
    </details>
  )
}
