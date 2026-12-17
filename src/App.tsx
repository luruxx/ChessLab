import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Chess, type Move, type Square } from 'chess.js'
import './index.css'
import './ChessLab-Analyse.css'
import './ChessLab-Features.css'
import { loadMatePuzzleStats, OpeningPositionBoard, PuzzleTrainer, type MatePuzzleStats } from './ChessLab-Training'
import {
  classifyOpeningMoves,
  type OpeningInfo,
} from './ChessLab-OpeningBook'


const tabs = [
  { id: 'play', label: 'Spielen', icon: '♟' },
  { id: 'analysis', label: 'Analysen', icon: '⌕' },
  { id: 'training', label: 'Training', icon: '◎' },
  { id: 'openings', label: 'Eröffnungen', icon: '▤' },
  { id: 'stats', label: 'Statistiken', icon: '▥' },
] as const

type Tab = typeof tabs[number]['id']
type Color = 'w' | 'b'
type Mode = 'local' | 'computer'
type MoveGrade = 'Brilliant' | 'Great' | 'Best' | 'Excellent' | 'Good' | 'Book' | 'Inaccuracy' | 'Mistake' | 'Miss' | 'Blunder'
type AnalyzedMove = {
  number: number
  color: Color
  san: string
  from: Square
  to: Square
  grade: MoveGrade
  loss: number
  before: number
  after: number
}

type ReplayPosition = {
  fen: string
  move: Move | null
}


function classifyMove(
  loss: number,
  isBestMove: boolean,
  before: number,
  after: number,
  color: Color
): MoveGrade {
  // Opening moves are not automatically book moves.
  // Only moves that match a verified opening line should receive Book.
  if (isBestMove) return 'Best';

  // Evaluation from the perspective of the player who made the move.
  const beforeForMover = color === 'w' ? before : -before;
  const afterForMover = color === 'w' ? after : -after;

  // A missed opportunity: the player had a clear advantage
  // but allowed that advantage to disappear.
  if (beforeForMover >= 200 && afterForMover <= 100) {
    return 'Miss';
  }

  if (loss <= 3) return 'Great';
  if (loss <= 15) return 'Excellent';
  if (loss <= 40) return 'Good';
  if (loss <= 90) return 'Inaccuracy';
  if (loss <= 180) return 'Mistake';
  return 'Blunder';
}


function gradeLabel(grade: MoveGrade) {
  return grade === 'Inaccuracy' ? 'Ungenauigkeit' : grade === 'Mistake' ? 'Fehler' : grade === 'Blunder' ? 'Patzer' : grade === 'Excellent' ? 'Ausgezeichnet' : grade === 'Brilliant' ? 'Brillant' : grade === 'Great' ? 'Großartig' : grade === 'Best' ? 'Bester Zug' : grade === 'Good' ? 'Gut' : grade === 'Miss' ? 'Chance verpasst' : 'Eröffnung'
}

type ArchivedGame = {
  id: string
  date: string
  pgn: string
  result: string
  resultLabel: string
  opponent: string
  moves: number
  source: 'ChessLab' | 'PGN-Import'
}

const GAME_ARCHIVE_KEY = 'chesslab-game-archive-v1'

function loadGameArchive(): ArchivedGame[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(GAME_ARCHIVE_KEY) || '[]') as ArchivedGame[]
    return Array.isArray(parsed) ? parsed.filter(item => item && typeof item.id === 'string' && typeof item.pgn === 'string') : []
  } catch {
    return []
  }
}

type RatingProfile = {
  rating: number
  ratedGames: number
  wins: number
  draws: number
  losses: number
  ratingHistory: number[]
}
const BOT_RATING_MIN = 100
const BOT_RATING_MAX = 3000
const BOT_RATING_STEP = 50
const BOT_RATING_DEFAULT = 100

function getApproximateSkillLevel(rating: number) {
  // Stockfish' native UCI_Elo option starts at 1320.
  const progress = (rating - BOT_RATING_MIN) / (1320 - BOT_RATING_MIN)
  return Math.max(0, Math.min(10, Math.round(progress * 10)))
}

function getApproximateSearchDepth(rating: number) {
  const progress = (rating - BOT_RATING_MIN) / (1320 - BOT_RATING_MIN)
  return Math.max(1, Math.min(8, Math.round(1 + progress * 7)))
}

const RATING_STORAGE_KEY = 'chesslab-rating-v1'
const SOUND_STORAGE_KEY = 'chesslab-sound-v1'
const HAPTICS_STORAGE_KEY = 'chesslab-haptics-v1'

const defaultRating: RatingProfile = {
  rating: 1200,
  ratedGames: 0,
  wins: 0,
  draws: 0,
  losses: 0,
  ratingHistory: [1200],
}

function loadRating(): RatingProfile {
  try {
    const raw = localStorage.getItem(RATING_STORAGE_KEY)
    if (!raw) return defaultRating
    const parsed = JSON.parse(raw) as Partial<RatingProfile>
    return {
      rating: Number.isFinite(parsed.rating) ? Number(parsed.rating) : 1200,
      ratedGames: Number.isFinite(parsed.ratedGames) ? Number(parsed.ratedGames) : 0,
      wins: Number.isFinite(parsed.wins) ? Number(parsed.wins) : 0,
      draws: Number.isFinite(parsed.draws) ? Number(parsed.draws) : 0,
      losses: Number.isFinite(parsed.losses) ? Number(parsed.losses) : 0,
      ratingHistory: Array.isArray(parsed.ratingHistory) && parsed.ratingHistory.length
        ? parsed.ratingHistory.filter(Number.isFinite).slice(-20)
        : [1200],
    }
  } catch {
    return defaultRating
  }
}

function loadBoolean(key: string, fallback: boolean) {
  try {
    const value = localStorage.getItem(key)
    return value === null ? fallback : value === 'true'
  } catch {
    return fallback
  }
}

function copyGame(source: Chess) {
  const nextGame = new Chess()
  const pgn = source.pgn()
  if (pgn.trim()) nextGame.loadPgn(pgn)
  return nextGame
}

function formatRatingChange(value: number | null) {
  if (value === null) return 'Noch kein Ergebnis'
  if (value > 0) return `+${value} Rating`
  if (value < 0) return `${value} Rating`
  return '±0 Rating'
}


type Opening = {
  id: string
  name: string
  eco: string
  style: string
  level: 'Einsteiger' | 'Mittel' | 'Fortgeschritten'
  moves: string[]
  idea: string
  plan: string
  popular?: boolean
}

const OPENINGS: Opening[] = [
  { id: 'italian', name: 'Italienische Partie', eco: 'C50–C59', style: 'Offen · Entwicklung', level: 'Einsteiger', popular: true, moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'], idea: 'Weiß entwickelt den Läufer aktiv nach c4 und nimmt das empfindliche Feld f7 ins Visier. Die Stellung öffnet sich schnell und belohnt natürliche Entwicklung.', plan: 'Kurz rochieren, c3 und d4 vorbereiten und die Figuren zügig ins Spiel bringen. Als Schwarz hältst du mit …Nf6 und …d6 das Zentrum zusammen.' },
  { id: 'kings-pawn', name: 'Königsbauernspiel', eco: 'B00–C99', style: 'Offen · Zentrum', level: 'Einsteiger', popular: true, moves: ['e4'], idea: 'Mit 1. e4 öffnet Weiß Linien für Dame und Königsflügel-Läufer und besetzt sofort das Zentrum.', plan: 'Entwickle Springer und Läufer zügig, kämpfe um d4 und sichere den König durch kurze Rochade.' },
  { id: 'queens-pawn', name: 'Damenspiel', eco: 'A40–D99', style: 'Zentrum · Langfristig', level: 'Einsteiger', popular: true, moves: ['d4'], idea: '1. d4 kontrolliert zentrale Felder und öffnet die Diagonale des Damenläufers. Viele geschlossene und positionelle Systeme beginnen so.', plan: 'Unterstütze das Zentrum mit c4 oder e3, entwickle die Leichtfiguren und bereite die Rochade vor.' },
  { id: 'ruy', name: 'Spanische Partie', eco: 'C60–C99', style: 'Strategisch · Druck', level: 'Mittel', popular: true, moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6'], idea: 'Der Läufer greift den Springer c6 an, der den e5-Bauern unterstützt. Weiß baut langfristigen Druck auf das Zentrum auf.', plan: 'Weiß rochiert meist kurz und entwickelt mit Re1 und c3 weiter. Schwarz kann mit …Be7 oder …Nf6 flexibel reagieren.' },
  { id: 'sicilian', name: 'Sizilianische Verteidigung', eco: 'B20–B99', style: 'Dynamisch · Gegenangriff', level: 'Fortgeschritten', popular: true, moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'], idea: 'Schwarz antwortet auf 1. e4 asymmetrisch. Das führt zu ungleichen Bauernstrukturen und häufig zu dynamischem Gegenspiel.', plan: 'Schwarz sucht oft den Hebel …d5 oder Raum am Damenflügel. Weiß nutzt Entwicklungsvorsprung und offene Linien für Angriffschancen.' },
  { id: 'french', name: 'Französische Verteidigung', eco: 'C00–C19', style: 'Solide · Bauernstruktur', level: 'Mittel', popular: true, moves: ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6'], idea: 'Schwarz stellt das weiße Zentrum direkt infrage. Die Bauernstruktur ist oft geschlossen und führt zu strategischen Kämpfen.', plan: 'Der typische Befreiungshebel ist …c5. Weiß versucht häufig, Raum am Königsflügel zu nutzen.' },
  { id: 'caro', name: 'Caro-Kann', eco: 'B10–B19', style: 'Solide · Positionell', level: 'Einsteiger', popular: true, moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4'], idea: 'Schwarz unterstützt …d5 mit dem c-Bauern und erhält meist eine gesunde, stabile Bauernstruktur.', plan: 'Entwickle die Figuren harmonisch und achte auf den passenden Moment für …c5. Weiß kann Raumvorteil nutzen, sollte aber Entwicklung nicht vernachlässigen.' },
  { id: 'scandinavian', name: 'Skandinavische Verteidigung', eco: 'B01', style: 'Direkt · Aktiv', level: 'Einsteiger', popular: true, moves: ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5', 'd4', 'Nf6'], idea: 'Schwarz greift das Zentrum sofort an und nimmt nach dem Tausch oft mit der Dame zurück.', plan: 'Die Dame sollte nicht zu oft ziehen müssen. Entwickle schnell, rochiere und setze die Dame auf ein sicheres Feld.' },
  { id: 'queens-gambit', name: 'Damengambit', eco: 'D06–D69', style: 'Zentrum · Raum', level: 'Einsteiger', popular: true, moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6'], idea: 'Weiß bietet den c-Bauern an, um das schwarze Zentrum unter Druck zu setzen. Das ist ein Positionsangebot, kein erzwungener Bauernverlust.', plan: 'Weiß entwickelt mit Nf3 und Bg5 oder Bf4. Schwarz kann das Zentrum halten oder den Bauern auf c4 vorübergehend nehmen.' },
  { id: 'london', name: 'Londoner System', eco: 'D00–D05', style: 'System · Aufbau', level: 'Einsteiger', popular: true, moves: ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4', 'e6', 'e3'], idea: 'Weiß entwickelt den Damenläufer früh nach f4 und baut eine leicht wiedererkennbare, flexible Struktur auf.', plan: 'Typisch sind e3, c3, Bd3 und kurze Rochade. Bereite e4 vor, wenn die Stellung es zulässt.' },
  { id: 'english', name: 'Englische Eröffnung', eco: 'A10–A39', style: 'Flexibel · Positionell', level: 'Mittel', popular: true, moves: ['c4', 'e5', 'Nc3', 'Nf6', 'g3', 'd5'], idea: 'Weiß kontrolliert das Zentrum zunächst von der Seite und hält viele Übergänge in andere Eröffnungen offen.', plan: 'Bg2 und kurze Rochade sind typische Entwicklungszüge. Weiß entscheidet später, ob d4 oder e4 sinnvoll ist.' },
  { id: 'reti', name: 'Réti-Eröffnung', eco: 'A04–A09', style: 'Hypermodern · Flexibel', level: 'Mittel', popular: true, moves: ['Nf3', 'd5', 'g3', 'Nf6', 'Bg2', 'e6', 'O-O', 'Be7'], idea: 'Weiß kontrolliert das Zentrum zunächst mit Figuren statt es sofort mit Bauern zu besetzen.', plan: 'Bg2, O-O und c4 sind typische Ideen. Je nach schwarzem Aufbau kann Weiß später d4 oder b3 spielen.' },
  { id: 'kings-indian', name: 'Königsindische Verteidigung', eco: 'E60–E99', style: 'Dynamisch · Angriff', level: 'Fortgeschritten', popular: true, moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6'], idea: 'Schwarz lässt Weiß Raum im Zentrum und greift es später mit …e5 oder …c5 an.', plan: 'Schwarz entwickelt den Läufer nach g7 und sucht Gegenspiel. Das Timing der Bauernhebel ist entscheidend.' },
  { id: 'nimzo', name: 'Nimzo-Indische Verteidigung', eco: 'E20–E59', style: 'Strategisch · Fesselung', level: 'Fortgeschritten', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'], idea: 'Schwarz fesselt den Springer c3 und übt Druck auf das weiße Zentrum aus.', plan: 'Schwarz kann die Bauernstruktur verändern oder Figuren aktiv entwickeln. Weiß entscheidet, wie es die Fesselung auflöst.' },
  { id: 'grunfeld', name: 'Grünfeld-Indische Verteidigung', eco: 'D70–D99', style: 'Aktiv · Zentrum angreifen', level: 'Fortgeschritten', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5'], idea: 'Schwarz erlaubt ein großes weißes Zentrum und greift es anschließend mit Figuren und Bauernhebeln an.', plan: 'Druck auf d4 aufbauen und die Läuferdiagonale g7–a1 nutzen. Weiß muss das Zentrum aktiv behaupten.' },
  { id: 'slav', name: 'Slawische Verteidigung', eco: 'D10–D19', style: 'Solide · Entwicklung', level: 'Mittel', moves: ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'dxc4'], idea: 'Schwarz unterstützt d5 mit dem c-Bauern und hält den Damenläufer zunächst frei.', plan: 'Schwarz versucht den c4-Bauern kontrolliert zurückzugeben oder zu halten und entwickelt zügig. Weiß baut Druck im Zentrum auf.' },
  { id: 'dutch', name: 'Holländische Verteidigung', eco: 'A80–A99', style: 'Aggressiv · Königsflügel', level: 'Fortgeschritten', moves: ['d4', 'f5', 'c4', 'Nf6', 'Nc3', 'e6'], idea: 'Schwarz kontrolliert e4 und signalisiert früh Gegenspiel am Königsflügel.', plan: 'Entwickle zügig und sichere den König. Der Vorstoß …e5 oder ein Angriff am Königsflügel kann später wichtig werden.' },
  { id: 'pirc', name: 'Pirc-Verteidigung', eco: 'B07–B09', style: 'Hypermodern · Konter', level: 'Mittel', moves: ['e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6'], idea: 'Schwarz gibt Weiß Raum und greift das Zentrum später aus der Distanz an.', plan: 'Läufer nach g7, kurze Rochade und gezielte Gegenstöße mit …c5 oder …e5.' },
  { id: 'vienna', name: 'Wiener Partie', eco: 'C25–C29', style: 'Aktiv · Angriff', level: 'Einsteiger', moves: ['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'd5'], idea: 'Weiß entwickelt den Springer früh nach c3 und kann mit f4 direkt um das Zentrum kämpfen.', plan: 'Weiß sollte Entwicklung und Königssicherheit im Blick behalten. Schwarz kann mit …d5 energisch kontern.' },
  { id: 'scotch', name: 'Schottische Partie', eco: 'C45', style: 'Offen · Taktisch', level: 'Einsteiger', popular: true, moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4'], idea: 'Weiß öffnet das Zentrum früh und erhält aktive Figurenentwicklung.', plan: 'Nutze offene Linien und entwickle zügig. Schwarz sollte das Zentrum nicht kampflos aufgeben.' },
  { id: 'kings-gambit', name: 'Königsgambit', eco: 'C30–C39', style: 'Scharf · Angriff', level: 'Mittel', moves: ['e4', 'e5', 'f4', 'exf4', 'Nf3'], idea: 'Weiß opfert den f-Bauern für schnelle Entwicklung und Angriffschancen am Königsflügel.', plan: 'Schnell entwickeln und den König sichern. Schwarz versucht, das Mehrmaterial zu behaupten und den Angriff zu neutralisieren.' },
  { id: 'petrov', name: 'Russische Verteidigung', eco: 'C42–C43', style: 'Solide · Symmetrisch', level: 'Mittel', popular: true, moves: ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'd6', 'Nf3'], idea: 'Schwarz greift den e4-Bauern direkt an und sucht eine solide, ausgeglichene Stellung.', plan: 'Schwarz entwickelt ruhig und gleicht den weißen Raumvorteil aus. Weiß sollte den Entwicklungsvorsprung nutzen.' },
  { id: 'philidor', name: 'Philidor-Verteidigung', eco: 'C41', style: 'Solide · Konter', level: 'Einsteiger', popular: true, moves: ['e4', 'e5', 'Nf3', 'd6', 'Nc3', 'Nf6'], idea: 'Schwarz stützt den e5-Bauern mit …d6 und erhält eine kompakte Stellung.', plan: 'Schwarz entwickelt sich ruhig und sucht später den Befreiungshebel …d5. Weiß nutzt Raum und Entwicklung.' },
  { id: 'two-knights', name: 'Zweispringerspiel', eco: 'C55–C59', style: 'Taktisch · Aktiv', level: 'Mittel', popular: true, moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'], idea: 'Schwarz entwickelt beide Springer aktiv und greift den e4-Bauern an, statt passiv zu verteidigen.', plan: 'Beide Seiten müssen auf taktische Motive rund um f7 und e4 achten. Entwicklung und Königssicherheit sind entscheidend.' },
  { id: 'alekhine', name: 'Aljechin-Verteidigung', eco: 'B02–B05', style: 'Provokativ · Konter', level: 'Mittel', moves: ['e4', 'Nf6', 'e5', 'Nd5', 'd4', 'd6'], idea: 'Schwarz lockt die weißen Bauern nach vorne und versucht, sie später anzugreifen.', plan: 'Schwarz entwickelt Gegenspiel gegen das Zentrum. Weiß sollte Raum halten, aber Überdehnung vermeiden.' },
  { id: 'catalan', name: 'Katalanische Eröffnung', eco: 'E00–E09', style: 'Langfristiger Druck', level: 'Fortgeschritten', moves: ['d4', 'Nf6', 'c4', 'e6', 'g3', 'd5', 'Bg2'], idea: 'Weiß kombiniert ein Damengambit-Zentrum mit dem Fianchetto des Königsflügelläufers.', plan: 'Langfristiger Druck auf der langen Diagonale und dem Damenflügel ist typisch. Geduld und gute Figurenfelder zählen.' },
  { id: 'four-knights', name: 'Vierspringerspiel', eco: 'C47–C49', style: 'Natürlich · Entwicklung', level: 'Einsteiger', popular: true, moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6'], idea: 'Beide Seiten entwickeln ihre Springer auf natürliche Felder und kämpfen um das Zentrum.', plan: 'Entwickle den Läufer, rochiere und entscheide dann, ob d4 oder ein ruhiger Aufbau besser ist.' },
  { id: 'queens-indian', name: 'Damenindische Verteidigung', eco: 'E12–E19', style: 'Hypermodern · Solide', level: 'Fortgeschritten', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6'], idea: 'Schwarz entwickelt den Damenläufer über b7 und kontrolliert damit wichtige zentrale Felder.', plan: 'Läufer nach b7, sichere Entwicklung und Druck auf e4. Weiß versucht, Raum und Zentrumsvorteil zu nutzen.' },
  { id: 'benoni', name: 'Moderne Benoni-Verteidigung', eco: 'A60–A79', style: 'Asymmetrisch · Aktiv', level: 'Fortgeschritten', moves: ['d4', 'Nf6', 'c4', 'c5', 'd5', 'e6', 'Nc3', 'exd5', 'cxd5', 'd6'], idea: 'Schwarz akzeptiert eine asymmetrische Bauernstruktur und sucht aktives Figurenspiel gegen das weiße Zentrum.', plan: 'Schwarz spielt oft …b5 oder …Nbd7 und sucht Gegenspiel am Damenflügel. Weiß nutzt Raum und mögliche Vorstöße im Zentrum.' },
  { id: 'trompowsky', name: 'Trompowsky-Angriff', eco: 'A45', style: 'Ungewöhnlich · Aktiv', level: 'Mittel', moves: ['d4', 'Nf6', 'Bg5', 'e6', 'e4'], idea: 'Weiß entwickelt den Läufer früh nach g5 und stellt Schwarz vor konkrete Fragen.', plan: 'Weiß nutzt Raum und Entwicklung, sollte aber auf die eigene Königssicherheit achten. Schwarz kann den Läufer mit …h6 oder …d5 befragen.' },
]

const OPENING_STORAGE_KEY = 'chesslab-opening-favorites-v1'
const MATE_PUZZLE_STATS_KEY = 'chesslab-mate-puzzle-stats-v1'
function loadOpeningFavorites(): string[] {
  try { const value = JSON.parse(localStorage.getItem(OPENING_STORAGE_KEY) || '[]'); return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [] } catch { return [] }
}

function App() {
  const [game, setGame] = useState(() => new Chess())
  const [selected, setSelected] = useState<Square | null>(null)
  const [promotionChoices, setPromotionChoices] = useState<Move[] | null>(null)
  const [activeTab, setActiveTab] = useState<Tab>('play')
  const [orientation, setOrientation] = useState<Color>('w')
  const [message, setMessage] = useState('Du spielst Weiß. Viel Erfolg!')
  const [playMode, setPlayMode] = useState<Mode>('computer')
  const [playerColor, setPlayerColor] = useState<Color>('w')
  const [botRating, setBotRating] = useState(BOT_RATING_DEFAULT)
  const [engineReady, setEngineReady] = useState(false)
  const [, setEngineStatus] = useState('Stockfish wird geladen …')
  const [soundEnabled, setSoundEnabled] = useState(() => loadBoolean(SOUND_STORAGE_KEY, true))
  const [hapticsEnabled, setHapticsEnabled] = useState(() => loadBoolean(HAPTICS_STORAGE_KEY, true))
  const [ratingProfile, setRatingProfile] = useState<RatingProfile>(loadRating)
  const [lastRatingChange, setLastRatingChange] = useState<number | null>(null)
  const [lastResult, setLastResult] = useState('')
  const [analysisMoves, setAnalysisMoves] = useState<AnalyzedMove[]>([])
  const [analysisOpening, setAnalysisOpening] = useState<OpeningInfo | null>(null)
  const [analysisStatus, setAnalysisStatus] = useState('Bereit für die Analyse')
  const [analysisRunning, setAnalysisRunning] = useState(false)
  const [gameArchive, setGameArchive] = useState<ArchivedGame[]>(loadGameArchive)
  const [selectedArchiveId, setSelectedArchiveId] = useState<string | null>(null)
  const [matePuzzleStats, setMatePuzzleStats] = useState<MatePuzzleStats>(loadMatePuzzleStats)
  const [openingFavorites, setOpeningFavorites] = useState<string[]>(loadOpeningFavorites)
  const [selectedOpeningId, setSelectedOpeningId] = useState('italian')
  const [openingFilter, setOpeningFilter] = useState('Alle')
  const [openingSearch, setOpeningSearch] = useState('')
  const [archiveMessage, setArchiveMessage] = useState('Abgeschlossene Partien werden hier automatisch gespeichert.')
  const [replayPositions, setReplayPositions] = useState<ReplayPosition[]>([])
  const [replayIndex, setReplayIndex] = useState(0)
  const [replayPlaying, setReplayPlaying] = useState(false)
  const archivedFenRef = useRef<string | null>(null)
  const analysisWorkerRef = useRef<Worker | null>(null)

  const workerRef = useRef<Worker | null>(null)
  const gameRef = useRef(game)
  const playModeRef = useRef(playMode)
  const playerColorRef = useRef(playerColor)
  const botRatingRef = useRef(botRating)
  const ratingProfileRef = useRef(ratingProfile)
  const thinkingFenRef = useRef<string | null>(null)
  const engineMoveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const soundEnabledRef = useRef(soundEnabled)
  const hapticsEnabledRef = useRef(hapticsEnabled)
  const audioContextRef = useRef<AudioContext | null>(null)

  const botPreset = {
    rating: botRating,
    label: botRating < 800 ? 'Einsteiger' : botRating < 1400 ? 'Amateur' : botRating < 2000 ? 'Fortgeschritten' : 'Experte',
    description: botRating < 1320
      ? 'Abgeschwächte Engine mit angenäherter Spielstärke.'
      : 'Stockfish nutzt seine Elo-Begrenzung für diese Spielstärke.',
  }

  gameRef.current = game
  playModeRef.current = playMode
  playerColorRef.current = playerColor
  botRatingRef.current = botRating
  ratingProfileRef.current = ratingProfile
  soundEnabledRef.current = soundEnabled
  hapticsEnabledRef.current = hapticsEnabled

  useEffect(() => () => { analysisWorkerRef.current?.terminate(); analysisWorkerRef.current = null }, [])

  const legalMoves = selected
    ? game.moves({ square: selected, verbose: true })
    : []
  const allLegalMoves = game.moves({ verbose: true })

  const files = orientation === 'w'
    ? ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    : ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a']
  const ranks = orientation === 'w'
    ? [8, 7, 6, 5, 4, 3, 2, 1]
    : [1, 2, 3, 4, 5, 6, 7, 8]

  function feedback(kind: 'move' | 'capture' | 'check' | 'finish' | 'ui') {
    if (hapticsEnabledRef.current && typeof navigator !== 'undefined') {
      const nav = navigator as Navigator & { vibrate?: (pattern: number | number[]) => boolean }
      const pattern = kind === 'capture' ? [16, 24, 16]
        : kind === 'check' ? [30, 25, 30]
          : kind === 'finish' ? [35, 35, 60]
            : kind === 'ui' ? 8 : 12
      try { nav.vibrate?.(pattern) } catch { /* Device has no vibration support. */ }
    }

    if (!soundEnabledRef.current || typeof window === 'undefined') return
    try {
      const AudioContextClass = window.AudioContext
      if (!AudioContextClass) return
      const context = audioContextRef.current ?? new AudioContextClass()
      audioContextRef.current = context
      if (context.state === 'suspended') void context.resume()

      const oscillator = context.createOscillator()
      const gain = context.createGain()
      const now = context.currentTime
      const frequency = kind === 'capture' ? 310
        : kind === 'check' ? 620
          : kind === 'finish' ? 740
            : kind === 'ui' ? 520 : 430
      oscillator.type = 'sine'
      oscillator.frequency.setValueAtTime(frequency, now)
      gain.gain.setValueAtTime(0.0001, now)
      gain.gain.exponentialRampToValueAtTime(kind === 'ui' ? 0.012 : 0.035, now + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + (kind === 'finish' ? 0.22 : 0.105))
      oscillator.connect(gain)
      gain.connect(context.destination)
      oscillator.start(now)
      oscillator.stop(now + (kind === 'finish' ? 0.23 : 0.12))
    } catch {
      // Sound is optional; the game must continue without it.
    }
  }

  function updateRating(nextGame: Chess) {
    const isDraw = nextGame.isDraw()
    const playerWon = nextGame.isCheckmate() && nextGame.turn() !== playerColorRef.current
    const score = isDraw ? 0.5 : playerWon ? 1 : 0
    const opponentRating = botRatingRef.current
    const previous = ratingProfileRef.current
    const expected = 1 / (1 + Math.pow(10, (opponentRating - previous.rating) / 400))
    const change = Math.round(32 * (score - expected))
    const nextRating = Math.max(100, previous.rating + change)

    const nextProfile: RatingProfile = {
      rating: nextRating,
      ratedGames: previous.ratedGames + 1,
      wins: previous.wins + (score === 1 ? 1 : 0),
      draws: previous.draws + (score === 0.5 ? 1 : 0),
      losses: previous.losses + (score === 0 ? 1 : 0),
      ratingHistory: [...previous.ratingHistory, nextRating].slice(-20),
    }

    ratingProfileRef.current = nextProfile
    setRatingProfile(nextProfile)
    setLastRatingChange(change)
    setLastResult(score === 1 ? 'Sieg' : score === 0.5 ? 'Remis' : 'Niederlage')
    try { localStorage.setItem(RATING_STORAGE_KEY, JSON.stringify(nextProfile)) } catch { /* Storage may be unavailable. */ }
  }

  function updateGame(nextGame: Chess, playedMove?: Move) {
    setGame(nextGame)
    setSelected(null)
    setPromotionChoices(null)

    const isFinished = nextGame.isGameOver()
    if (isFinished && archivedFenRef.current !== nextGame.fen()) {
      archivedFenRef.current = nextGame.fen()
      const headers = nextGame.getHeaders()
      const pgnResult = nextGame.isCheckmate()
        ? (nextGame.turn() === 'w' ? '0-1' : '1-0')
        : nextGame.isDraw() ? '1/2-1/2' : (headers.Result || '*')
      nextGame.header('Event', 'ChessLab')
      nextGame.header('Date', new Date().toISOString().slice(0, 10).replaceAll('-', '.'))
      nextGame.header('Result', pgnResult)
      const entry: ArchivedGame = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        date: new Date().toISOString(),
        pgn: nextGame.pgn(),
        result: pgnResult,
        resultLabel: pgnResult === '1-0' ? 'Weiß gewinnt' : pgnResult === '0-1' ? 'Schwarz gewinnt' : pgnResult === '1/2-1/2' ? 'Remis' : 'Beendet',
        opponent: playModeRef.current === 'computer' ? `Stockfish · ${botRatingRef.current} Elo` : 'Lokales Spiel',
        moves: nextGame.history().length,
        source: 'ChessLab',
      }
      setGameArchive(previous => {
        const updated = [entry, ...previous].slice(0, 200)
        try { localStorage.setItem(GAME_ARCHIVE_KEY, JSON.stringify(updated)) } catch { setArchiveMessage('Speicher voll: Partie konnte nicht dauerhaft archiviert werden.') }
        return updated
      })
      setSelectedArchiveId(entry.id)
      setArchiveMessage('Deine abgeschlossene Partie wurde im Archiv gespeichert.')
    }
    const isCheck = nextGame.isCheck()
    const isCapture = Boolean(playedMove?.flags.includes('c') || playedMove?.flags.includes('e'))
    const soundKind = isFinished ? 'finish' : isCheck ? 'check' : isCapture ? 'capture' : 'move'
    feedback(soundKind)

    if (nextGame.isCheckmate()) {
      const winner = nextGame.turn() === 'w' ? 'Schwarz' : 'Weiß'
      setMessage(`Schachmatt – ${winner} gewinnt.`)
      if (playModeRef.current === 'computer') updateRating(nextGame)
    } else if (nextGame.isDraw()) {
      setMessage('Remis – die Partie ist beendet.')
      if (playModeRef.current === 'computer') updateRating(nextGame)
    } else if (isCheck) {
      setMessage('Schach! Der König ist bedroht.')
    } else if (playModeRef.current === 'computer') {
      setMessage(nextGame.turn() === playerColorRef.current ? 'Du bist am Zug.' : 'Stockfish denkt …')
    } else {
      setMessage(nextGame.turn() === 'w' ? 'Weiß ist am Zug.' : 'Schwarz ist am Zug.')
    }
  }

  useEffect(() => {
    try {
      localStorage.setItem(MATE_PUZZLE_STATS_KEY, JSON.stringify(matePuzzleStats))
      localStorage.setItem(OPENING_STORAGE_KEY, JSON.stringify(openingFavorites))
    } catch { /* Local progress is optional. */ }
  }, [matePuzzleStats, openingFavorites])

  // Persist settings and the local ChessLab rating.
  useEffect(() => {
    try {
      localStorage.setItem(SOUND_STORAGE_KEY, String(soundEnabled))
      localStorage.setItem(HAPTICS_STORAGE_KEY, String(hapticsEnabled))
      localStorage.setItem(RATING_STORAGE_KEY, JSON.stringify(ratingProfile))
    } catch { /* Local storage is optional. */ }
  }, [soundEnabled, hapticsEnabled, ratingProfile])

  // Start Stockfish once. The single-threaded build works without COOP/COEP headers.
  useEffect(() => {
    let worker: Worker
    try {
      worker = new Worker(`${import.meta.env.BASE_URL}stockfish/stockfish-19-lite-single.js`)
    } catch {
      setEngineStatus('Stockfish konnte nicht gestartet werden.')
      return
    }



    workerRef.current = worker
    worker.onmessage = (event: MessageEvent) => {
      const line = String(event.data).trim()

      if (line === 'uciok') {
        worker.postMessage('setoption name Threads value 1')
        worker.postMessage('setoption name Hash value 16')
        worker.postMessage('isready')
        return
      }

      if (line === 'readyok') {
        setEngineReady(true)
        setEngineStatus('Engine bereit')
        return
      }

      if (!line.startsWith('bestmove ')) return
      const bestMove = line.split(/\s+/)[1]
      const expectedFen = thinkingFenRef.current
      thinkingFenRef.current = null
      const currentGame = gameRef.current

      if (
        !bestMove || bestMove === '(none)' || !expectedFen ||
        currentGame.fen() !== expectedFen ||
        playModeRef.current !== 'computer' ||
        currentGame.turn() === playerColorRef.current ||
        currentGame.isGameOver()
      ) return

      // Keep the engine's reply back for a natural 2–3 second thinking pause.
      const delay = 2000 + Math.floor(Math.random() * 1001)
      if (engineMoveTimerRef.current) clearTimeout(engineMoveTimerRef.current)

      engineMoveTimerRef.current = setTimeout(() => {
        engineMoveTimerRef.current = null

        // The position or game mode may have changed while the pause was running.
        const latestGame = gameRef.current
        if (
          latestGame.fen() !== expectedFen ||
          playModeRef.current !== 'computer' ||
          latestGame.turn() === playerColorRef.current ||
          latestGame.isGameOver()
        ) return

        try {
          const nextGame = copyGame(latestGame)
          const applied = nextGame.move({
            from: bestMove.slice(0, 2) as Square,
            to: bestMove.slice(2, 4) as Square,
            promotion: (bestMove[4] as 'q' | 'r' | 'b' | 'n') || 'q',
          })
          if (!applied) {
            setEngineStatus('Computerzug konnte nicht ausgeführt werden.')
            return
          }
          updateGame(nextGame, applied)
          setEngineStatus('Engine bereit')
        } catch {
          setEngineStatus('Fehler beim Computerzug.')
        }
      }, delay)
    }

    worker.onerror = () => {
      setEngineStatus('Stockfish konnte nicht geladen werden. Prüfe die Engine-Dateien.')
      setEngineReady(false)
    }

    worker.postMessage('uci')
    return () => {
      thinkingFenRef.current = null
      if (engineMoveTimerRef.current) {
        clearTimeout(engineMoveTimerRef.current)
        engineMoveTimerRef.current = null
      }
      worker.postMessage('stop')
      worker.terminate()
      if (workerRef.current === worker) workerRef.current = null
      audioContextRef.current?.close().catch(() => undefined)
      audioContextRef.current = null
    }
  }, [])

  useEffect(() => {
  const selectedGame = gameArchive.find(item => item.id === selectedArchiveId)

  setReplayPlaying(false)
  setReplayIndex(0)

  if (!selectedGame) {
    setReplayPositions([])
    return
  }

  try {
    const source = new Chess()
    source.loadPgn(selectedGame.pgn)

    const moves = source.history({ verbose: true })
    const replay = new Chess()
    const positions: ReplayPosition[] = [
      { fen: replay.fen(), move: null },
    ]

    for (const move of moves) {
      const played = replay.move({
        from: move.from,
        to: move.to,
        promotion: move.promotion,
      })

      if (played) {
        positions.push({ fen: replay.fen(), move: played })
      }
    }

    setReplayPositions(positions)
  } catch {
    setReplayPositions([])
  }
}, [selectedArchiveId, gameArchive])

useEffect(() => {
  if (!replayPlaying) return

  const timer = window.setInterval(() => {
    setReplayIndex(current => {
      if (current >= replayPositions.length - 1) {
        setReplayPlaying(false)
        return current
      }

      return current + 1
    })
  }, 900)

  return () => window.clearInterval(timer)
}, [replayPlaying, replayPositions.length])
  
  // Ask the engine to move whenever it is the computer's turn.
  useEffect(() => {
    if (
      playMode !== 'computer' || !engineReady || game.isGameOver() ||
      game.turn() === playerColor
    ) return

    const worker = workerRef.current
    if (!worker) return
    const fen = game.fen()
    if (thinkingFenRef.current === fen) return

    thinkingFenRef.current = fen
    setEngineStatus('Stockfish denkt …')

    if (botRating < 1320) {
      worker.postMessage('setoption name UCI_LimitStrength value false')
      worker.postMessage(`setoption name Skill Level value ${getApproximateSkillLevel(botRating)}`)
      worker.postMessage(`position fen ${fen}`)
      worker.postMessage(`go depth ${getApproximateSearchDepth(botRating)}`)
    } else {
      worker.postMessage('setoption name UCI_LimitStrength value true')
      worker.postMessage('setoption name Skill Level value 20')
      worker.postMessage(`setoption name UCI_Elo value ${botRating}`)
      worker.postMessage(`position fen ${fen}`)
      worker.postMessage('go movetime 700')
    }

    return () => {
      if (thinkingFenRef.current === fen) {
        worker.postMessage('stop')
        thinkingFenRef.current = null
      }
    }
  }, [game, playMode, playerColor, engineReady, botRating])

  function commitMove(candidate: Move) {
    if (game.isGameOver()) return false
    if (playMode === 'computer' && game.turn() !== playerColor) return false

    try {
      const nextGame = copyGame(game)
      const played = nextGame.move({
        from: candidate.from,
        to: candidate.to,
        promotion: candidate.promotion,
      })
      if (!played) return false
      updateGame(nextGame, played)
      return true
    } catch {
      return false
    }
  }

  function requestMove(from: Square, to: Square) {
    if (game.isGameOver() || (playMode === 'computer' && game.turn() !== playerColor)) return false
    const candidates = allLegalMoves.filter(move => move.from === from && move.to === to)
    if (!candidates.length) return false
    if (candidates.length > 1) {
      setPromotionChoices(candidates)
      setSelected(null)
      feedback('ui')
      return true
    }
    return commitMove(candidates[0])
  }

  function selectSquare(square: Square) {
    if (
      game.isGameOver() || promotionChoices ||
      (playMode === 'computer' && game.turn() !== playerColor)
    ) return

    const piece = game.get(square)
    if (selected) {
      if (requestMove(selected, square)) return
    }

    if (piece && piece.color === game.turn()) {
      setSelected(square)
      feedback('ui')
    } else {
      setSelected(null)
    }
  }

  function stopEngineSearch() {
    thinkingFenRef.current = null
    if (engineMoveTimerRef.current) {
      clearTimeout(engineMoveTimerRef.current)
      engineMoveTimerRef.current = null
    }
    workerRef.current?.postMessage('stop')
  }

  function resetGame() {
    stopEngineSearch()
    archivedFenRef.current = null
    setGame(new Chess())
    setSelected(null)
    setPromotionChoices(null)
    setLastRatingChange(null)
    setLastResult('')
    setMessage(playMode === 'computer'
      ? playerColor === 'w' ? 'Neue Partie – du spielst Weiß.' : 'Neue Partie – Stockfish beginnt.'
      : 'Neue Partie gestartet. Weiß beginnt.')
    feedback('ui')
  }

  function startComputerGame() {
    stopEngineSearch()
    archivedFenRef.current = null
    setPlayMode('computer')
    setPlayerColor('w')
    setOrientation('w')
    setGame(new Chess())
    setSelected(null)
    setPromotionChoices(null)
    setLastRatingChange(null)
    setLastResult('')
    setMessage('Du spielst Weiß. Stockfish spielt Schwarz.')
    feedback('ui')
  }

  function startLocalGame() {
    stopEngineSearch()
    archivedFenRef.current = null
    setPlayMode('local')
    setGame(new Chess())
    setSelected(null)
    setPromotionChoices(null)
    setOrientation('w')
    setLastRatingChange(null)
    setLastResult('')
    setMessage('Freies Spiel gestartet. Weiß beginnt.')
    feedback('ui')
  }

  function togglePlayerColor() {
    if (playMode !== 'computer') return
    archivedFenRef.current = null
    const nextColor: Color = playerColor === 'w' ? 'b' : 'w'
    stopEngineSearch()
    setPlayerColor(nextColor)
    setOrientation(nextColor)
    setGame(new Chess())
    setSelected(null)
    setPromotionChoices(null)
    setLastRatingChange(null)
    setLastResult('')
    setMessage(nextColor === 'w'
      ? 'Du spielst Weiß. Stockfish spielt Schwarz.'
      : 'Du spielst Schwarz. Stockfish beginnt.')
    feedback('ui')
  }

  function changeBotRating(value: number) {
    archivedFenRef.current = null
    const nextRating = Math.max(
      BOT_RATING_MIN,
      Math.min(BOT_RATING_MAX, Math.round(value / BOT_RATING_STEP) * BOT_RATING_STEP),
    )
    setBotRating(nextRating)
    stopEngineSearch()
    setGame(new Chess())
    setSelected(null)
    setPromotionChoices(null)
    setLastRatingChange(null)
    setLastResult('')
    setMessage(`Neue Partie gegen Stockfish mit ca. ${nextRating} Elo.`)
    feedback('ui')
  }

  function handleDrop(event: DragEvent<HTMLDivElement>, square: Square) {
    event.preventDefault()
    const from = event.dataTransfer.getData('text/plain') as Square
    if (from) requestMove(from, square)
  }

  const history = game.history()
  const verboseHistory = game.history({ verbose: true })
  const lastMove = verboseHistory.at(-1)
  const replayPosition = replayPositions[replayIndex]
const replayGame = useMemo(() => {
  const position = new Chess()
  if (replayPosition) position.load(replayPosition.fen)
  return position
}, [replayPosition])

const replayMove = replayPosition?.move ?? null
  const isHumanTurn = playMode === 'local' || game.turn() === playerColor
  const isThinking = playMode === 'computer' && !isHumanTurn && !game.isGameOver()

  const selectedOpening = OPENINGS.find(item => item.id === selectedOpeningId) || OPENINGS[0]
  const filteredOpenings = OPENINGS.filter(item => {
    const matchesFilter = openingFilter === 'Alle'
      || (openingFilter === 'Beliebt' && Boolean(item.popular))
      || (openingFilter === 'Favoriten' && openingFavorites.includes(item.id))
      || item.level === openingFilter
    const matchesSearch = `${item.name} ${item.eco} ${item.style}`.toLowerCase().includes(openingSearch.toLowerCase().trim())
    return matchesFilter && matchesSearch
  })
  const archiveInsights = useMemo(() => {
    const results = { white: 0, black: 0, draws: 0, totalMoves: 0, openings: {} as Record<string, number> }
    for (const item of gameArchive) {
      if (item.result === '1-0') results.white++
      else if (item.result === '0-1') results.black++
      else if (item.result === '1/2-1/2') results.draws++
      results.totalMoves += item.moves || 0
      try {
        const parsed = new Chess()
        parsed.loadPgn(item.pgn)
        const playedMoves = parsed.history()
        const match = OPENINGS
          .filter(opening => opening.moves.length <= playedMoves.length && opening.moves.every((move, index) => playedMoves[index] === move))
          .sort((a, b) => b.moves.length - a.moves.length)[0]
        const name = match?.name || 'Andere / nicht erkannt'
        results.openings[name] = (results.openings[name] || 0) + 1
      } catch { /* Ignore malformed imported PGNs in insights. */ }
    }
    return results
  }, [gameArchive])
  const openingEntries = Object.entries(archiveInsights.openings) as [string, number][]
  const topOpening = openingEntries.sort((a, b) => b[1] - a[1])[0]

  function toggleOpeningFavorite(id: string) {
    setOpeningFavorites(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id])
  }

  function renderPlayerCard(kind: 'opponent' | 'player') {
    const isOpponent = kind === 'opponent'
    const name = isOpponent ? 'Stockfish Lite' : 'Du'
    const rating = isOpponent ? botPreset.rating : ratingProfile.rating
    const active = isOpponent ? isThinking : isHumanTurn && playMode === 'computer' && !game.isGameOver()
    return (
      <div className={`player-card ${active ? 'player-active' : ''}`}>
        <div className={`player-avatar ${isOpponent ? 'bot-avatar' : 'human-avatar'}`}>
          {isOpponent ? '♞' : '♟'}
        </div>
        <div className="player-meta">
          <strong>{name}</strong>
          <span>{isOpponent ? `${botPreset.label} · Zielstärke` : 'Lokales Profil'}</span>
        </div>
        <div className="player-rating">
          <strong>{rating}</strong>
          <span>Rating</span>
        </div>
        {active && <span className="active-indicator" aria-label="Am Zug" />}
      </div>
    )
  }

  function renderBoard() {
    return (
      <div className="board-frame">
          <div className="chessboard">
            {ranks.flatMap(rank => files.map(file => {
              const square = `${file}${rank}` as Square
              const piece = game.get(square)
              const isLight = (files.indexOf(file) + ranks.indexOf(rank)) % 2 === 0
              const isSelected = selected === square
              const isLegal = legalMoves.some(move => move.to === square)
              const isLast = lastMove && (lastMove.from === square || lastMove.to === square)
              const isCheckKing = game.isCheck() && piece?.type === 'k' && piece.color === game.turn()

              return (
                <div
                  key={square}
                  className={`square ${isLight ? 'light' : 'dark'} ${isSelected ? 'selected' : ''} ${isLast ? 'last-move' : ''} ${isCheckKing ? 'king-in-check' : ''}`}
                  onClick={() => selectSquare(square)}
                  onDragOver={event => event.preventDefault()}
                  onDrop={event => handleDrop(event, square)}
                  role="button"
                  aria-label={`${square}${piece ? `, ${piece.color === 'w' ? 'weiße' : 'schwarze'} Figur` : ''}`}
                >
                  {rank === ranks[0] && <span className="coordinate file-coordinate">{file}</span>}
                  {file === files[0] && <span className="coordinate rank-coordinate">{rank}</span>}
                  {isLegal && <span className={piece ? 'legal-capture' : 'legal-dot'} />}
                  {piece && (
                    <span
                      className={`piece ${piece.color === 'w' ? 'white-piece' : 'black-piece'}`}
                      draggable={isHumanTurn && !game.isGameOver() && piece.color === game.turn()}
                      onDragStart={event => {
                        if (!isHumanTurn || piece.color !== game.turn() || game.isGameOver()) {
                          event.preventDefault()
                          return
                        }
                        setSelected(square)
                        event.dataTransfer.setData('text/plain', square)
                      }}
                    >
                      <img src={`${import.meta.env.BASE_URL}pieces/neo/${piece.color}${piece.type}.png`} alt="" draggable={false} />
                    </span>
                  )}
                </div>
              )
            }))}
          </div>
      </div>
    )
  }

  function renderReplayBoard() {
  const replayFiles = orientation === 'w'
    ? ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    : ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a']

  const replayRanks = orientation === 'w'
    ? [8, 7, 6, 5, 4, 3, 2, 1]
    : [1, 2, 3, 4, 5, 6, 7, 8]

    const replayGrade = replayIndex > 0
    ? analysisMoves[replayIndex - 1]
    : undefined
  
    return (
    <div className="replay-board-frame">
      <div className="replay-board">
        {replayRanks.flatMap(rank =>
          replayFiles.map(file => {
            const square = `${file}${rank}` as Square
            const piece = replayGame.get(square)
            const isLight =
              (replayFiles.indexOf(file) + replayRanks.indexOf(rank)) % 2 === 0

            const isFrom = replayMove?.from === square
            const isTo = replayMove?.to === square

            return (
              <div
                key={square}
                className={`square ${isLight ? 'light' : 'dark'} ${isFrom ? 'replay-from' : ''} ${isTo ? 'replay-to' : ''}`}
              >
                {rank === replayRanks[0] && (
                  <span className="coordinate file-coordinate">{file}</span>
                )}
                {file === replayFiles[0] && (
                  <span className="coordinate rank-coordinate">{rank}</span>
                )}
                                {piece && (
                  <span className={`piece ${piece.color === 'w' ? 'white-piece' : 'black-piece'}`}>
                    <img
                      src={`${import.meta.env.BASE_URL}pieces/neo/${piece.color}${piece.type}.png`}
                      alt=""
                      draggable={false}
                    />
                  </span>
                )}

                {isTo && replayGrade &&
                  replayGrade.to === square &&
                  replayGrade.from === replayMove?.from && (
                    <span
                      className={`replay-grade-badge grade-${replayGrade.grade.toLowerCase()}`}
                      title={gradeLabel(replayGrade.grade)}
                      aria-label={gradeLabel(replayGrade.grade)}
                    >
                      {{
                        Brilliant: '✦',
                        Great: '★',
                        Best: '✓',
                        Excellent: '✓',
                        Good: '•',
                        Book: 'B',
                        Inaccuracy: '?!',
                        Mistake: '?',
                        Miss: '?!',
                        Blunder: '‼',
                      }[replayGrade.grade]}
                    </span>
                  )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
  
  function renderPlay() {
    return (
      <div className="play-layout">
        <section className="board-column">
          {playMode === 'computer' ? renderPlayerCard('opponent') : (
            <div className="player-card"><div className="player-avatar bot-avatar">♟</div><div className="player-meta"><strong>Schwarz</strong><span>Lokaler Spieler</span></div><div className="player-rating"><strong>—</strong><span>Gast</span></div></div>
          )}

          {renderBoard()}

          {playMode === 'computer' ? renderPlayerCard('player') : (
            <div className="player-card"><div className="player-avatar human-avatar">♟</div><div className="player-meta"><strong>Weiß</strong><span>Lokaler Spieler</span></div><div className="player-rating"><strong>—</strong><span>Gast</span></div></div>
          )}

          {promotionChoices && (
            <div className="promotion-panel">
              <span>Wähle deine Umwandlungsfigur</span>
              <div className="promotion-options">
                {promotionChoices.map(choice => (
                  <button key={choice.promotion} onClick={() => commitMove(choice)} title={choice.promotion}>
                    {choice.promotion === 'q' ? '♕' : choice.promotion === 'r' ? '♖' : choice.promotion === 'b' ? '♗' : '♘'}
                  </button>
                ))}
                <button className="cancel-promotion" onClick={() => setPromotionChoices(null)}>Abbrechen</button>
              </div>
            </div>
          )}

          <div className="board-toolbar">
            <button onClick={() => setOrientation(value => value === 'w' ? 'b' : 'w')}><span>↻</span> Brett drehen</button>
            <button onClick={resetGame}><span>＋</span> Neue Partie</button>
            <button className="subtle-button" onClick={playMode === 'computer' ? startLocalGame : startComputerGame}>
              {playMode === 'computer' ? '2-Spieler-Modus' : 'Gegen Computer'}
            </button>
          </div>
        </section>

        <aside className="game-sidebar">
          <div className="game-status-card">
            <div className="status-topline">
              <span className="live-dot" />
              <span>{playMode === 'computer' ? 'COMPUTERPARTIE' : 'LOKALES SPIEL'}</span>
              <span className="status-spacer" />
              <span className="status-caption">{game.isGameOver() ? 'BEENDET' : isThinking ? 'DENKT …' : 'LIVE'}</span>
            </div>
            <h2>{message}</h2>
            {playMode === 'computer' && (
              <div className="rating-change-line">
                <span>{lastResult || 'Dein ChessLab-Rating'}</span>
                <strong className={lastRatingChange === null ? '' : lastRatingChange >= 0 ? 'rating-positive' : 'rating-negative'}>
                  {formatRatingChange(lastRatingChange)}
                </strong>
              </div>
            )}
          </div>

          <div className="opponent-settings card-surface">
            <div className="section-heading"><h3>Gegner</h3><span className={`engine-pill ${engineReady ? 'ready' : ''}`}><i />{engineReady ? 'Bereit' : 'Lädt'}</span></div>
            <label className="field-label" htmlFor="opponent-level">Spielstärke</label>
            <div className="elo-slider-panel">
              <div className="elo-slider-value">
                <strong>{botRating.toLocaleString('de-DE')} Elo</strong>
                <span>{botPreset.label}</span>
              </div>
              <input
                id="opponent-level"
                type="range"
                min={BOT_RATING_MIN}
                max={BOT_RATING_MAX}
                step={BOT_RATING_STEP}
                value={botRating}
                onChange={event => changeBotRating(Number(event.target.value))}
                disabled={playMode !== 'computer'}
                aria-label="Stockfish-Spielstärke in Elo"
                style={{ width: '100%', accentColor: 'var(--green-bright, #91b99a)', cursor: playMode === 'computer' ? 'pointer' : 'not-allowed' }}
              />
              <div className="elo-slider-scale"><span>100</span><span>3.000 Elo</span></div>
            </div>
            <p className="field-hint">{botPreset.description} Die Elo-Angabe ist eine ungefähre Zielstärke, keine garantierte Spielstärke.</p>
            <div className="color-selector">
              <span>Deine Farbe</span>
              <div>
                <button className={playerColor === 'w' ? 'color-choice active' : 'color-choice'} onClick={() => playerColor !== 'w' && togglePlayerColor()} disabled={playMode !== 'computer'}>Weiß</button>
                <button className={playerColor === 'b' ? 'color-choice active' : 'color-choice'} onClick={() => playerColor !== 'b' && togglePlayerColor()} disabled={playMode !== 'computer'}>Schwarz</button>
              </div>
            </div>
          </div>

          <div className="moves-card card-surface">
            <div className="section-heading"><h3>Spielverlauf</h3><span className="move-count">{history.length} Halbzüge</span></div>
            <div className="move-list">
              {history.length === 0 ? (
                <div className="empty-state"><span>♟</span><strong>Bereit für deinen Zug?</strong><small>Der Verlauf erscheint hier.</small></div>
              ) : Array.from({ length: Math.ceil(history.length / 2) }, (_, index) => (
                <div className={`move-row ${index === Math.ceil(history.length / 2) - 1 ? 'current' : ''}`} key={index}>
                  <span>{index + 1}.</span><strong>{history[index * 2]}</strong><strong>{history[index * 2 + 1] || '…'}</strong>
                </div>
              ))}
            </div>
          </div>

          <div className="rating-card card-surface">
            <div className="section-heading"><h3>Deine Wertung</h3><span className="provisional-tag">{ratingProfile.ratedGames < 10 ? 'PROVISORISCH' : 'CHESSLAB'}</span></div>
            <div className="rating-main"><strong>{ratingProfile.rating}</strong><span>Rating</span></div>
            <div className="rating-stats"><span><b>{ratingProfile.wins}</b> Siege</span><span><b>{ratingProfile.draws}</b> Remis</span><span><b>{ratingProfile.losses}</b> Niederlagen</span></div>
            <div className="rating-progress"><span style={{ width: `${Math.min(100, ratingProfile.ratedGames / 10 * 100)}%` }} /></div>
            <small>{ratingProfile.ratedGames < 10 ? `${10 - ratingProfile.ratedGames} gewertete Partien bis zur ersten Einstufung` : `${ratingProfile.ratedGames} gewertete Partien`}</small>
          </div>

          <div className="feedback-card card-surface">
            <div className="section-heading"><h3>Spielgefühl</h3><span>LOKAL</span></div>
            <button className={`setting-toggle ${soundEnabled ? 'enabled' : ''}`} onClick={() => setSoundEnabled(value => !value)}><span className="setting-symbol">♫</span><span>Sounds</span><strong>{soundEnabled ? 'An' : 'Aus'}</strong></button>
            <button className={`setting-toggle ${hapticsEnabled ? 'enabled' : ''}`} onClick={() => setHapticsEnabled(value => !value)}><span className="setting-symbol">▧</span><span>Vibration</span><strong>{hapticsEnabled ? 'An' : 'Aus'}</strong></button>
            <p className="field-hint">Vibration funktioniert nur auf Geräten und in Browsern, die sie unterstützen.</p>
          </div>
        </aside>
      </div>
    )
  }

 async function startGameAnalysis() {
    if (!engineReady) {
      setAnalysisStatus('Stockfish wird noch geladen. Bitte kurz warten.')
      return
    }
    const selectedGame = gameArchive.find(item => item.id === selectedArchiveId)
    if (!selectedGame) {
      setAnalysisMoves([])
      setAnalysisStatus('Wähle zuerst eine abgeschlossene oder importierte Partie aus dem Archiv.')
      return
    }

    const sourceGame = new Chess()
    try {
      sourceGame.loadPgn(selectedGame.pgn)
    } catch {
      setAnalysisMoves([])
      setAnalysisStatus('Diese PGN-Datei konnte nicht gelesen werden.')
      return
    }
    const sourceMoves = sourceGame.history({ verbose: true })
    if (!sourceMoves.length) {
      setAnalysisMoves([])
      setAnalysisStatus('Diese Partie enthält keine auswertbaren Züge.')
      return
    }

    setAnalysisOpening(null)
    setAnalysisStatus('Eröffnungsdatenbank wird geladen …')

    let openingClassification

    try {
      openingClassification = await classifyOpeningMoves(sourceMoves)
      setAnalysisOpening(openingClassification.opening)
    } catch (error) {
      console.error('Opening database error:', error)
      setAnalysisRunning(false)
      setAnalysisStatus('Eröffnungsdatenbank konnte nicht geladen werden.')
      return
    }

    analysisWorkerRef.current?.terminate()
    const worker = new Worker(`${import.meta.env.BASE_URL}stockfish/stockfish-19-lite-single.js`)
    analysisWorkerRef.current = worker
    setAnalysisMoves([])
    setAnalysisStatus('Stockfish analysiert jede Stellung …')

    const replay = new Chess()
    const positions: { fen: string; move?: Move }[] = [{ fen: replay.fen() }]
    for (const move of sourceMoves) {
      replay.move({ from: move.from, to: move.to, promotion: move.promotion })
      positions.push({ fen: replay.fen(), move })
    }

    const evaluations: number[] = []
    const bestMoves: string[] = []
    let positionIndex = 0
    let latestScore = 0
    let latestDepth = 0
        const finish = () => {
      const results: AnalyzedMove[] = []

      for (let i = 1; i < positions.length; i++) {
        const move = positions[i].move!
        const before = evaluations[i - 1]
        const after = evaluations[i]
        const loss = Math.max(
          0,
          move.color === 'w' ? before - after : after - before
        )

        const playedUci = `${move.from}${move.to}${move.promotion || ''}`
        const isBest = bestMoves[i - 1] === playedUci

        results.push({
          number: Math.ceil(i / 2),
          color: move.color,
          san: move.san,
          from: move.from,
          to: move.to,
          grade: openingClassification.bookPlyIndices.has(i)
            ? 'Book'
            : classifyMove(loss, isBest, before, after, move.color),
          loss: Math.round(loss),
          before,
          after,
        })
      }

      setAnalysisMoves(results)
      setAnalysisRunning(false)
      setAnalysisStatus(
        `Analyse für ${selectedGame.opponent} abgeschlossen · ${results.length} Halbzüge bewertet`
      )

      worker.terminate()
      if (analysisWorkerRef.current === worker) {
        analysisWorkerRef.current = null
      }
    }

    const analyzeNext = () => {
      if (positionIndex >= positions.length) { finish(); return }
      latestScore = 0
      latestDepth = 0
      worker.postMessage(`position fen ${positions[positionIndex].fen}`)
      worker.postMessage('go depth 13')
    }

    worker.onmessage = (event: MessageEvent) => {
      const line = String(event.data).trim()
      if (line === 'uciok') {
        worker.postMessage('setoption name Threads value 1')
        worker.postMessage('setoption name Hash value 32')
        worker.postMessage('isready')
        return
      }
      if (line === 'readyok') { analyzeNext(); return }
      if (line.startsWith('info ') && line.includes(' score ')) {
        const depthMatch = line.match(/\bdepth (\d+)/)
        const cpMatch = line.match(/\bscore cp (-?\d+)/)
        const mateMatch = line.match(/\bscore mate (-?\d+)/)
        const depth = depthMatch ? Number(depthMatch[1]) : 0
        if (depth >= latestDepth && (cpMatch || mateMatch)) {
          latestDepth = depth
          const score = cpMatch ? Number(cpMatch[1]) / 100 : (Number(mateMatch![1]) > 0 ? 1000 : -1000)
          const sideToMove = new Chess(positions[positionIndex].fen).turn()
          latestScore = sideToMove === 'w' ? score : -score
        }
        return
      }
      if (line.startsWith('bestmove ')) {
        evaluations.push(latestScore)
        bestMoves.push(line.split(/\s+/)[1] || '')
        positionIndex++
        if (positionIndex >= positions.length) finish()
        else analyzeNext()
      }
    }
    worker.onerror = () => {
      setAnalysisRunning(false)
      setAnalysisStatus('Die Analyse-Engine konnte nicht gestartet werden.')
      worker.terminate()
      if (analysisWorkerRef.current === worker) analysisWorkerRef.current = null
    }
    worker.postMessage('uci')
  }

  function importPgnFile(file?: File) {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const pgn = String(reader.result || '').trim()
      if (!pgn) { setArchiveMessage('Die ausgewählte Datei ist leer.'); return }
      try {
        const imported = new Chess()
        imported.loadPgn(pgn)
        const moves = imported.history()
        if (!moves.length) throw new Error('Keine Züge gefunden')
        const headers = imported.getHeaders()
        const result = headers.Result || (imported.isCheckmate() ? (imported.turn() === 'w' ? '0-1' : '1-0') : imported.isDraw() ? '1/2-1/2' : '*')
        const entry: ArchivedGame = {
          id: `pgn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          date: new Date().toISOString(),
          pgn: imported.pgn(),
          result,
          resultLabel: result === '1-0' ? 'Weiß gewinnt' : result === '0-1' ? 'Schwarz gewinnt' : result === '1/2-1/2' ? 'Remis' : 'Ergebnis offen',
          opponent: `${headers.White || 'Weiß'} vs. ${headers.Black || 'Schwarz'}`,
          moves: moves.length,
          source: 'PGN-Import',
        }
        setGameArchive(previous => {
          const updated = [entry, ...previous].slice(0, 200)
          try { localStorage.setItem(GAME_ARCHIVE_KEY, JSON.stringify(updated)) } catch { setArchiveMessage('Speicher voll: Import konnte nicht dauerhaft gespeichert werden.') }
          return updated
        })
        setSelectedArchiveId(entry.id)
        setAnalysisMoves([])
        setArchiveMessage('PGN erfolgreich importiert und im Archiv gespeichert.')
      } catch {
        setArchiveMessage('Ungültige oder nicht unterstützte PGN-Datei. Bitte eine Partie im PGN-Format auswählen.')
      }
    }
    reader.onerror = () => setArchiveMessage('Die Datei konnte nicht gelesen werden.')
    reader.readAsText(file)
  }

  function deleteArchivedGame(id: string) {
    setGameArchive(previous => {
      const updated = previous.filter(item => item.id !== id)
      try { localStorage.setItem(GAME_ARCHIVE_KEY, JSON.stringify(updated)) } catch { /* local storage unavailable */ }
      return updated
    })
    if (selectedArchiveId === id) {
      setSelectedArchiveId(null)
      setAnalysisMoves([])
      setAnalysisStatus('Wähle eine Partie aus dem Archiv aus.')
    }
    setArchiveMessage('Partie aus dem Archiv entfernt.')
  }


  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => setActiveTab('play')} aria-label="ChessLab Startseite">
          <span className="brand-mark">♞</span><span>CHESS<span>LAB</span></span>
        </button>
        <div className="topbar-right">
          <div className="top-rating"><span>DEIN RATING</span><strong>{ratingProfile.rating}</strong></div>
          <span className="top-divider" />
          <span className="engine-status"><i className={engineReady ? 'online' : ''} />{engineReady ? 'Engine bereit' : 'Engine lädt'}</span>
        </div>
      </header>

      <div className="main-layout">
        <aside className="sidebar">
          <div className="sidebar-label">MENÜ</div>
          <nav>{tabs.map(tab => (
            <button key={tab.id} className={`nav-item ${activeTab === tab.id ? 'active' : ''}`} onClick={() => setActiveTab(tab.id)}>
              <span className="nav-icon">{tab.icon}</span><span>{tab.label}</span>
            </button>
          ))}</nav>
          <div className="sidebar-rating"><span>CHESSLAB RATING</span><strong>{ratingProfile.rating}</strong><small>{ratingProfile.ratedGames} gewertete Partien</small></div>
          <div className="sidebar-bottom"><span className="sidebar-brand">CHESSLAB</span><p>Play. Learn. Improve.</p><small>Offline-ready · Early Access</small></div>
        </aside>

        <div className="content">
          <section className="welcome">
            <div><span className="eyebrow">YOUR PERSONAL CHESS PLATFORM</span><h1>{activeTab === 'play' ? <>Think. Play. <em>Improve.</em></> : activeTab === 'analysis' ? <>Understand <em>every move.</em></> : activeTab === 'training' ? <>Train your <em>mind.</em></> : activeTab === 'openings' ? <>Master the <em>opening.</em></> : <>Track your <em>progress.</em></>}</h1><p>Dein Schach. Deine Regeln. Dein Fortschritt.</p></div>
            <div className="welcome-badge"><span>SPIELMODUS</span><strong>{playMode === 'computer' ? 'Gegen Stockfish' : 'Freies Spiel'}</strong><small>{engineReady ? 'Lokale Engine aktiv' : 'Engine wird geladen …'}</small></div>
          </section>

          {activeTab === 'play' && renderPlay()}
          {activeTab === 'analysis' && (
            <section className="feature-page analysis-page">
              <div className="feature-icon">⌕</div><span className="eyebrow">STOCKFISH GAME REVIEW</span>
              <h2>Deine Spielanalyse</h2>
              <p>Analysiere abgeschlossene ChessLab-Partien oder importiere frühere Partien als PGN.</p>

              <div className="archive-panel card-surface">
                <div className="section-heading"><h3>Partienarchiv</h3><span>{gameArchive.length} gespeichert</span></div>
                <div className="archive-actions">
                  <label className="primary-button archive-import-button">
                    PGN importieren
                    <input type="file" accept=".pgn,text/plain,application/x-chess-pgn" onChange={event => { importPgnFile(event.target.files?.[0]); event.currentTarget.value = '' }} />
                  </label>
                  <span className="archive-storage-note">Automatisch lokal gespeichert</span>
                </div>
                <p className="analysis-status">{archiveMessage}</p>
                {gameArchive.length === 0 ? (
                  <div className="archive-empty"><strong>Noch keine Partien im Archiv</strong><span>Beende eine Partie oder importiere eine PGN-Datei. Erst dann kannst du sie hier analysieren.</span></div>
                ) : (
                  <div className="archive-list">
                    {gameArchive.map(item => (
                      <div className={`archive-row ${selectedArchiveId === item.id ? 'selected' : ''}`} key={item.id}>
                        <button className="archive-select" onClick={() => { setSelectedArchiveId(item.id); setAnalysisMoves([]); setAnalysisStatus('Partie ausgewählt. Starte die Analyse, wenn du bereit bist.') }}>
                          <span className="archive-game-main"><strong>{item.opponent}</strong><small>{new Date(item.date).toLocaleString('de-DE')} · {item.moves} Halbzüge · {item.source === 'PGN-Import' ? 'Import' : 'ChessLab'}</small></span>
                          <span className={`archive-result ${item.result === '1-0' ? 'white-win' : item.result === '0-1' ? 'black-win' : item.result === '1/2-1/2' ? 'draw' : ''}`}>{item.resultLabel}</span>
                        </button>
                        <button className="archive-delete" onClick={() => deleteArchivedGame(item.id)} aria-label="Partie löschen" title="Partie löschen">×</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="analysis-toolbar">
                <div><strong>{gameArchive.find(item => item.id === selectedArchiveId)?.moves ?? 0} Halbzüge</strong><small>{gameArchive.find(item => item.id === selectedArchiveId)?.opponent ?? 'Keine Partie ausgewählt'}</small></div>
                <button className="primary-button" onClick={startGameAnalysis} disabled={analysisRunning || !engineReady || !selectedArchiveId}>{analysisRunning ? 'Analysiere …' : 'Ausgewählte Partie analysieren'}</button>
              </div>
              <p className="analysis-status">{analysisStatus}</p>
              {analysisOpening && (
  <p className="analysis-opening">
    Erkannte Eröffnung:
    <strong> {analysisOpening.eco} · {analysisOpening.name}</strong>
  </p>
)}
              
              {replayPositions.length > 0 && (
  <div className="replay-panel card-surface">
    <div className="section-heading">
      <h3>Partie-Replay</h3>
      <span>
        Zug {replayIndex} / {replayPositions.length - 1}
      </span>
    </div>

    {renderReplayBoard()}

    <div className="replay-controls">
      <button
        onClick={() => {
          setReplayPlaying(false)
          setReplayIndex(0)
        }}
        title="Zum Anfang"
        aria-label="Zum Anfang"
      >
        ⏮
      </button>

      <button
        onClick={() => {
          setReplayPlaying(false)
          setReplayIndex(index => Math.max(0, index - 1))
        }}
        title="Vorheriger Zug"
        aria-label="Vorheriger Zug"
      >
        ◀
      </button>

      <button
        className="primary-button"
        onClick={() => {
          if (replayIndex >= replayPositions.length - 1) {
            setReplayIndex(0)
            setReplayPlaying(true)
          } else {
            setReplayPlaying(value => !value)
          }
        }}
      >
        {replayPlaying ? 'Pause' : '▶ Abspielen'}
      </button>

      <button
        onClick={() => {
          setReplayPlaying(false)
          setReplayIndex(index =>
            Math.min(replayPositions.length - 1, index + 1)
          )
        }}
        title="Nächster Zug"
        aria-label="Nächster Zug"
      >
        ▶
      </button>

      <button
        onClick={() => {
          setReplayPlaying(false)
          setReplayIndex(replayPositions.length - 1)
        }}
        title="Zum Ende"
        aria-label="Zum Ende"
      >
        ⏭
      </button>
    </div>

    <div className="replay-move-list">
      {replayPositions.slice(1).map((position, index) => {
        const move = position.move!
        const analysisMove = analysisMoves[index]

        return (
          <button
            key={`${index}-${move.san}`}
            className={`replay-move ${replayIndex === index + 1 ? 'active' : ''}`}
            onClick={() => {
              setReplayPlaying(false)
              setReplayIndex(index + 1)
            }}
          >
            <small>
              {move.color === 'w' ? `${Math.ceil((index + 1) / 2)}.` : '…'}
            </small>
            <strong>{move.san}</strong>
            {analysisMove && (
              <span className={`replay-grade-badge grade-${analysisMove.grade.toLowerCase()}`}>
                {gradeLabel(analysisMove.grade)}
              </span>
            )}
          </button>
        )
      })}
    </div>
  </div>
)}

              {analysisMoves.length > 0 && (
                <>
                  <div className="analysis-summary-grid">
                    {(['Brilliant', 'Great', 'Best', 'Excellent', 'Good', 'Book', 'Inaccuracy', 'Mistake', 'Miss', 'Blunder'] as MoveGrade[]).map(grade => {
                      const count = analysisMoves.filter(move => move.grade === grade).length
                      return <div className={`analysis-grade-tile grade-${grade.toLowerCase()}`} key={grade}><strong>{count}</strong><span>{gradeLabel(grade)}</span></div>
                    })}
                  </div>
                  <div className="analysis-moves card-surface">
                    <div className="section-heading"><h3>Zug-für-Zug-Bewertung</h3><span>{analysisMoves.length} Bewertungen</span></div>
                    {analysisMoves.map((move, index) => (
                      <div
  className="analysis-move-row"
  key={`${move.number}-${move.color}-${index}`}
  role="button"
  tabIndex={0}
  onClick={() => {
    setReplayPlaying(false)
    setReplayIndex(index + 1)
  }}
  onKeyDown={event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      setReplayPlaying(false)
      setReplayIndex(index + 1)
    }
  }}
>
                        <span className="analysis-move-number">{move.number}{move.color === 'w' ? '.' : '…'}</span>
                        <strong>{move.san}</strong>
                        <span className={`analysis-grade grade-${move.grade.toLowerCase()}`}>{gradeLabel(move.grade)}</span>
                        <small>{move.loss} cp Verlust</small>
                      </div>
                    ))}
                  </div>
                </>
              )}
              <div className="analysis-note">Die Analyse läuft lokal mit Stockfish. Die Bewertungskategorien sind eine eigene Annäherung an Chess.com; Book-, Brilliant- und Miss-Erkennung sind heuristisch und nicht identisch mit deren proprietärer Analyse.</div>
            </section>
          )}
          {activeTab === 'training' && (
            <PuzzleTrainer stats={matePuzzleStats} onStatsChange={setMatePuzzleStats} />
          )}
          {activeTab === 'openings' && (
            <section className="feature-page openings-page opening-explorer-page">
              <div className="opening-hero">
                <div><span className="eyebrow">CHESSLAB OPENING EXPLORER</span><h2>Finde deine <em>Eröffnung.</em></h2><p>Entdecke {OPENINGS.length} klassische und moderne Systeme. Jede Auswahl zeigt dir eine echte Brettstellung, die Zugfolge und den strategischen Grundplan.</p></div>
                <div className="opening-hero-count"><strong>{OPENINGS.length}</strong><span>ERÖFFNUNGEN</span><small>{OPENINGS.filter(item => item.popular).length} besonders beliebt</small></div>
              </div>
              <div className="opening-toolbar opening-toolbar-expanded">
                <input type="search" value={openingSearch} onChange={event => setOpeningSearch(event.target.value)} placeholder="Eröffnung suchen …" aria-label="Eröffnungen suchen" />
                <select value={openingFilter} onChange={event => setOpeningFilter(event.target.value)}><option value="Alle">Alle Eröffnungen</option><option value="Beliebt">Beliebteste</option><option value="Favoriten">Meine Favoriten</option><option value="Einsteiger">Einsteiger</option><option value="Mittel">Mittel</option><option value="Fortgeschritten">Fortgeschritten</option></select>
                <span>{filteredOpenings.length} von {OPENINGS.length} · {openingFavorites.length} Favoriten</span>
              </div>
              <div className="opening-library opening-library-premium">
                <div className="opening-list card-surface">
                  {filteredOpenings.length ? filteredOpenings.map(opening => (
                    <button key={opening.id} className={`opening-list-item ${selectedOpeningId === opening.id ? 'active' : ''}`} onClick={() => setSelectedOpeningId(opening.id)}>
                      <span className="opening-list-copy"><strong>{opening.name}</strong><small>{opening.eco} · {opening.level}</small>{opening.popular && <em className="opening-popular-tag">Beliebt</em>}</span><span className="opening-list-symbol">{openingFavorites.includes(opening.id) ? '★' : '›'}</span>
                    </button>
                  )) : <p className="empty-state opening-empty">Keine passende Eröffnung gefunden.</p>}
                </div>
                <article className="opening-detail card-surface">
                  <div className="opening-detail-top"><div><span className="eyebrow">{selectedOpening.eco}</span><span className="opening-style">{selectedOpening.style} · {selectedOpening.level}</span></div><button className={`favorite-button ${openingFavorites.includes(selectedOpening.id) ? 'active' : ''}`} onClick={() => toggleOpeningFavorite(selectedOpening.id)}>{openingFavorites.includes(selectedOpening.id) ? '★ Gespeichert' : '☆ Merken'}</button></div>
                  <h3>{selectedOpening.name}</h3>
                  <div className="opening-visual-layout">
                    <div className="opening-board-wrap"><OpeningPositionBoard moves={selectedOpening.moves} /><span className="opening-board-caption">Stellung nach {selectedOpening.moves.length} Halbzügen</span></div>
                    <div className="opening-visual-copy"><span className="eyebrow">TYPISCHE ZUGFOLGE</span><div className="opening-moves opening-moves-numbered">{selectedOpening.moves.map((move, index) => <span key={`${selectedOpening.id}-${index}`}><small>{index % 2 === 0 ? `${Math.floor(index / 2) + 1}.` : '…'}</small>{move}</span>)}</div><div className="opening-idea"><strong>Grundidee</strong><p>{selectedOpening.idea}</p></div></div>
                  </div>
                  <div className="opening-idea opening-plan"><strong>Typischer Plan</strong><p>{selectedOpening.plan}</p></div>
                  <p className="analysis-note">Das Diagramm zeigt eine typische Grundstellung, keine vollständige Theorievariante. Der Filter „Beliebt“ hebt häufig gespielte Systeme hervor; Zugfolgen können in echten Partien abweichen.</p>
                </article>
              </div>
            </section>
          )}
          {activeTab === 'stats' && (
            <section className="feature-page stats-page">
              <div className="feature-icon">▥</div><span className="eyebrow">DEIN FORTSCHRITT</span><h2>Dein Schach in Zahlen.</h2><p>Eine Übersicht deiner ChessLab-Wertung und aller lokal gespeicherten oder importierten Partien.</p>
              <div className="stats-overview">
                <div className="stat-tile"><span>CHESSLAB RATING</span><strong>{ratingProfile.rating}</strong><small>{ratingProfile.ratedGames < 10 ? 'Provisorische Einstufung' : 'Lokale Wertung'}</small></div>
                <div className="stat-tile"><span>GEWERTETE PARTIEN</span><strong>{ratingProfile.ratedGames}</strong><small>{ratingProfile.wins} Siege · {ratingProfile.draws} Remis · {ratingProfile.losses} Niederlagen</small></div>
                <div className="stat-tile"><span>PUNKTEQUOTE</span><strong>{ratingProfile.ratedGames ? Math.round((ratingProfile.wins + ratingProfile.draws * 0.5) / ratingProfile.ratedGames * 100) : 0}%</strong><small>Siege plus halbe Remis</small></div>
                <div className="stat-tile"><span>PARTIEN IM ARCHIV</span><strong>{gameArchive.length}</strong><small>{archiveInsights.totalMoves} Halbzüge insgesamt</small></div>
                <div className="stat-tile"><span>MATT-AUFGABEN GELÖST</span><strong>{matePuzzleStats.solved}</strong><small>Beste Serie: {matePuzzleStats.bestStreak}</small></div>
              </div>
              <div className="stats-two-column">
                <div className="rating-history-card"><div className="section-heading"><h3>Rating-Verlauf</h3><span>Letzte {ratingProfile.ratingHistory.length} Werte</span></div><div className="rating-chart">{ratingProfile.ratingHistory.map((value, index) => {
                  const min = Math.min(...ratingProfile.ratingHistory); const max = Math.max(...ratingProfile.ratingHistory)
                  const height = max === min ? 50 : 18 + ((value - min) / (max - min)) * 72
                  return <div className="rating-chart-column" key={`${index}-${value}`}><span style={{ height: `${height}%` }} title={`${value}`} /><small>{value}</small></div>
                })}</div></div>
                <div className="stats-result-card card-surface"><div className="section-heading"><h3>Archiv-Ergebnisse</h3><span>{archiveInsights.white + archiveInsights.black + archiveInsights.draws} Partien</span></div>
                  <div className="result-stat-row"><span>Weiß gewinnt</span><strong>{archiveInsights.white}</strong></div><div className="result-stat-row"><span>Schwarz gewinnt</span><strong>{archiveInsights.black}</strong></div><div className="result-stat-row"><span>Remis</span><strong>{archiveInsights.draws}</strong></div>
                  <div className="result-bar"><span style={{ width: `${gameArchive.length ? archiveInsights.white / gameArchive.length * 100 : 0}%` }} /><span style={{ width: `${gameArchive.length ? archiveInsights.draws / gameArchive.length * 100 : 0}%` }} /><span style={{ width: `${gameArchive.length ? archiveInsights.black / gameArchive.length * 100 : 0}%` }} /></div>
                </div>
              </div>
              <div className="stats-result-card card-surface"><div className="section-heading"><h3>Deine Eröffnungen</h3><span>Aus archivierten PGNs erkannt</span></div>
                {topOpening ? <><div className="top-opening-stat"><strong>{topOpening[0]}</strong><span>{topOpening[1]} {topOpening[1] === 1 ? 'Partie' : 'Partien'}</span></div>{openingEntries.map(([name,count]) => <div className="opening-stat-row" key={name}><span>{name}</span><strong>{count}</strong></div>)}</> : <p className="empty-state">Sobald Partien in deinem Archiv liegen, zeigen wir hier deine meistgespielten Eröffnungen.</p>}
              </div>
              <div className="analysis-note">Hinweis: Archiv-Ergebnisse zeigen die im PGN gespeicherten Ergebnisse aus Sicht von Weiß und Schwarz. Deine persönliche Wertung wird separat nur aus gewerteten Computerpartien berechnet. Alle Daten bleiben lokal auf diesem Gerät.</div>
            </section>
          )}
        </div>
      </div>
      <footer>CHESSLAB <span>•</span> BUILT FOR CHESS LOVERS <span>•</span> YOUR GAME, YOUR GROWTH</footer>
    </main>
  )
}

export default App
