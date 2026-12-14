// Which answer of a slow permission load may still be shown (P0 performance review, 14 Dec 2026).
// Two loads for the same person can overlap (start-up, the library's events, a page that asks after saving a role), and a
// load can still be on its way when the person signs out or another person signs in. The rule for writing an answer:
//   - it is for the person who is signed in NOW, and
//   - no load that started later has already written its answer.
// So an older answer never replaces a newer one and never reaches another person's screen, while an older answer is still
// used when the newer load failed. What a person may do is decided by the database (RLS) either way: this only keeps the
// menu and the page frame from showing a stale list.
export type LoadTurn = { fresh: () => boolean; commit: () => void }
export type LoadGate = { setUser: (id: string | null) => void; begin: (user: string) => LoadTurn }

export function createLoadGate(): LoadGate {
  let started = 0, written = 0, who: string | null = null
  return {
    setUser: id => { who = id },
    begin: user => {
      const n = ++started
      return { fresh: () => who === user && n > written, commit: () => { if (n > written) written = n } }
    },
  }
}
