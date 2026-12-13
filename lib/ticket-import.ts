// Reads ticket #, value and tickets/book out of an uploaded spreadsheet.
// Pure functions only — Settings previews the result before anything is saved.

import type { TicketValue } from './supabase'

type Cell = string | number | boolean | Date | null | undefined
type Columns = { ticket: number; value: number; size: number }

export type ParsedSheet = {
  tickets:  TicketValue[]
  problems: string[]        // rows that can't be imported, e.g. "Row 7: value is missing"
}

export type ImportDiff = {
  added:     TicketValue[]
  changed:   { old: TicketValue; next: TicketValue }[]
  unchanged: number
  notInFile: number         // tickets in the app the file doesn't mention (left alone)
}

// "Ticket.No" → "ticketno", "Tickets/Book" → "ticketsbook", "Ticket #" → "ticket"
const norm = (c: Cell) => String(c ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

function findColumns(row: Cell[]): Columns | null {
  const names  = Array.from(row, norm)
  const size   = names.findIndex(h => /^(tickets?)?(per|in|a)*(books?|packs?)(size|qty|count)?$/.test(h))
  const value  = names.findIndex((h, i) => i !== size && /value|price|cost|amount/.test(h))
  const ticket = names.findIndex((h, i) => i !== size && i !== value &&
    /^(tickets?|games?)?(no|nos|num|number|numbers|id)?$/.test(h) && h !== '')
  return size >= 0 && value >= 0 && ticket >= 0 ? { ticket, value, size } : null
}

// Accepts 10, "10", "$1,000.00" and "#15"; null for anything else.
function toNumber(c: Cell): number | null {
  if (typeof c === 'number') return Number.isFinite(c) ? c : null
  if (typeof c !== 'string') return null
  const s = c.trim().replace(/^[$#]\s*/, '').replace(/,(?=\d{3}(\D|$))/g, '')
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null
}

const isBlank = (c: Cell) => c === null || c === undefined || String(c).trim() === ''

/** Parses the first sheet that has all three columns. Null if none does. */
export function parseTicketSheets(sheets: { data: Cell[][] }[]): ParsedSheet | null {
  for (const { data } of sheets) {
    // The header may sit below a title, so look through the first few rows.
    for (let h = 0; h < Math.min(data.length, 20); h++) {
      const cols = findColumns(data[h])
      if (cols) return parseRows(data, h + 1, cols)
    }
  }
  return null
}

function parseRows(data: Cell[][], from: number, cols: Columns): ParsedSheet {
  const problems: string[] = []
  const seen = new Map<number, { row: number; ticket: TicketValue }>()

  for (let i = from; i < data.length; i++) {
    const cells = [data[i][cols.ticket], data[i][cols.value], data[i][cols.size]]
    if (cells.every(isBlank)) continue
    const [num, value, size] = cells.map(toNumber)
    const bad = (what: string, c: Cell) =>
      problems.push(`Row ${i + 1}: ${what} ${isBlank(c) ? 'is missing' : `"${String(c)}" is not valid`}`)

    if (num   === null || !Number.isInteger(num)  || num  < 1) { bad('ticket number', cells[0]); continue }
    if (value === null || value < 0)                           { bad('value',         cells[1]); continue }
    if (size  === null || !Number.isInteger(size) || size < 1) { bad('tickets/book',  cells[2]); continue }

    const ticket = { ticket_number: num, value: Math.round(value * 100) / 100, book_size: size }
    const dup    = seen.get(num)
    if (!dup) { seen.set(num, { row: i + 1, ticket }); continue }
    if (dup.ticket.value !== ticket.value || dup.ticket.book_size !== size) {
      problems.push(`Row ${i + 1}: ticket #${num} is already on row ${dup.row} with different numbers — using row ${dup.row}`)
    }
  }

  const tickets = Array.from(seen.values(), s => s.ticket).sort((a, b) => a.ticket_number - b.ticket_number)
  return { tickets, problems }
}

export function diffTickets(current: TicketValue[], incoming: TicketValue[]): ImportDiff {
  const byNum = new Map(current.map(t => [t.ticket_number, t]))
  const diff: ImportDiff = { added: [], changed: [], unchanged: 0, notInFile: 0 }
  for (const next of incoming) {
    const old = byNum.get(next.ticket_number)
    if (!old) diff.added.push(next)
    else if (Number(old.value) !== next.value || (old.book_size ?? 100) !== next.book_size) diff.changed.push({ old, next })
    else diff.unchanged++
  }
  diff.notInFile = current.length - diff.changed.length - diff.unchanged
  return diff
}
