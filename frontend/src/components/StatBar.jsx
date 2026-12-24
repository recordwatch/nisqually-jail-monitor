import { formatDateTime } from '../format'

// If the last scrape is older than this, say so. Generous on purpose:
// status.lastUpdated has no timezone (it is Pacific time as the scraper saw
// it), so a visitor in another zone sees it shifted by a few hours.
const STALE_AFTER_HOURS = 6

function hoursSince(ts) {
  const t = new Date(ts).getTime()
  return isNaN(t) ? 0 : (Date.now() - t) / 3600000
}

// The in-custody count and last scrape time, as the lede sentence under the
// masthead (same place Mason's roster page puts its lede).
export default function StatBar({ status }) {
  const stale = hoursSince(status.lastUpdated) > STALE_AFTER_HOURS
  return (
    <p className="serif">
      {status.inCustody} people in custody now.
      <span className="lede-sub">Last updated {formatDateTime(status.lastUpdated)}</span>
      {stale && (
        <span className="lede-sub stale-warning" role="alert">
          This data may be out of date. The jail&apos;s roster could not be
          reached recently, so the list above may not match who is in custody now.
        </span>
      )}
    </p>
  )
}
