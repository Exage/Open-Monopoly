import { isValidCellConfig, type CellConfig, type CellRule } from './cells.js'
import { isValidAmount } from './economy.js'
import { collectUniqueIds } from './ids.js'

export type CellId = string
export type GroupId = string

export type Cell =
  | { readonly id: CellId; readonly type: 'start'; readonly config?: CellConfig }
  | { readonly id: CellId; readonly type: 'empty' }
  | {
      readonly id: CellId
      readonly type: 'property'
      readonly groupId: GroupId
      readonly price: number
      readonly rent: number
    }
  | {
      readonly id: CellId
      readonly type: 'transfer'
      readonly targetId: CellId
      readonly resolveLanding: boolean
    }

export type Board = readonly Cell[]

export type RollDirection = 'forward' | 'backward'

export type Movement = {
  readonly direction: RollDirection | 'direct'
  readonly from: CellId
  readonly passed: readonly CellId[]
  readonly to: CellId
}

export type Route = {
  readonly moves: readonly Movement[]
  readonly landing: Cell | null
}

function hasTransferCycle(links: ReadonlyMap<CellId, CellId>): boolean {
  const resolved = new Set<CellId>()
  for (const origin of links.keys()) {
    const path = new Set<CellId>()
    let current: CellId | undefined = origin
    while (current !== undefined && !resolved.has(current)) {
      if (path.has(current)) {
        return true
      }
      path.add(current)
      current = links.get(current)
    }
    for (const id of path) {
      resolved.add(id)
    }
  }
  return false
}

export function validateBoard(
  board: Board,
  groups: readonly GroupId[] = [],
  startRule?: CellRule
): { startId: CellId; propertyIds: CellId[] } | { field: 'board' | 'groups' } {
  if (!Array.isArray(board) || board.length === 0) {
    return { field: 'board' }
  }
  const cellIds = collectUniqueIds(board.map((cell) => cell?.id))
  if (!cellIds) {
    return { field: 'board' }
  }
  const groupIds = collectUniqueIds(groups)
  if (!groupIds) {
    return { field: 'groups' }
  }

  let startId: CellId | undefined
  const propertyIds: CellId[] = []
  const usedGroups = new Set<GroupId>()
  const automaticTransfers = new Map<CellId, CellId>()
  for (const cell of board) {
    if (cell.type !== 'start' && 'config' in cell) {
      return { field: 'board' }
    }
    if (cell.type !== 'property' && ('groupId' in cell || 'price' in cell || 'rent' in cell)) {
      return { field: 'board' }
    }
    if (cell.type !== 'transfer' && ('targetId' in cell || 'resolveLanding' in cell)) {
      return { field: 'board' }
    }
    switch (cell.type) {
      case 'start':
        if (startId !== undefined || !isValidCellConfig(cell.config, startRule)) {
          return { field: 'board' }
        }
        startId = cell.id
        break
      case 'empty':
        break
      case 'property':
        if (
          !groupIds.has(cell.groupId) ||
          !isValidAmount(cell.price) ||
          !isValidAmount(cell.rent)
        ) {
          return { field: 'board' }
        }
        usedGroups.add(cell.groupId)
        propertyIds.push(cell.id)
        break
      case 'transfer':
        if (
          !cellIds.has(cell.targetId) ||
          cell.targetId === cell.id ||
          typeof cell.resolveLanding !== 'boolean'
        ) {
          return { field: 'board' }
        }
        if (cell.resolveLanding) {
          automaticTransfers.set(cell.id, cell.targetId)
        }
        break
      default:
        return { field: 'board' }
    }
  }
  if (startId === undefined || hasTransferCycle(automaticTransfers)) {
    return { field: 'board' }
  }
  if (usedGroups.size !== groupIds.size) {
    return { field: 'groups' }
  }
  return { startId, propertyIds }
}

export function copyCell(cell: Cell): Cell {
  const { id, type } = cell
  switch (type) {
    case 'property':
      return { id, type, groupId: cell.groupId, price: cell.price, rent: cell.rent }
    case 'transfer':
      return { id, type, targetId: cell.targetId, resolveLanding: cell.resolveLanding }
    case 'start':
      return cell.config === undefined ? { id, type } : { id, type, config: { ...cell.config } }
    case 'empty':
      return { id, type }
  }
}

function cellAt(board: Board, index: number): Cell {
  const offset = index % board.length
  return board[offset < 0 ? offset + board.length : offset]
}

export function traceMovement(
  board: Board,
  fromIndex: number,
  steps: number,
  direction: RollDirection = 'forward'
): Route | null {
  const stride = direction === 'forward' ? 1 : -1
  const passed: CellId[] = []
  for (let step = 1; step < steps; step++) {
    passed.push(cellAt(board, fromIndex + stride * step).id)
  }
  const landing = cellAt(board, fromIndex + stride * steps)
  const moves: Movement[] = [{ direction, from: board[fromIndex].id, passed, to: landing.id }]
  return resolveTransfers(board, moves, landing)
}

export function traceDirectMovement(
  board: Board,
  from: CellId,
  target: Cell,
  resolveLanding: boolean
): Route | null {
  const moves: Movement[] = [{ direction: 'direct', from, passed: [], to: target.id }]
  return resolveLanding ? resolveTransfers(board, moves, target) : { moves, landing: null }
}

function resolveTransfers(board: Board, moves: Movement[], landing: Cell): Route | null {
  if (landing.type !== 'transfer') {
    return { moves, landing }
  }

  const byId = new Map(board.map((cell) => [cell.id, cell]))
  const triggered = new Set<CellId>()
  while (landing.type === 'transfer') {
    const { id, targetId, resolveLanding } = landing
    const target = byId.get(targetId)
    if (!target || triggered.has(id) || targetId === id || typeof resolveLanding !== 'boolean') {
      return null
    }
    triggered.add(id)
    moves.push({ direction: 'direct', from: id, passed: [], to: target.id })
    if (!resolveLanding) {
      return { moves, landing: null }
    }
    landing = target
  }
  return { moves, landing }
}
