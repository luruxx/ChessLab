
import { Chess, type Move } from 'chess.js'

export type OpeningInfo = {
  eco: string
  name: string
}

export type OpeningClassification = {
  bookPlyIndices: Set<number>
  opening: OpeningInfo | null
}

type OpeningEntry = OpeningInfo & {
  depth: number
}

type OpeningBook = {
  bookPositions: Set<string>
  namedPositions: Map<string, OpeningEntry>
}

let openingBookPromise: Promise<OpeningBook> | null = null

function positionKey(chess: Chess): string {
  // Ignore move counters, but retain board, side to move,
  // castling rights and en-passant information.
  return chess.fen().split(' ').slice(0, 4).join(' ')
}

async function loadOpeningBook(): Promise<OpeningBook> {
  if (!openingBookPromise) {
    openingBookPromise = (async () => {
      const files = ['a', 'b', 'c', 'd', 'e']

      const responses = await Promise.all(
        files.map(file =>
          fetch(`${import.meta.env.BASE_URL}openings/${file}.tsv`)
        )
      )

      if (responses.some(response => !response.ok)) {
        throw new Error('Opening database could not be loaded.')
      }

      const contents = await Promise.all(
        responses.map(response => response.text())
      )

      const bookPositions = new Set<string>()
      const namedPositions = new Map<string, OpeningEntry>()

      for (const content of contents) {
        const lines = content.split(/\r?\n/)

        for (const line of lines.slice(1)) {
          if (!line.trim()) continue

          const [eco, name, pgn] = line.split('\t')
          if (!eco || !name || !pgn) continue

          try {
            const openingGame = new Chess()
            openingGame.loadPgn(pgn)

            const openingMoves = openingGame.history({ verbose: true })

            if (!openingMoves.length) continue

            const replay = new Chess()

            for (const move of openingMoves) {
              replay.move({
                from: move.from,
                to: move.to,
                promotion: move.promotion,
              })

              bookPositions.add(positionKey(replay))
            }

            // Store the opening name at the end of its full line.
            // This avoids assigning a specific opening name too early.
            const finalKey = positionKey(replay)
            const existing = namedPositions.get(finalKey)

            if (!existing || openingMoves.length > existing.depth) {
              namedPositions.set(finalKey, {
                eco,
                name,
                depth: openingMoves.length,
              })
            }
          } catch {
            // Skip invalid database entries.
          }
        }
      }

      return { bookPositions, namedPositions }
    })().catch(error => {
      openingBookPromise = null
      throw error
    })
  }

  return openingBookPromise
}

export async function classifyOpeningMoves(
  moves: Move[]
): Promise<OpeningClassification> {
  const { bookPositions, namedPositions } = await loadOpeningBook()

  const game = new Chess()
  const bookPlyIndices = new Set<number>()
  let opening: OpeningInfo | null = null

  let stillInBook = true

  for (let index = 0; index < moves.length; index++) {
    if (!stillInBook) break

    const move = moves[index]

    game.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion,
    })

    const key = positionKey(game)

    // The first position outside the database ends the Book phase.
    if (!bookPositions.has(key)) {
      stillInBook = false
      break
    }

    bookPlyIndices.add(index + 1)

    // Update the opening name whenever a complete named line is reached.
    const namedOpening = namedPositions.get(key)

    if (namedOpening) {
      opening = {
        eco: namedOpening.eco,
        name: namedOpening.name,
      }
    }
  }

  return {
    bookPlyIndices,
    opening,
  }
}
