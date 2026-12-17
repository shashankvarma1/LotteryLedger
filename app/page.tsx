'use client'
import { useState, useEffect, useRef } from 'react'
import { supabase, SESSION_COLS } from '@/lib/supabase'
import type { Session, Book, TicketValue } from '@/lib/supabase'
import { bookTotals, ticketsForSession, finalTotal } from '@/lib/ledger'
import { PAST_DAYS, localDate, unlockedFor } from '@/lib/past-lock'

type SessionWithRevenue = Session & {
  computed_revenue: number
  computed_final:   number
}

export default function HomePage() {
  const [loading,     setLoading]     = useState(true)
  const [sessions,    setSessions]    = useState<SessionWithRevenue[]>([])
  const [creating,    setCreating]    = useState(false)
  const [createError, setCreateError] = useState('')
  const [userEmail,   setUserEmail]   = useState('')
  const [storeName,   setStoreName]   = useState('')
  const [storeId,     setStoreId]     = useState<string | null>(null)
  const [canPickDay,  setCanPickDay]  = useState(false) // admin, or past days unlocked in Settings
  const [pastDate,    setPastDate]    = useState(localDate(-1))
  const redirected = useRef(false)
  const today = new Date().toLocaleDateString('en-CA')

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!session) {
        if (!redirected.current) { redirected.current = true; window.location.href = '/auth' }
        return
      }
      setUserEmail(session.user.email ?? '')
      const sid   = localStorage.getItem('selected_store_id')
      const sname = localStorage.getItem('selected_store_name')
      if (!sid) { window.location.href = '/stores'; return }
      setStoreId(sid); setStoreName(sname || 'Store')

      // One session per store per day, shared by all staff — so list by store, not by user.
      const [{ data: sessionList }, { data: profile }, { data: lock }] = await Promise.all([
        supabase.from('sessions').select(SESSION_COLS)
          .eq('store_id', sid)
          .order('session_date', { ascending: false })
          .order('created_at',   { ascending: true }),
        supabase.from('profiles').select('role').eq('id', session.user.id).single(),
        // Errors (e.g. migration not run yet) leave lock null → no past-day calendar for staff.
        supabase.from('stores').select('past_lock, past_edit_users').eq('id', sid).single(),
      ])
      setCanPickDay(profile?.role === 'admin' || unlockedFor(lock, session.user.id))

      const list: Session[] = sessionList || []

      const noRedirect = new URLSearchParams(window.location.search).get('noredirect')
      if (!noRedirect) {
        // If old duplicates exist for today, open the first one created.
        const todayS = list.find((s: Session) => s.session_date === today)
        if (todayS && !redirected.current) {
          redirected.current = true
          window.location.href = `/session/${todayS.id}`
          return
        }
      }

      // Load live ticket values as fallback for sessions without snapshot
      const { data: tvs } = await supabase
        .from('ticket_values').select('*')
        .eq('store_id', sid).order('ticket_number')

      const recent = list.slice(0, 5)

      // One request for the recent sessions' books (instead of one per session).
      const { data: recentBooks } = recent.length
        ? await supabase.from('books').select('*').in('session_id', recent.map(s => s.id)).range(0, 4999)
        : { data: [] as Book[] }

      const enriched = recent.map(s => {
        const books = ((recentBooks || []) as Book[]).filter(b => b.session_id === s.id)
        // Same ticket list and math as the session page, so totals always match.
        const { revenue } = bookTotals(books, ticketsForSession(s, (tvs || []) as TicketValue[]))
        return { ...s, computed_revenue: revenue, computed_final: finalTotal(revenue, s) }
      })

      const rest = list.slice(5).map(s => ({ ...s, computed_revenue: 0, computed_final: 0 }))
      setSessions([...enriched, ...rest])
      setLoading(false)
    })
  }, [])

  async function signOut() {
    await supabase.auth.signOut()
    localStorage.removeItem('selected_store_id')
    localStorage.removeItem('selected_store_name')
    window.location.href = '/auth'
  }

  // Opens the store's session for `date`, creating it if nobody has yet.
  async function create(date: string = today) {
    if (!storeId || creating) return
    if (date !== today && !(date >= localDate(-PAST_DAYS) && date < today)) {
      setCreateError(`Pick a date within the last ${PAST_DAYS} days`)
      return
    }
    setCreating(true)
    setCreateError('')

    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { window.location.href = '/auth'; return }

      // That day's session for this store, whoever created it.
      const findToday = () => supabase
        .from('sessions').select('id')
        .eq('store_id', storeId)
        .eq('session_date', date)
        .order('created_at', { ascending: true })
        .limit(1).maybeSingle()

      const { data: existing, error: checkErr } = await findToday()

      if (checkErr) {
        setCreateError(`Error: ${checkErr.message}`)
        setCreating(false)
        return
      }

      if (existing) {
        window.location.href = `/session/${existing.id}`
        return
      }

      const { data: newSession, error: insertErr } = await supabase
        .from('sessions').insert({
          session_date:     date,
          price_per_ticket: 1,
          user_id:          session.user.id,
          store_id:         storeId,
          ticket_revenue:   0,
        }).select('id').single()

      // Someone else created that day's session at the same moment (blocked by the
      // unique index) — just open theirs.
      if (insertErr?.code === '23505') {
        const { data: theirs } = await findToday()
        if (theirs) { window.location.href = `/session/${theirs.id}`; return }
      }

      if (insertErr) {
        setCreateError(`Could not create session: ${insertErr.message}`)
        setCreating(false)
        return
      }

      if (newSession?.id) {
        window.location.href = `/session/${newSession.id}`
      } else {
        setCreateError('No session returned — please try again')
        setCreating(false)
      }
    } catch (err) {
      setCreateError(`Unexpected error: ${String(err)}`)
      setCreating(false)
    }
  }

  if (loading) return <div className="empty" style={{ marginTop: 80 }}>LOADING...</div>

  const dateLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
  })

  return (
    <div style={{ maxWidth: 480, margin: '0 auto' }}>
      <header className="hdr">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 20 }}>🎰</span>
          <div>
            <div className="hdr-title">{storeName.toUpperCase()}</div>
            <div className="hdr-sub">{userEmail}</div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <a href="/stores"   className="btn btn-ghost btn-sm">⇄</a>
          <a href="/account"  className="btn btn-ghost btn-sm">Account</a>
          <a href="/settings" className="btn btn-ghost btn-sm">Settings</a>
          <a href="/history"  className="btn btn-ghost btn-sm">History</a>
          <button onClick={signOut} className="btn btn-ghost btn-sm">Out</button>
        </div>
      </header>

      <div style={{ padding: '32px 18px' }}>
        <div style={{ fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--gold)', letterSpacing: '.1em', textTransform: 'uppercase', marginBottom: 8 }}>
          {dateLabel}
        </div>
        <h1 style={{ fontFamily: 'var(--serif)', fontSize: 28, fontWeight: 700, color: 'var(--ink)', marginBottom: 8, lineHeight: 1.2 }}>
          Today&#39;s Ledger
        </h1>
        <p style={{ fontSize: 13, color: 'var(--ink-faint)', marginBottom: 32, lineHeight: 1.6 }}>
          Store: <span style={{ color: 'var(--ink-mid)', fontWeight: 500 }}>{storeName}</span>
        </p>

        <button className="btn btn-gold" onClick={() => create()} disabled={creating}
          style={{ width: '100%', padding: '18px', fontSize: 16, borderRadius: 14 }}>
          {creating ? 'Opening...' : "Start Today's Ledger →"}
        </button>

        {canPickDay && (
          <div style={{ marginTop: 14, background: 'var(--card)', border: '1px solid var(--line-dk)', borderRadius: 14, padding: '14px 16px' }}>
            <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink)', marginBottom: 4 }}>📅 Enter a Past Day</div>
            <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginBottom: 12, lineHeight: 1.5 }}>
              Missed a day? Open or start the session for one of the last {PAST_DAYS} days.
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input type="date" value={pastDate}
                min={localDate(-PAST_DAYS)} max={localDate(-1)}
                onChange={e => setPastDate(e.target.value)}
                className="field-input" style={{ flex: 1, colorScheme: 'dark light' }} />
              <button className="btn btn-gold" onClick={() => create(pastDate)} disabled={creating || !pastDate}
                style={{ padding: '10px 18px', flexShrink: 0 }}>
                {creating ? '...' : 'Open →'}
              </button>
            </div>
          </div>
        )}

        {createError && (
          <div style={{ marginTop: 12, padding: '12px 16px', background: 'var(--rose-lt)', border: '1px solid var(--rose)', borderRadius: 10, fontSize: 12, color: 'var(--rose)', fontFamily: 'var(--mono)' }}>
            ⚠ {createError}
          </div>
        )}

        {sessions.length > 0 && (
          <div style={{ marginTop: 40 }}>
            <div style={{ fontFamily: 'var(--mono)', fontSize: 10, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--ink-faint)', marginBottom: 14 }}>
              Recent Sessions
            </div>
            <div style={{ background: 'var(--card)', border: '1px solid var(--line-dk)', borderRadius: 14, overflow: 'hidden' }}>
              {sessions.slice(0, 5).map((s, i) => {
                const ticketRev  = s.computed_revenue
                const sr50Net    = s.sr50_net_sales  ?? 0
                const sr50Cashes = s.sr50_cashes     ?? 0
                const ir34Cashes = s.ir34_totals     ?? 0
                const hasSR50    = sr50Net > 0 || sr50Cashes > 0 || ir34Cashes > 0
                const finalTotal = s.computed_final
                const hasData    = ticketRev > 0 || hasSR50

                return (
                  <a key={s.id} href={`/session/${s.id}`} className="hist-row"
                    style={{ borderBottom: i < Math.min(sessions.length, 5) - 1 ? '1px solid var(--line)' : 'none' }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 500, fontSize: 14 }}>
                        {new Date(s.session_date + 'T00:00:00').toLocaleDateString('en-US', {
                          weekday: 'short', month: 'short', day: 'numeric',
                        })}
                      </div>
                      {s.notes && (
                        <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 2 }}>{s.notes}</div>
                      )}
                    </div>

                    {hasData ? (
                      <div style={{ textAlign: 'right', marginRight: 6 }}>
                        <div style={{ fontFamily: 'var(--mono)', fontSize: 9, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase', color: hasSR50 ? (finalTotal >= 0 ? 'var(--emerald)' : 'var(--rose)') : 'var(--ink-faint)' }}>
                          {hasSR50 ? 'Final Total' : 'Tickets'}
                        </div>
                        <div style={{ fontFamily: 'var(--mono)', fontSize: 16, fontWeight: 700, color: hasSR50 ? (finalTotal >= 0 ? 'var(--emerald)' : 'var(--rose)') : 'var(--ink-mid)' }}>
                          {hasSR50 ? `$${finalTotal.toFixed(2)}` : `$${ticketRev.toFixed(2)}`}
                        </div>
                      </div>
                    ) : (
                      <div style={{ fontFamily: 'var(--mono)', fontSize: 12, color: 'var(--ink-ghost)', marginRight: 6 }}>
                        no data
                      </div>
                    )}

                    <span style={{ color: 'var(--ink-faint)', fontSize: 14 }}>→</span>
                  </a>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}