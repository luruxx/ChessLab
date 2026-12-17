import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type Dispatch, type SetStateAction } from 'react'
import { Chess, type Move, type Square } from 'chess.js'

const PUZZLE_API = 'https://chess.mauriulloa.com/v1'
const PUZZLE_STATS_KEY = 'chesslab-mate-puzzle-stats-v1'
const PUZZLE_CACHE_KEY = 'chesslab-mate-puzzle-cache-v1'

type Color = 'w' | 'b'
type MateMode = 'mix' | 'mateIn1' | 'mateIn2' | 'mateIn3'
type Difficulty = 'Einsteiger' | 'Mittel' | 'Fortgeschritten'

type ApiPuzzle = {
  id: string
  fen: string
  initialMove: string
  initialMoveSan?: string | null
  positionFen?: string | null
  solverColor: 'white' | 'black'
  rating: number
  themes: string[]
  gameUrl?: string | null
}

type ApiSolution = {
  id: string
  solution: string[]
  solutionSan?: string[] | null
}

type LoadedPuzzle = {
  id: string
  fen: string
  solverColor: Color
  rating: number
  themes: string[]
  solution: string[]
  solutionSan: string[]
  source: 'online' | 'offline'
  gameUrl?: string | null
}

export type MatePuzzleStats = {
  solved: number
  attempts: number
  wrongMoves: number
  firstTrySolved: number
  streak: number
  bestStreak: number
  solvedIds: string[]
}

const DEFAULT_STATS: MatePuzzleStats = {
  solved: 0,
  attempts: 0,
  wrongMoves: 0,
  firstTrySolved: 0,
  streak: 0,
  bestStreak: 0,
  solvedIds: [],
}

function readPuzzleCache(): LoadedPuzzle[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(PUZZLE_CACHE_KEY) || '[]') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is LoadedPuzzle => Boolean(
      item && typeof item === 'object' &&
      typeof item.id === 'string' && typeof item.fen === 'string' &&
      (item.solverColor === 'w' || item.solverColor === 'b') &&
      typeof item.rating === 'number' && Array.isArray(item.themes) &&
      Array.isArray(item.solution) && item.solution.length > 0 &&
      Array.isArray(item.solutionSan) && item.source === 'online'
    )).slice(0, 120)
  } catch {
    return []
  }
}

function rememberPuzzle(puzzle: LoadedPuzzle) {
  try {
    const next = [puzzle, ...readPuzzleCache().filter(item => item.id !== puzzle.id)].slice(0, 120)
    localStorage.setItem(PUZZLE_CACHE_KEY, JSON.stringify(next))
  } catch { /* The online trainer still works if browser storage is full. */ }
}

export function loadMatePuzzleStats(): MatePuzzleStats {
  try {
    const raw = JSON.parse(localStorage.getItem(PUZZLE_STATS_KEY) || '{}') as Partial<MatePuzzleStats>
    return {
      solved: Number.isFinite(raw.solved) ? Math.max(0, Number(raw.solved)) : 0,
      attempts: Number.isFinite(raw.attempts) ? Math.max(0, Number(raw.attempts)) : 0,
      wrongMoves: Number.isFinite(raw.wrongMoves) ? Math.max(0, Number(raw.wrongMoves)) : 0,
      firstTrySolved: Number.isFinite(raw.firstTrySolved) ? Math.max(0, Number(raw.firstTrySolved)) : 0,
      streak: Number.isFinite(raw.streak) ? Math.max(0, Number(raw.streak)) : 0,
      bestStreak: Number.isFinite(raw.bestStreak) ? Math.max(0, Number(raw.bestStreak)) : 0,
      solvedIds: Array.isArray(raw.solvedIds) ? raw.solvedIds.filter((id): id is string => typeof id === 'string').slice(-5000) : [],
    }
  } catch {
    return DEFAULT_STATS
  }
}

function uciForMove(move: Move) {
  return `${move.from}${move.to}${move.promotion || ''}`
}

function applyUciMove(game: Chess, uci: string): Move | null {
  if (!uci || uci.length < 4) return null
  try {
    return game.move({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      ...(uci[4] ? { promotion: uci[4] } : {}),
    })
  } catch {
    return null
  }
}

const OFFLINE_PUZZLES: LoadedPuzzle[] = [
  {
    id: 'offline-back-rank-a',
    fen: '7k/5Q1p/8/8/8/8/8/K5R1 w - - 0 1',
    solverColor: 'w', rating: 800, themes: ['mateIn1'],
    solution: ['f7g7'], solutionSan: ['Qg7#'], source: 'offline',
  },
  {
    id: 'offline-back-rank-b',
    fen: 'k7/p1Q5/8/8/8/8/8/1R5K w - - 0 1',
    solverColor: 'w', rating: 800, themes: ['mateIn1'],
    solution: ['c7b7'], solutionSan: ['Qb7#'], source: 'offline',
  },
  {
    id: 'offline-back-rank-c',
    fen: '1R5K/8/8/8/8/8/p1Q5/k7 w - - 0 1',
    solverColor: 'w', rating: 800, themes: ['mateIn1'],
    solution: ['c2b2'], solutionSan: ['Qb2#'], source: 'offline',
  },
  {
    id: 'offline-back-rank-d',
    fen: 'K5R1/8/8/8/8/8/5Q1p/7k w - - 0 1',
    solverColor: 'w', rating: 800, themes: ['mateIn1'],
    solution: ['f2g2'], solutionSan: ['Qg2#'], source: 'offline',
  },
]

function mateLabel(themes: string[]) {
  const theme = themes.find(item => /^mateIn[1-3]$/.test(item))
  if (theme === 'mateIn1') return 'Matt in 1'
  if (theme === 'mateIn2') return 'Matt in 2'
  if (theme === 'mateIn3') return 'Matt in 3'
  return 'Mattaufgabe'
}

function ratingTarget(difficulty: Difficulty) {
  if (difficulty === 'Einsteiger') return { rating: 950, tolerance: 250 }
  if (difficulty === 'Fortgeschritten') return { rating: 1950, tolerance: 300 }
  return { rating: 1450, tolerance: 250 }
}

export function PuzzleTrainer({
  stats,
  onStatsChange,
}: {
  stats: MatePuzzleStats
  onStatsChange: Dispatch<SetStateAction<MatePuzzleStats>>
}) {
  const [mateMode, setMateMode] = useState<MateMode>('mix')
  const [difficulty, setDifficulty] = useState<Difficulty>('Mittel')
  const [puzzle, setPuzzle] = useState<LoadedPuzzle | null>(null)
  const [board, setBoard] = useState(() => new Chess())
  const [selected, setSelected] = useState<Square | null>(null)
  const [orientation, setOrientation] = useState<Color>('w')
  const [solutionIndex, setSolutionIndex] = useState(0)
  const [lastMove, setLastMove] = useState<{ from: Square; to: Square } | null>(null)
  const [hintSquare, setHintSquare] = useState<Square | null>(null)
  const [moveHistory, setMoveHistory] = useState<string[]>([])
  const [mistakes, setMistakes] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [isSolved, setIsSolved] = useState(false)
  const [feedback, setFeedback] = useState({ kind: 'neutral', text: 'Die nächste Mattaufgabe wird geladen …' })
  const requestTokenRef = useRef(0)
  const statsRef = useRef(stats)
  statsRef.current = stats
  const replyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const offlineIndexRef = useRef(0)

  const legalMoves = selected ? board.moves({ square: selected, verbose: true }) : []
  const files = orientation === 'w' ? ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] : ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a']
  const ranks = orientation === 'w' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8]
  const accuracy = stats.attempts ? Math.round((stats.firstTrySolved / stats.attempts) * 100) : 0

  const loadNextPuzzle = useCallback(async () => {
    const token = ++requestTokenRef.current
    if (replyTimerRef.current) clearTimeout(replyTimerRef.current)
    setIsLoading(true)
    setIsSolved(false)
    setSelected(null)
    setLastMove(null)
    setHintSquare(null)
    setMoveHistory([])
    setSolutionIndex(0)
    setMistakes(0)
    setFeedback({ kind: 'neutral', text: 'Eine neue Mattstellung wird gesucht …' })

    try {
      const target = ratingTarget(difficulty)
      const params = new URLSearchParams({
        rating: String(target.rating),
        tolerance: String(target.tolerance),
        themes: mateMode === 'mix' ? 'mateIn1,mateIn2,mateIn3' : mateMode,
        themesMode: 'any',
      })
      const response = await fetch(`${PUZZLE_API}/puzzles/random?${params.toString()}`, { headers: { Accept: 'application/json' } })
      if (!response.ok) throw new Error(response.status === 429 ? 'Die Puzzlequelle ist gerade ausgelastet. Nutze kurz das Offline-Set.' : `Puzzlequelle antwortet mit ${response.status}.`)
      const apiPuzzle = await response.json() as ApiPuzzle

      const solutionResponse = await fetch(`${PUZZLE_API}/puzzles/${encodeURIComponent(apiPuzzle.id)}/solution`, { headers: { Accept: 'application/json' } })
      if (!solutionResponse.ok) throw new Error('Die Lösung konnte nicht geladen werden.')
      const apiSolution = await solutionResponse.json() as ApiSolution
      const position = apiPuzzle.positionFen || (() => {
        const initial = new Chess(apiPuzzle.fen)
        if (!applyUciMove(initial, apiPuzzle.initialMove)) throw new Error('Die Startstellung der Aufgabe ist ungültig.')
        return initial.fen()
      })()
      const solution = Array.isArray(apiSolution.solution) ? apiSolution.solution : []
      if (!solution.length) throw new Error('Diese Aufgabe enthält keine Lösung.')
      const verification = new Chess(position)
      for (const move of solution) {
        if (!applyUciMove(verification, move)) throw new Error('Die Zugfolge der Aufgabe ist ungültig.')
      }
      if (!verification.isCheckmate()) throw new Error('Die Aufgabe endet nicht mit Schachmatt und wurde übersprungen.')
      if (token !== requestTokenRef.current) return

      const loaded: LoadedPuzzle = {
        id: apiPuzzle.id,
        fen: position,
        solverColor: apiPuzzle.solverColor === 'black' ? 'b' : 'w',
        rating: apiPuzzle.rating,
        themes: apiPuzzle.themes || [],
        solution,
        solutionSan: apiSolution.solutionSan || [],
        source: 'online',
        gameUrl: apiPuzzle.gameUrl,
      }
      rememberPuzzle(loaded)
      setPuzzle(loaded)
      setBoard(new Chess(position))
      setOrientation(loaded.solverColor)
      onStatsChange(previous => ({ ...previous, attempts: previous.attempts + 1 }))
      setFeedback({ kind: 'neutral', text: `Du spielst ${loaded.solverColor === 'w' ? 'Weiß' : 'Schwarz'}. Finde die forcierte Mattfolge.` })
    } catch (error) {
      if (token !== requestTokenRef.current) return
      const reason = error instanceof Error ? error.message : 'Die Online-Puzzlequelle ist nicht erreichbar.'
      const cached = readPuzzleCache().find(item =>
        (mateMode === 'mix' || item.themes.includes(mateMode)) && !statsRef.current.solvedIds.includes(item.id)
      )
      const fallbackAllowed = mateMode === 'mix' || mateMode === 'mateIn1'
      if (cached) {
        setPuzzle(cached)
        setBoard(new Chess(cached.fen))
        setOrientation(cached.solverColor)
        onStatsChange(previous => ({ ...previous, attempts: previous.attempts + 1 }))
        setFeedback({ kind: 'warning', text: `${reason} Eine zuvor geladene Mattaufgabe wurde aus deinem Offline-Speicher geöffnet.` })
      } else if (fallbackAllowed) {
        const fallback = OFFLINE_PUZZLES[offlineIndexRef.current % OFFLINE_PUZZLES.length]
        offlineIndexRef.current += 1
        setPuzzle(fallback)
        setBoard(new Chess(fallback.fen))
        setOrientation(fallback.solverColor)
        onStatsChange(previous => ({ ...previous, attempts: previous.attempts + 1 }))
        setFeedback({ kind: 'warning', text: `${reason} Offline-Aufgabe geladen: Matt in 1.` })
      } else {
        setPuzzle(null)
        setBoard(new Chess())
        setOrientation('w')
        setLastMove(null)
        setFeedback({ kind: 'warning', text: `${reason} Für Matt in 2 und Matt in 3 brauchst du gerade eine Internetverbindung oder bereits gespeicherte Aufgaben. Wechsle vorübergehend auf Matt-Mix.` })
      }
    } finally {
      if (token === requestTokenRef.current) setIsLoading(false)
    }
  }, [difficulty, mateMode, onStatsChange])

  useEffect(() => {
    void loadNextPuzzle()
    return () => {
      requestTokenRef.current += 1
      if (replyTimerRef.current) clearTimeout(replyTimerRef.current)
    }
  }, [loadNextPuzzle])

  function finishPuzzle(currentPuzzle: LoadedPuzzle, currentMistakes: number) {
    setIsSolved(true)
    setSelected(null)
    setHintSquare(null)
    setFeedback({ kind: 'success', text: 'Schachmatt! Stark gefunden. Die Aufgabe ist gelöst.' })
    onStatsChange(previous => {
      const alreadyCounted = previous.solvedIds.includes(currentPuzzle.id)
      if (alreadyCounted) return { ...previous, streak: previous.streak + 1, bestStreak: Math.max(previous.bestStreak, previous.streak + 1) }
      const nextStreak = previous.streak + 1
      return {
        ...previous,
        solved: previous.solved + 1,
        firstTrySolved: previous.firstTrySolved + (currentMistakes === 0 ? 1 : 0),
        streak: nextStreak,
        bestStreak: Math.max(previous.bestStreak, nextStreak),
        solvedIds: [...previous.solvedIds, currentPuzzle.id].slice(-5000),
      }
    })
  }

  function playPuzzleMove(from: Square, to: Square) {
    if (!puzzle || isLoading || isSolved || board.turn() !== puzzle.solverColor) return
    const expected = puzzle.solution[solutionIndex]
    if (!expected) return
    const promotion = expected.slice(0, 4) === `${from}${to}` && expected[4] ? expected[4] : 'q'
    const next = new Chess(board.fen())
    let played: Move | null = null
    try { played = next.move({ from, to, promotion }) } catch { played = null }
    if (!played) return

    if (uciForMove(played) !== expected) {
      setMistakes(value => value + 1)
      onStatsChange(previous => ({ ...previous, wrongMoves: previous.wrongMoves + 1 }))
      setFeedback({ kind: 'error', text: 'Nicht ganz. Die Stellung bleibt erhalten – suche einen anderen Mattzug.' })
      setSelected(null)
      setHintSquare(null)
      return
    }

    const newHistory = [...moveHistory, played.san]
    setBoard(next)
    setLastMove({ from, to })
    setMoveHistory(newHistory)
    setSelected(null)
    setHintSquare(null)
    const nextIndex = solutionIndex + 1
    setSolutionIndex(nextIndex)

    if (next.isCheckmate() || nextIndex >= puzzle.solution.length) {
      finishPuzzle(puzzle, mistakes)
      return
    }

    const reply = puzzle.solution[nextIndex]
    if (!reply) {
      finishPuzzle(puzzle, mistakes)
      return
    }
    setFeedback({ kind: 'success', text: 'Richtig! Die Antwort des Gegners wird ausgespielt …' })
    const token = requestTokenRef.current
    replyTimerRef.current = setTimeout(() => {
      if (token !== requestTokenRef.current) return
      const afterReply = new Chess(next.fen())
      const opponentMove = applyUciMove(afterReply, reply)
      if (!opponentMove) {
        setFeedback({ kind: 'error', text: 'Die Folge konnte nicht abgespielt werden. Lade bitte eine neue Aufgabe.' })
        return
      }
      const fullHistory = [...newHistory, opponentMove.san]
      setBoard(afterReply)
      setLastMove({ from: opponentMove.from, to: opponentMove.to })
      setMoveHistory(fullHistory)
      const afterReplyIndex = nextIndex + 1
      setSolutionIndex(afterReplyIndex)
      if (afterReply.isCheckmate() || afterReplyIndex >= puzzle.solution.length) {
        finishPuzzle(puzzle, mistakes)
      } else {
        setFeedback({ kind: 'neutral', text: 'Jetzt bist du wieder am Zug. Finde den nächsten Mattzug.' })
      }
    }, 520)
  }

  function handleSquareClick(square: Square) {
    if (!puzzle || isLoading || isSolved || board.turn() !== puzzle.solverColor) return
    const piece = board.get(square)
    if (!selected) {
      if (piece?.color === puzzle.solverColor) setSelected(square)
      return
    }
    if (selected === square) {
      setSelected(null)
      return
    }
    if (legalMoves.some(move => move.to === square)) {
      playPuzzleMove(selected, square)
      return
    }
    if (piece?.color === puzzle.solverColor) setSelected(square)
    else setSelected(null)
  }

  function handlePuzzleDrop(event: DragEvent<HTMLDivElement>, square: Square) {
    event.preventDefault()
    const from = event.dataTransfer.getData('text/plain') as Square
    if (from) playPuzzleMove(from, square)
  }

  function goToNextPuzzle() {
    if (puzzle && !isSolved) onStatsChange(previous => ({ ...previous, streak: 0 }))
    void loadNextPuzzle()
  }

  function showHint() {
    if (!puzzle || isSolved || isLoading) return
    const expected = puzzle.solution[solutionIndex]
    if (expected) {
      setHintSquare(expected.slice(0, 2) as Square)
      setFeedback({ kind: 'neutral', text: 'Tipp: Die hervorgehobene Figur ist Teil des Lösungszugs.' })
    }
  }

  const currentMoveList = useMemo(() => moveHistory.map((san, index) => `${index % 2 === 0 ? Math.floor(index / 2) + 1 + '.' : ''} ${san}`.trim()), [moveHistory])

  return (
    <section className="feature-page training-page mate-training-page">
      <div className="training-hero-row">
        <div>
          <span className="eyebrow">CHESSLAB TACTICS · MATTTRAINING</span>
          <h2>Finde den <em>Mattzug.</em></h2>
          <p>Finde Matt in 1, 2 oder 3. Jede Stellung ist interaktiv – spiele deine Lösung Zug für Zug direkt auf dem Brett.</p>
        </div>
        <div className="training-live-badge"><span /> LIVE-PUZZLEBANK</div>
      </div>

      <div className="mate-stats-grid">
        <div className="stat-tile"><span>AUFGABEN GELÖST</span><strong>{stats.solved.toLocaleString('de-DE')}</strong><small>Einzigartige Aufgaben</small></div>
        <div className="stat-tile"><span>AKTUELLE SERIE</span><strong>{stats.streak}</strong><small>Richtige Aufgaben in Folge</small></div>
        <div className="stat-tile"><span>BESTE SERIE</span><strong>{stats.bestStreak}</strong><small>Dein persönlicher Rekord</small></div>
        <div className="stat-tile"><span>ERSTER VERSUCH</span><strong>{accuracy}%</strong><small>{stats.firstTrySolved} von {stats.attempts} Aufgaben</small></div>
      </div>

      <div className="puzzle-toolbar card-surface">
        <div className="puzzle-filter-group">
          <label htmlFor="mate-mode">AUFGABENTYP</label>
          <select id="mate-mode" value={mateMode} onChange={event => setMateMode(event.target.value as MateMode)}>
            <option value="mix">Matt-Mix · 1 bis 3 Züge</option>
            <option value="mateIn1">Matt in 1</option>
            <option value="mateIn2">Matt in 2</option>
            <option value="mateIn3">Matt in 3</option>
          </select>
        </div>
        <div className="puzzle-filter-group">
          <label htmlFor="mate-difficulty">SCHWIERIGKEIT</label>
          <select id="mate-difficulty" value={difficulty} onChange={event => setDifficulty(event.target.value as Difficulty)}>
            <option>Einsteiger</option><option>Mittel</option><option>Fortgeschritten</option>
          </select>
        </div>
        <div className="puzzle-bank-count"><strong>3,1 Mio.+</strong><span>kuratierte Aufgaben insgesamt</span></div>
      </div>

      <div className="puzzle-workspace">
        <div className="puzzle-board-card card-surface">
          <div className="puzzle-board-topline">
            <div><span className="eyebrow">AKTUELLE STELLUNG</span><strong>{puzzle ? mateLabel(puzzle.themes) : 'Mattaufgabe'}</strong></div>
            {puzzle && <span className="puzzle-rating-pill">{puzzle.rating} Puzzle-Rating</span>}
          </div>
          <div className={`puzzle-board-frame ${isLoading ? 'is-loading' : ''}`}>
            {isLoading && <div className="puzzle-board-loading">Stellung wird geladen …</div>}
            <div className="puzzle-board-grid">
              {ranks.flatMap((rank, rowIndex) => files.map((file, columnIndex) => {
                const square = `${file}${rank}` as Square
                const piece = board.get(square)
                const isLight = (rowIndex + columnIndex) % 2 === 0
                const isLegal = legalMoves.some(move => move.to === square)
                const isSelected = selected === square
                const isLast = lastMove && (lastMove.from === square || lastMove.to === square)
                const isHint = hintSquare === square
                return (
                  <div
                    key={square}
                    className={`puzzle-square ${isLight ? 'light' : 'dark'} ${isSelected ? 'selected' : ''} ${isLast ? 'last-move' : ''} ${isHint ? 'hint-square' : ''}`}
                    onClick={() => handleSquareClick(square)}
                    onDragOver={event => event.preventDefault()}
                    onDrop={event => handlePuzzleDrop(event, square)}
                    role="button"
                    aria-label={`${square}${piece ? `, ${piece.color === 'w' ? 'weiße' : 'schwarze'} Figur` : ''}`}
                  >
                    {columnIndex === 0 && <span className="puzzle-coordinate rank">{rank}</span>}
                    {rowIndex === 7 && <span className="puzzle-coordinate file">{file}</span>}
                    {isLegal && <span className={piece ? 'puzzle-legal-capture' : 'puzzle-legal-dot'} />}
                    {piece && <img
                      className="puzzle-piece"
                      src={`${import.meta.env.BASE_URL}pieces/neo/${piece.color}${piece.type}.png`}
                      alt=""
                      draggable={Boolean(puzzle && piece.color === puzzle.solverColor && board.turn() === puzzle.solverColor && !isSolved && !isLoading)}
                      onDragStart={event => {
                        if (!puzzle || piece.color !== puzzle.solverColor || board.turn() !== puzzle.solverColor || isSolved || isLoading) {
                          event.preventDefault()
                          return
                        }
                        setSelected(square)
                        event.dataTransfer.setData('text/plain', square)
                      }}
                    />}
                  </div>
                )
              }))}
            </div>
          </div>
          <div className="puzzle-board-footer">
            <span>Du spielst {puzzle?.solverColor === 'b' ? 'Schwarz' : 'Weiß'}</span>
            <button type="button" className="text-button" onClick={() => setOrientation(value => value === 'w' ? 'b' : 'w')}>↻ Brett drehen</button>
          </div>
        </div>

        <aside className="puzzle-control-card card-surface">
          <span className="eyebrow">DEINE AUFGABE</span>
          <h3>{puzzle ? mateLabel(puzzle.themes) : 'Matt in 1, 2 oder 3'}</h3>
          <p>{puzzle ? `Setze den gegnerischen König matt. Du hast die ${puzzle.solverColor === 'b' ? 'schwarzen' : 'weißen'} Figuren.` : 'Lade eine Stellung und finde den besten Mattzug.'}</p>
          <div className={`puzzle-feedback ${feedback.kind}`} role="status">{feedback.text}</div>
          <div className="puzzle-action-row">
            <button type="button" className="secondary-button" onClick={showHint} disabled={!puzzle || isLoading || isSolved}>Hinweis</button>
            <button type="button" className="primary-button" onClick={goToNextPuzzle} disabled={isLoading}>{isSolved ? 'Nächste Aufgabe →' : puzzle ? 'Überspringen →' : 'Erneut versuchen →'}</button>
          </div>
          <div className="puzzle-move-log">
            <div className="section-heading"><h4>Deine Zugfolge</h4><span>{moveHistory.length} Halbzüge</span></div>
            {currentMoveList.length ? <div className="puzzle-move-chips">{currentMoveList.map((move, index) => <span key={`${index}-${move}`}>{move}</span>)}</div> : <p>Noch keine Züge gespielt.</p>}
          </div>
          {isSolved && <div className="puzzle-solved-actions"><button type="button" className="primary-button" onClick={goToNextPuzzle}>Neue Mattaufgabe spielen</button></div>}
          {puzzle?.source === 'online' && puzzle.gameUrl && <a className="puzzle-source-link" href={puzzle.gameUrl} target="_blank" rel="noreferrer">Ursprungspartie ansehen ↗</a>}
        </aside>
      </div>

      <div className="puzzle-bank-note">
        <strong>Große Aufgabenbank mit immer neuen Mattstellungen.</strong>
        <span>ChessLab fragt zufällige Aufgaben aus einer kuratierten Sammlung von 3,1 Millionen Lichess-Puzzles ab und filtert live nach Matt-in-1/2/3. Die Daten sind CC0; die Online-API ist ein unabhängiger Drittanbieter. Zuvor geladene Aufgaben werden lokal zwischengespeichert; zusätzlich gibt es ein kleines Offline-Set für Matt in 1.</span>
        <div className="puzzle-source-links"><a href="https://database.lichess.org/#puzzles" target="_blank" rel="noreferrer">Lichess-Datensatz ↗</a><a href="https://github.com/mauricioulloa/chess-puzzle-api" target="_blank" rel="noreferrer">Verwendete Puzzle-API ↗</a></div>
      </div>
    </section>
  )
}

export function OpeningPositionBoard({ moves }: { moves: string[] }) {
  const board = useMemo(() => {
    const position = new Chess()
    for (const san of moves) {
      try { position.move(san) } catch { break }
    }
    return position
  }, [moves])
  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  const ranks = [8, 7, 6, 5, 4, 3, 2, 1]
  return (
    <div className="opening-position-board" aria-label="Brettdiagramm der Eröffnung">
      {ranks.flatMap((rank, rowIndex) => files.map((file, columnIndex) => {
        const square = `${file}${rank}` as Square
        const piece = board.get(square)
        const light = (rowIndex + columnIndex) % 2 === 0
        return <div key={square} className={`opening-position-square ${light ? 'light' : 'dark'}`}>
          {columnIndex === 0 && <span className="opening-coordinate rank">{rank}</span>}
          {rowIndex === 7 && <span className="opening-coordinate file">{file}</span>}
          {piece && <img src={`${import.meta.env.BASE_URL}pieces/neo/${piece.color}${piece.type}.png`} alt="" />}
        </div>
      }))}
    </div>
  )
}
