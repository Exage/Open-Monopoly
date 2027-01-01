import { cellRule, isValidCellConfig, type CellConfig, type CellRules } from './cells.js'
import { isValidAmount } from './economy.js'
import { collectUniqueIds, isValidId } from './ids.js'

export type CellId = string
export type GroupId = string

export type Rent =
  | number
  | {
      readonly kind: 'level'
      readonly amounts: readonly number[]
      readonly fullSetRent: number
      readonly buildCost: number
    }
  | { readonly kind: 'ownership-count'; readonly amounts: readonly number[] }
  | { readonly kind: 'roll'; readonly multiplier: number }

export type Cell =
  | { readonly id: CellId; readonly type: 'start'; readonly config?: CellConfig }
  | { readonly id: CellId; readonly type: 'empty' }
  | { readonly id: CellId; readonly type: string; readonly config?: CellConfig }
  | {
      readonly id: CellId
      readonly type: 'property'
      readonly groupId: GroupId
      readonly price: number
      readonly rent: Rent
    }
  | {
      readonly id: CellId
      readonly type: 'transfer'
      readonly targetId: CellId
      readonly resolveLanding: boolean
    }

export type Board = readonly Cell[]

export function isProperty(cell: Cell | undefined): cell is Extract<Cell, { type: 'property' }> {
  return cell?.type === 'property'
}

export function isTransfer(cell: Cell): cell is Extract<Cell, { type: 'transfer' }> {
  return cell.type === 'transfer'
}

export type RollDirection = 'forward' | 'backward'

export type Movement = {
  readonly direction: RollDirection | 'direct'
  readonly from: CellId
  readonly passed: readonly CellId[]
  readonly to: CellId
}

function isValidRent(rent: Rent, groupSize: number): boolean {
  if (typeof rent === 'number') {
    return isValidAmount(rent)
  }
  if (!rent || Object.getPrototypeOf(rent) !== Object.prototype) {
    return false
  }
  const keys = Object.keys(rent).length
  switch (rent.kind) {
    case 'roll':
      return keys === 2 && isValidAmount(rent.multiplier) && isValidAmount(12 * rent.multiplier)
    case 'level':
    case 'ownership-count':
      if (!Array.isArray(rent.amounts)) {
        return false
      }
      for (const amount of rent.amounts) {
        if (!isValidAmount(amount)) {
          return false
        }
      }
      if (rent.kind === 'ownership-count') {
        return keys === 2 && rent.amounts.length === groupSize
      }
      return (
        keys === 4 &&
        rent.amounts.length >= 2 &&
        isValidAmount(rent.fullSetRent) &&
        isValidAmount(rent.buildCost) &&
        rent.buildCost > 0
      )
    default:
      return false
  }
}

function copyRent(rent: Rent): Rent {
  if (typeof rent === 'number') {
    return rent
  }
  const { kind } = rent
  switch (kind) {
    case 'roll':
      return { kind, multiplier: rent.multiplier }
    case 'ownership-count':
      return { kind, amounts: [...rent.amounts] }
    case 'level':
      return {
        kind,
        amounts: [...rent.amounts],
        fullSetRent: rent.fullSetRent,
        buildCost: rent.buildCost,
      }
  }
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
  cells?: CellRules
): { startId: CellId; propertyIds: CellId[] } | { field: 'board' | 'groups' } {
  if (!Array.isArray(board) || board.length === 0) {
    return { field: 'board' }
  }
  const ids = board.map((cell) => cell?.id)
  const cellIds = collectUniqueIds(ids)
  if (!cellIds) {
    return { field: 'board' }
  }
  const groupIds = collectUniqueIds(groups)
  if (!groupIds) {
    return { field: 'groups' }
  }

  let startId: CellId | undefined
  const propertyIds: CellId[] = []
  const groupSizes = new Map<GroupId, number>()
  const automaticTransfers = new Map<CellId, CellId>()
  for (const cell of board) {
    if (!isValidId(cell.type)) {
      return { field: 'board' }
    }
    if (!isProperty(cell) && ('groupId' in cell || 'price' in cell || 'rent' in cell)) {
      return { field: 'board' }
    }
    if (!isTransfer(cell) && ('targetId' in cell || 'resolveLanding' in cell)) {
      return { field: 'board' }
    }
    if (isProperty(cell)) {
      if ('config' in cell || !groupIds.has(cell.groupId) || !isValidAmount(cell.price)) {
        return { field: 'board' }
      }
      groupSizes.set(cell.groupId, (groupSizes.get(cell.groupId) ?? 0) + 1)
      propertyIds.push(cell.id)
    } else if (isTransfer(cell)) {
      if (
        'config' in cell ||
        !cellIds.has(cell.targetId) ||
        cell.targetId === cell.id ||
        typeof cell.resolveLanding !== 'boolean'
      ) {
        return { field: 'board' }
      }
      if (cell.resolveLanding) {
        automaticTransfers.set(cell.id, cell.targetId)
      }
    } else if (cell.type === 'empty') {
      if ('config' in cell) {
        return { field: 'board' }
      }
    } else {
      const rule = cellRule(cells, cell.type)
      if (cell.type === 'start') {
        if (startId !== undefined) {
          return { field: 'board' }
        }
        startId = cell.id
      } else if (!rule) {
        return { field: 'board' }
      }
      if (!isValidCellConfig(cell.config, rule, (id) => id !== cell.id && cellIds.has(id))) {
        return { field: 'board' }
      }
    }
  }
  if (startId === undefined || hasTransferCycle(automaticTransfers)) {
    return { field: 'board' }
  }
  if (groupSizes.size !== groupIds.size) {
    return { field: 'groups' }
  }
  for (const cell of board) {
    if (isProperty(cell) && !isValidRent(cell.rent, groupSizes.get(cell.groupId) ?? 0)) {
      return { field: 'board' }
    }
  }
  return { startId, propertyIds }
}

export function copyCell(cell: Cell): Cell {
  const { id, type } = cell
  if (isProperty(cell)) {
    return {
      id,
      type: cell.type,
      groupId: cell.groupId,
      price: cell.price,
      rent: copyRent(cell.rent),
    }
  }
  if (isTransfer(cell)) {
    return { id, type: cell.type, targetId: cell.targetId, resolveLanding: cell.resolveLanding }
  }
  if (!('config' in cell) || cell.config === undefined) {
    return { id, type }
  }
  return { id, type, config: structuredClone(cell.config) }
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
): Movement {
  const stride = direction === 'forward' ? 1 : -1
  const passed: CellId[] = []
  for (let step = 1; step < steps; step++) {
    passed.push(cellAt(board, fromIndex + stride * step).id)
  }
  const landing = cellAt(board, fromIndex + stride * steps)
  return { direction, from: board[fromIndex].id, passed, to: landing.id }
}

export function traceDirectMovement(from: CellId, to: CellId): Movement {
  return { direction: 'direct', from, passed: [], to }
}
