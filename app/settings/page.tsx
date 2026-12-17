'use client'
import { useState, useEffect, useRef } from 'react'
import { supabase } from '@/lib/supabase'
import { parseTicketSheets, diffTickets } from '@/lib/ticket-import'
import { PAST_DAYS } from '@/lib/past-lock'
import type { ImportDiff } from '@/lib/ticket-import'

type TV = { ticket_number: number; value: number; book_size: number }
type ImportPreview = { fileName: string; diff: ImportDiff; problems: string[] }
type StaffUser = { id: string; email: string; display_name: string | null; role: string }

function InlineEdit({ value, prefix, onSave, onEnter, color }: {
  value: number
  prefix?: string
  onSave: (v: number) => void
  onEnter?: () => void
  color?: string
}) {
  const [editing, setEditing] = useState(false)
  const [draft,   setDraft]   = useState('')
  const ref = useRef<HTMLInputElement>(null)

  function startEdit() {
    setEditing(true)
    setDraft(String(value))
    setTimeout(() => { ref.current?.focus(); ref.current?.select() }, 20)
  }

  function commit() {
    setEditing(false)
    const parsed = parseFloat(draft)
    if (!isNaN(parsed) && parsed >= 0) onSave(parsed)
  }

  if (editing) {
    return (
      <input
        ref={ref}
        type="number" inputMode="decimal"
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); commit(); setTimeout(() => onEnter?.(), 60) }
          if (e.key === 'Escape') setEditing(false)
        }}
        style={{
          width: '100%', height: 48, padding: '0 10px',
          fontFamily: 'var(--mono)', fontSize: 15, fontWeight: 700,
          textAlign: 'right', border: 'none',
          background: 'rgba(240,165,0,0.08)',
          outline: '2px solid var(--gold)',
          color: 'var(--ink)', borderRadius: 0,
        }}
      />
    )
  }

  return (
    <div onClick={startEdit} style={{
      height: 48, display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
      padding: '0 10px', cursor: 'text',
      fontFamily: 'var(--mono)', fontSize: 15, fontWeight: 700,
      color: color || 'var(--ink)',
    }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        {prefix && <span style={{ fontSize: 12, fontWeight: 400, opacity: .6 }}>{prefix}</span>}
        {value % 1 === 0 ? value : value.toFixed(2)}
        <span style={{ fontSize: 10, color: 'var(--ink-ghost)', marginLeft: 2 }}>✎</span>
      </span>
    </div>
  )
}

function Toggle({ on, onClick, disabled }: { on: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} role="switch" aria-checked={on}
      style={{ width: 48, height: 28, borderRadius: 100, border: 'none', cursor: disabled ? 'wait' : 'pointer', background: on ? 'var(--emerald)' : 'var(--line-dk)', position: 'relative', transition: 'background .2s', flexShrink: 0, opacity: disabled ? .6 : 1 }}>
      <div style={{ width: 22, height: 22, borderRadius: '50%', background: '#fff', position: 'absolute', top: 3, left: on ? 23 : 3, transition: 'left .2s', boxShadow: '0 1px 4px rgba(0,0,0,0.3)' }} />
    </button>
  )
}

export default function SettingsPage() {
  const [tickets,    setTickets]    = useState<TV[]>([])
  const [loading,    setLoading]    = useState(true)
  const [ownerUserId,setOwnerUserId]= useState<string | null>(null) // store owner's user_id
  const [storeId,    setStoreId]    = useState<string | null>(null)
  const [storeName,  setStoreName]  = useState('')
  const [flash,      setFlash]      = useState('')
  const [flashErr,   setFlashErr]   = useState(false)
  const [showSetup,  setShowSetup]  = useState(false)
  const [lastTicket, setLastTicket] = useState('')
  const [defaultVal, setDefaultVal] = useState('')
  const [defaultSize,setDefaultSize]= useState('100')
  const [generating, setGenerating] = useState(false)
  const [newNum,     setNewNum]     = useState('')
  const [newVal,     setNewVal]     = useState('')
  const [newSize,    setNewSize]    = useState('100')
  const [adding,     setAdding]     = useState(false)
  const [search,     setSearch]     = useState('')
  const [reading,    setReading]    = useState(false)
  const [importing,  setImporting]  = useState(false)
  const [importErr,  setImportErr]  = useState('')
  const [preview,    setPreview]    = useState<ImportPreview | null>(null)
  const [lightMode,  setLightMode]  = useState(false)
  const [largeFonts, setLargeFonts] = useState(false)
  // Past-day lock (admins only)
  const [isAdmin,    setIsAdmin]    = useState(false)
  const [lockReady,  setLockReady]  = useState(false) // false → columns missing (migration not run)
  const [pastLock,   setPastLock]   = useState(true)
  const [pastUsers,  setPastUsers]  = useState<string[]>([])
  const [staff,      setStaff]      = useState<StaffUser[]>([])
  const [lockSaving, setLockSaving] = useState(false)

  const valueCellRefs    = useRef<(HTMLDivElement | null)[]>([])
  const bookSizeCellRefs = useRef<(HTMLDivElement | null)[]>([])
  const redirected = useRef(false)
  const fileRef    = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const lm = localStorage.getItem('light_mode') === 'true'
    const lf = localStorage.getItem('large_fonts') === 'true'
    setLightMode(lm); setLargeFonts(lf)
    if (lm) document.body.classList.add('light')
    if (lf) document.body.classList.add('text-lg')

    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!session) {
        if (!redirected.current) { redirected.current = true; window.location.href = '/auth' }
        return
      }
      const sid   = localStorage.getItem('selected_store_id')
      const sname = localStorage.getItem('selected_store_name')
      if (!sid) { window.location.href = '/stores'; return }
      setStoreId(sid)
      setStoreName(sname || 'Store')

      // Get store owner's user_id — ticket_values are stored under owner's user_id
      const { data: storeData } = await supabase
        .from('stores').select('user_id').eq('id', sid).single()
      const ownerId = storeData?.user_id || session.user.id
      setOwnerUserId(ownerId)

      // Load tickets by store_id only (works for both owner and shared users)
      const { data } = await supabase.from('ticket_values').select('*')
        .eq('store_id', sid).order('ticket_number')
      setTickets(data || [])
      setLoading(false)

      // Past-day lock settings — only admins see and change them.
      const { data: prof } = await supabase.from('profiles').select('role').eq('id', session.user.id).single()
      if (prof?.role !== 'admin') return
      setIsAdmin(true)
      const [{ data: lock, error: lockErr }, { data: acc }] = await Promise.all([
        supabase.from('stores').select('past_lock, past_edit_users').eq('id', sid).single(),
        supabase.from('store_access').select('user_id').eq('store_id', sid),
      ])
      if (lockErr || !lock) return
      setPastLock(lock.past_lock !== false)
      setPastUsers(lock.past_edit_users ?? [])
      const ids = Array.from(new Set([ownerId, ...(acc || []).map((a: { user_id: string }) => a.user_id)]))
      const { data: people } = await supabase.from('profiles')
        .select('id, email, display_name, role').in('id', ids).order('email')
      setStaff(people || [])
      setLockReady(true)
    })
  }, [])

  // Saves both lock fields together; reverts the screen if the save fails.
  async function saveLock(nextLock: boolean, nextUsers: string[]) {
    if (!storeId || lockSaving) return
    const prevLock = pastLock, prevUsers = pastUsers
    setPastLock(nextLock); setPastUsers(nextUsers); setLockSaving(true)
    const { data, error } = await supabase.from('stores')
      .update({ past_lock: nextLock, past_edit_users: nextUsers })
      .eq('id', storeId).select('id')
    setLockSaving(false)
    if (error || !data || data.length === 0) {
      setPastLock(prevLock); setPastUsers(prevUsers)
      // No error but nothing updated → the database refused (row-level security).
      showFlash(error ? SAVE_FAILED : '⚠ Not allowed — run supabase-migration-past-lock-admin-update.sql', true)
      return
    }
    showFlash('✓ Saved')
  }

  function toggleLightMode() {
    const next = !lightMode; setLightMode(next)
    localStorage.setItem('light_mode', String(next))
    document.body.classList.toggle('light', next)
  }

  function toggleLargeFonts() {
    const next = !largeFonts; setLargeFonts(next)
    localStorage.setItem('large_fonts', String(next))
    document.body.classList.toggle('text-lg', next)
  }

  function showFlash(msg: string, isError = false) {
    setFlash(msg); setFlashErr(isError)
    setTimeout(() => setFlash(''), isError ? 4000 : 2500)
  }
  const SAVE_FAILED = '⚠ Not saved — check connection'

  const filtered = tickets.filter(t =>
    search === '' || String(t.ticket_number).includes(search) || String(t.value).includes(search)
  )

  async function saveField(ticket_number: number, field: 'value' | 'book_size', val: number) {
    if (!ownerUserId || !storeId) return
    const existing = tickets.find(t => t.ticket_number === ticket_number)
    if (!existing) return
    const updated = { ...existing, [field]: val }
    if (updated.value === existing.value && updated.book_size === existing.book_size) return
    const { error } = await supabase.from('ticket_values').upsert({
      ticket_number,
      value:     updated.value,
      book_size: updated.book_size,
      user_id:   ownerUserId,  // always use owner's user_id
      store_id:  storeId,
    })
    if (error) { showFlash(SAVE_FAILED, true); return }
    setTickets(prev => prev.map(t => t.ticket_number === ticket_number ? updated : t))
    if (navigator.vibrate) navigator.vibrate(30)
  }

  async function handleGenerate() {
    const last = parseInt(lastTicket)
    const val  = parseFloat(defaultVal)
    const size = parseInt(defaultSize) || 100
    if (!last || last < 1 || isNaN(val) || val < 0 || !ownerUserId || !storeId) return
    const overwritten = tickets.filter(t => t.ticket_number <= last).length
    if (overwritten > 0 && !confirm(
      `This will RESET ${overwritten} existing ticket${overwritten > 1 ? 's' : ''} (#1–#${last}) to $${val.toFixed(2)} with ${size} per book.

` +
      `Their current prices will be lost. Continue?`
    )) return
    setGenerating(true)
    const rows = Array.from({ length: last }, (_, i) => ({
      ticket_number: i + 1, value: val, book_size: size,
      user_id: ownerUserId, store_id: storeId,
    }))
    let failed = false
    for (let i = 0; i < rows.length; i += 50) {
      const { error } = await supabase.from('ticket_values').upsert(rows.slice(i, i + 50))
      if (error) { failed = true; break }
    }
    // Reload either way so the screen shows what is really saved.
    const { data } = await supabase.from('ticket_values').select('*')
      .eq('store_id', storeId).order('ticket_number')
    if (data) setTickets(data)
    setGenerating(false)
    if (failed) { showFlash('⚠ Some tickets were not saved — check connection and try again', true); return }
    setShowSetup(false); setLastTicket(''); setDefaultVal(''); setDefaultSize('100')
    showFlash(`✓ ${last} tickets created`)
  }

  // Reads the file and shows what would change. Nothing is saved until confirmed.
  async function handleFile(file: File) {
    if (!storeId) return
    setPreview(null); setImportErr(''); setReading(true)
    try {
      const { default: readXlsx } = await import('read-excel-file/browser')
      const parsed = parseTicketSheets(await readXlsx(file))
      if (!parsed) {
        setImportErr('Could not find the columns. The file needs a header row with Ticket No, Ticket Value and Tickets/Book.')
        return
      }
      if (parsed.tickets.length === 0) {
        setImportErr(`No usable tickets in this file. ${parsed.problems[0] ?? 'There are no rows under the header.'}`)
        return
      }
      // Compare with what is saved right now, not what this page loaded earlier.
      const { data, error } = await supabase.from('ticket_values').select('*')
        .eq('store_id', storeId).order('ticket_number')
      if (error || !data) { setImportErr('Could not load current tickets — check connection and try again.'); return }
      setTickets(data)
      setPreview({ fileName: file.name, diff: diffTickets(data, parsed.tickets), problems: parsed.problems })
    } catch {
      setImportErr('Could not read this file. Make sure it is an Excel .xlsx file (not .xls or .csv).')
    } finally {
      setReading(false)
    }
  }

  async function confirmImport() {
    if (!preview || !ownerUserId || !storeId) return
    const rows = [...preview.diff.added, ...preview.diff.changed.map(c => c.next)]
      .map(t => ({ ...t, user_id: ownerUserId, store_id: storeId }))
    setImporting(true)
    // One request, so either every ticket is saved or none is.
    const { error } = await supabase.from('ticket_values').upsert(rows)
    if (error) { setImporting(false); showFlash(SAVE_FAILED, true); return }
    const saved = new Map(rows.map(t => [t.ticket_number, { ticket_number: t.ticket_number, value: t.value, book_size: t.book_size }]))
    setTickets(prev => [...prev.filter(t => !saved.has(t.ticket_number)), ...Array.from(saved.values())]
      .sort((a, b) => a.ticket_number - b.ticket_number))
    setImporting(false); setPreview(null)
    showFlash(`✓ ${rows.length} ticket${rows.length > 1 ? 's' : ''} updated`)
  }

  async function addTicket() {
    const num  = parseInt(newNum)
    const val  = parseFloat(newVal)
    const size = parseInt(newSize) || 100
    if (!num || isNaN(num) || isNaN(val) || val < 0 || !ownerUserId || !storeId) return
    const existing = tickets.find(t => t.ticket_number === num)
    if (existing && !confirm(`Ticket #${num} already exists ($${existing.value}). Replace it with $${val.toFixed(2)}?`)) return
    setAdding(true)
    const { error } = await supabase.from('ticket_values').upsert({
      ticket_number: num, value: val, book_size: size,
      user_id: ownerUserId, store_id: storeId,
    })
    if (error) { setAdding(false); showFlash(SAVE_FAILED, true); return }
    setTickets(prev => {
      const rest = prev.filter(t => t.ticket_number !== num)
      return [...rest, { ticket_number: num, value: val, book_size: size }]
        .sort((a, b) => a.ticket_number - b.ticket_number)
    })
    setNewNum(''); setNewVal(''); setNewSize('100'); setAdding(false)
    showFlash(`✓ Ticket #${num} = $${val.toFixed(2)} (${size}/book)`)
  }

  async function deleteTicket(ticket_number: number) {
    if (!confirm(`Delete ticket #${ticket_number}?`)) return
    const { error } = await supabase.from('ticket_values').delete()
      .eq('ticket_number', ticket_number)
      .eq('store_id', storeId!)
    if (error) { showFlash(SAVE_FAILED, true); return }
    setTickets(prev => prev.filter(t => t.ticket_number !== ticket_number))
    showFlash('Deleted')
  }

  async function signOut() {
    await supabase.auth.signOut()
    localStorage.removeItem('selected_store_id'); localStorage.removeItem('selected_store_name')
    window.location.href = '/auth'
  }

  if (loading) return <div className="empty" style={{ marginTop: 80 }}>LOADING...</div>

  return (
    <div style={{ maxWidth: 480, margin: '0 auto', paddingBottom: 60 }}>
      <header className="hdr">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <a href="/?noredirect=1" style={{ color: 'var(--ink-faint)', textDecoration: 'none', fontSize: 20, padding: '4px 8px 4px 0', lineHeight: 1 }}>←</a>
          <div>
            <div className="hdr-title">TICKET VALUES</div>
            <div className="hdr-sub">{storeName} · {tickets.length} TICKETS</div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {flash && <span style={{ fontFamily: 'var(--mono)', fontSize: 11, color: flashErr ? 'var(--rose)' : 'var(--emerald)', fontWeight: 600 }}>{flash}</span>}
          <button onClick={signOut} className="btn btn-ghost btn-sm">Out</button>
        </div>
      </header>

      {/* Display preferences */}
      <div style={{ margin: '18px 18px 0', background: 'var(--card)', border: '1px solid var(--line-dk)', borderRadius: 14, padding: '16px 18px' }}>
        <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 14, color: 'var(--ink)' }}>Display</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>Light Mode</div>
              <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 2 }}>Better in bright environments</div>
            </div>
            <button onClick={toggleLightMode} style={{ width: 48, height: 28, borderRadius: 100, border: 'none', cursor: 'pointer', background: lightMode ? 'var(--emerald)' : 'var(--line-dk)', position: 'relative', transition: 'background .2s' }}>
              <div style={{ width: 22, height: 22, borderRadius: '50%', background: '#fff', position: 'absolute', top: 3, left: lightMode ? 23 : 3, transition: 'left .2s', boxShadow: '0 1px 4px rgba(0,0,0,0.3)' }} />
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>Large Text</div>
              <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 2 }}>Bigger numbers in the ledger</div>
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <button onClick={() => { if (largeFonts) toggleLargeFonts() }}
                style={{ width: 32, height: 32, borderRadius: 8, border: '1px solid var(--line-dk)', background: !largeFonts ? 'var(--gold)' : 'var(--card)', color: !largeFonts ? 'var(--navy)' : 'var(--ink-faint)', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>A</button>
              <button onClick={() => { if (!largeFonts) toggleLargeFonts() }}
                style={{ width: 32, height: 32, borderRadius: 8, border: '1px solid var(--line-dk)', background: largeFonts ? 'var(--gold)' : 'var(--card)', color: largeFonts ? 'var(--navy)' : 'var(--ink-faint)', fontWeight: 700, fontSize: 18, cursor: 'pointer' }}>A</button>
            </div>
          </div>
        </div>
      </div>

      {/* Past-day lock — admins only */}
      {isAdmin && (
        <div style={{ margin: '12px 18px 0', background: 'var(--card)', border: '1px solid var(--line-dk)', borderRadius: 14, padding: '16px 18px' }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4, color: 'var(--ink)' }}>🔒 Past Sessions Lock</div>
          <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginBottom: 14, lineHeight: 1.6 }}>
            When on, staff can only view sessions from previous days at {storeName}. Unlocked staff can open the last {PAST_DAYS} days from the calendar on the home screen and edit them. Admins can always edit.
          </div>
          {!lockReady ? (
            <div style={{ fontSize: 12, color: 'var(--rose)', lineHeight: 1.6 }}>
              Not available yet — run supabase-migration-past-lock.sql in the Supabase SQL Editor.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)' }}>Lock previous days</div>
                  <div style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 2 }}>
                    {pastLock ? 'On for this store' : `Off — everyone can edit the last ${PAST_DAYS} days`}
                  </div>
                </div>
                <Toggle on={pastLock} disabled={lockSaving} onClick={() => saveLock(!pastLock, pastUsers)} />
              </div>

              {pastLock && staff.filter(u => u.role !== 'admin').length > 0 && (
                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                  <div style={{ fontFamily: 'var(--mono)', fontSize: 9, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--ink-faint)', marginBottom: 8 }}>
                    Allowed to edit past days
                  </div>
                  {staff.filter(u => u.role !== 'admin').map(u => {
                    const allowed = pastUsers.includes(u.id)
                    return (
                      <div key={u.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0' }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13, color: 'var(--ink)', overflowWrap: 'anywhere' }}>{u.display_name || u.email}</div>
                          <div style={{ fontSize: 11, color: allowed ? 'var(--emerald)' : 'var(--ink-faint)', marginTop: 2 }}>
                            {allowed ? `Can edit the last ${PAST_DAYS} days` : 'Locked'}
                          </div>
                        </div>
                        <Toggle on={allowed} disabled={lockSaving}
                          onClick={() => saveLock(pastLock, allowed ? pastUsers.filter(id => id !== u.id) : [...pastUsers, u.id])} />
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Quick Setup */}
      <div style={{ margin: '12px 18px 0', background: 'var(--card)', border: '1px solid var(--line-dk)', borderRadius: 14, overflow: 'hidden' }}>
        <button onClick={() => setShowSetup(v => !v)}
          style={{ width: '100%', padding: '16px 18px', background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--gold)', fontWeight: 600, fontSize: 13 }}>
          <span>⚡ Quick Setup — Generate All Tickets</span>
          <span style={{ color: 'var(--ink-faint)' }}>{showSetup ? '▾' : '▸'}</span>
        </button>
        {showSetup && (
          <div style={{ padding: '0 18px 20px', borderTop: '1px solid var(--line)' }}>
            <p style={{ fontSize: 12, color: 'var(--ink-faint)', margin: '14px 0', lineHeight: 1.6 }}>
              Creates tickets 1 through the last number. Edit individual values after.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 14 }}>
              <div>
                <label className="field-label">Last Ticket #</label>
                <input type="number" inputMode="numeric" placeholder="69" value={lastTicket}
                  onChange={e => setLastTicket(e.target.value)} className="field-input" />
              </div>
              <div>
                <label className="field-label">Value ($)</label>
                <input type="number" inputMode="decimal" step="0.01" placeholder="1.00" value={defaultVal}
                  onChange={e => setDefaultVal(e.target.value)} className="field-input" />
              </div>
              <div>
                <label className="field-label">Tickets/Book</label>
                <input type="number" inputMode="numeric" placeholder="100" value={defaultSize}
                  onChange={e => setDefaultSize(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleGenerate() }}
                  className="field-input" />
              </div>
            </div>
            <button className="btn btn-gold" onClick={handleGenerate}
              disabled={generating || !lastTicket || defaultVal === ''}
              style={{ width: '100%', padding: '12px', fontSize: 13 }}>
              {generating ? 'Generating...' : `Generate Tickets 1–${lastTicket || '?'}`}
            </button>
          </div>
        )}
      </div>

      {/* Import from Excel */}
      <div style={{ margin: '12px 18px 0', background: 'var(--card)', border: '1px solid var(--line-dk)', borderRadius: 14, padding: '18px' }}>
        <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4, color: 'var(--ink)' }}>Import from Excel</div>
        <div style={{ fontSize: 12, color: 'var(--ink-faint)', marginBottom: 14, lineHeight: 1.6 }}>
          Upload an .xlsx with columns Ticket No, Ticket Value and Tickets/Book. New values apply to today&apos;s session and later ones; past sessions keep their saved prices.
        </div>
        <input ref={fileRef} type="file" hidden
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = '' // so the same file can be picked again after fixing it
            if (file) handleFile(file)
          }} />

        {!preview && (
          <button className="btn btn-gold" onClick={() => fileRef.current?.click()} disabled={reading}
            style={{ width: '100%', padding: '12px', fontSize: 13 }}>
            {reading ? 'Reading...' : 'Choose .xlsx File'}
          </button>
        )}
        {importErr && <div role="alert" style={{ fontSize: 12, color: 'var(--rose)', marginTop: 12, lineHeight: 1.6 }}>{importErr}</div>}

        {preview && (() => {
          const { diff, problems, fileName } = preview
          const count   = diff.added.length + diff.changed.length
          const listBox = { maxHeight: 220, overflowY: 'auto' as const, fontFamily: 'var(--mono)', fontSize: 12, lineHeight: 1.9, padding: '8px 12px', marginTop: 10, background: 'var(--navy-mid)', borderRadius: 10 }
          return (
            <div>
              <div style={{ fontSize: 12, color: 'var(--ink)', lineHeight: 1.7, overflowWrap: 'anywhere' }}>
                <strong>{fileName}</strong><br />
                {diff.changed.length} changed · {diff.added.length} new · {diff.unchanged} already the same
                {diff.notInFile > 0 && <><br /><span style={{ color: 'var(--ink-faint)' }}>{diff.notInFile} not in the file — will stay as they are</span></>}
              </div>
              {count > 0 && (
                <div style={{ ...listBox, color: 'var(--ink)' }}>
                  {diff.changed.map(({ old, next }) => (
                    <div key={next.ticket_number}>
                      #{next.ticket_number}
                      {Number(old.value) !== next.value && <> · ${Number(old.value).toFixed(2)} → <span style={{ color: 'var(--gold)' }}>${next.value.toFixed(2)}</span></>}
                      {(old.book_size ?? 100) !== next.book_size && <> · {old.book_size ?? 100} → <span style={{ color: 'var(--sky)' }}>{next.book_size}/book</span></>}
                    </div>
                  ))}
                  {diff.added.map(t => (
                    <div key={t.ticket_number}>#{t.ticket_number} · NEW · ${t.value.toFixed(2)} · {t.book_size}/book</div>
                  ))}
                </div>
              )}
              {problems.length > 0 && (
                <div style={{ ...listBox, color: 'var(--rose)' }}>
                  <div>⚠ {problems.length} row{problems.length > 1 ? 's' : ''} will be skipped:</div>
                  {problems.map(p => <div key={p}>{p}</div>)}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                <button className="btn btn-ghost" onClick={() => setPreview(null)} disabled={importing}
                  style={{ flex: 1, padding: '12px', fontSize: 13 }}>{count > 0 ? 'Cancel' : 'Close'}</button>
                {count > 0 && (
                  <button className="btn btn-gold" onClick={confirmImport} disabled={importing}
                    style={{ flex: 2, padding: '12px', fontSize: 13 }}>
                    {importing ? 'Saving...' : `Update ${count} Ticket${count > 1 ? 's' : ''}`}
                  </button>
                )}
              </div>
            </div>
          )
        })()}
      </div>

      {/* Add single ticket */}
      <div style={{ margin: '12px 18px 0', background: 'var(--card)', border: '1px solid var(--line-dk)', borderRadius: 14, padding: '18px' }}>
        <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4, color: 'var(--ink)' }}>Add / Update Ticket</div>
        <div style={{ fontSize: 12, color: 'var(--ink-faint)', marginBottom: 14 }}>Set $0 for finished books.</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto', gap: 8, alignItems: 'flex-end' }}>
          <div>
            <label className="field-label">Ticket #</label>
            <input type="number" inputMode="numeric" placeholder="15" value={newNum}
              onChange={e => setNewNum(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); document.getElementById('newval')?.focus() } }}
              className="field-input" />
          </div>
          <div>
            <label className="field-label">Value ($)</label>
            <input id="newval" type="number" inputMode="decimal" step="0.01" placeholder="10" value={newVal}
              onChange={e => setNewVal(e.target.value)}
              onKeyDown={e => { if (e.key === 'Tab') { e.preventDefault(); document.getElementById('newsize')?.focus() } }}
              className="field-input" />
          </div>
          <div>
            <label className="field-label">Tickets/Book</label>
            <input id="newsize" type="number" inputMode="numeric" placeholder="100" value={newSize}
              onChange={e => setNewSize(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') addTicket() }}
              className="field-input" />
          </div>
          <button className="btn btn-gold" onClick={addTicket}
            disabled={adding || !newNum || newVal === ''}
            style={{ padding: '10px 16px', flexShrink: 0, marginBottom: 1 }}>
            {adding ? '...' : 'Save'}
          </button>
        </div>
      </div>

      {/* Search + ticket list */}
      {tickets.length > 0 && (
        <div style={{ margin: '12px 18px 0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--card)', border: '1px solid var(--line-dk)', borderRadius: 10, padding: '10px 14px', marginBottom: 10 }}>
            <span style={{ color: 'var(--ink-faint)' }}>🔍</span>
            <input type="search" placeholder="Search ticket # or value..." value={search}
              onChange={e => setSearch(e.target.value)}
              style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontSize: 14, color: 'var(--ink)' }} />
            {search && <button onClick={() => setSearch('')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-faint)', fontSize: 16 }}>✕</button>}
            <span style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--ink-faint)', whiteSpace: 'nowrap' }}>{filtered.length}/{tickets.length}</span>
          </div>

          <div style={{ background: 'var(--card)', border: '1px solid var(--line-dk)', borderRadius: 14, overflow: 'hidden' }}>
            {/* Column headers */}
            <div style={{ display: 'grid', gridTemplateColumns: '100px 1fr 1fr 40px', background: 'var(--navy-mid)', borderBottom: '1px solid var(--line-dk)', padding: '0 12px' }}>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 9, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--ink-faint)', height: 36, display: 'flex', alignItems: 'center' }}>Ticket</div>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 9, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--ink-faint)', height: 36, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', paddingRight: 10 }}>Value</div>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 9, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--ink-faint)', height: 36, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', paddingRight: 10 }}>Tickets/Book</div>
              <div />
            </div>

            {filtered.map((t, i) => (
              <div key={t.ticket_number}
                style={{ display: 'grid', gridTemplateColumns: '100px 1fr 1fr 40px', alignItems: 'center', borderBottom: i < filtered.length - 1 ? '1px solid var(--line)' : 'none', minHeight: 48 }}>

                {/* Ticket number */}
                <div style={{ paddingLeft: 14, display: 'flex', alignItems: 'center', gap: 8, height: 48 }}>
                  <span style={{ fontFamily: 'var(--mono)', fontSize: 14, fontWeight: 600, color: t.value === 0 ? 'var(--ink-faint)' : 'var(--ink)' }}>
                    #{t.ticket_number}
                  </span>
                  {t.value === 0 && <span className="badge badge-muted" style={{ fontSize: 9 }}>DONE</span>}
                </div>

                {/* Value — inline tap to edit */}
                <div ref={el => { valueCellRefs.current[i] = el }}>
                  <InlineEdit
                    value={t.value}
                    prefix="$"
                    color={t.value === 0 ? 'var(--ink-faint)' : 'var(--gold)'}
                    onSave={v => saveField(t.ticket_number, 'value', v)}
                    onEnter={() => bookSizeCellRefs.current[i]?.click()}
                  />
                </div>

                {/* Book size — inline tap to edit */}
                <div ref={el => { bookSizeCellRefs.current[i] = el }}>
                  <InlineEdit
                    value={t.book_size ?? 100}
                    color="var(--sky)"
                    onSave={v => saveField(t.ticket_number, 'book_size', Math.max(1, Math.round(v)))}
                    onEnter={() => valueCellRefs.current[i + 1]?.click()}
                  />
                </div>

                {/* Delete */}
                <button onClick={() => deleteTicket(t.ticket_number)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink-ghost)', fontSize: 18, width: 40, height: 48, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  ×
                </button>
              </div>
            ))}
          </div>

          <div style={{ marginTop: 10, padding: '10px 14px', background: 'var(--navy-mid)', borderRadius: 10, fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--ink-faint)', letterSpacing: '.04em' }}>
            💡 Tap any value to edit · Enter jumps to next cell · Tap ✎ to re-edit
          </div>
        </div>
      )}

      {tickets.length === 0 && (
        <div className="empty" style={{ marginTop: 40 }}>
          — NO TICKETS YET —<br />
          <span style={{ fontSize: 11, marginTop: 8, display: 'block' }}>Import an Excel file, use Quick Setup, or add one by one</span>
        </div>
      )}
    </div>
  )
}