import { v4 as uuidv4 } from "uuid"
import type { StrategyConfig, PseudoPosition, MainStrategyType, AdjustmentType } from "./types"

export interface StrategyResult {
  relationKey?: string
  id: string
  name: string
  mainType: MainStrategyType
  adjustments: AdjustmentType[]
  config: StrategyConfig
  isActive: boolean
  validation_state: "valid" | "invalid" | "pending"
  last_positions: PseudoPosition[]
  avg_profit_factor: number
  should_open_position: boolean
  volume_factor: number
  stats: {
    last_8_avg: number
    last_20_avg: number
    last_50_avg: number
    positions_per_day: number
    drawdown_hours: number
    total_trades: number
    win_rate: number
  }
}

export interface StrategyType {
  id: string
  name: string
  description: string
  config: StrategyConfig
}

export class StrategyEngine {
  private strategies: Map<string, StrategyResult> = new Map()
  private pseudoPositions: Map<string, PseudoPosition[]> = new Map()

  calculateBaseStrategy(
    pseudoPositions: PseudoPosition[],
    config: StrategyConfig,
    applyAdjustments = true,
  ): StrategyResult {
    if (pseudoPositions.some(p => p.status !== "closed")) pseudoPositions = pseudoPositions.filter(p => p.status === "closed")
    const lastPositions = pseudoPositions.slice(-config.last_positions_count)
    const avgProfitFactor = this.calculateAverageProfitFactor(lastPositions)

    const isValid = lastPositions.length === config.last_positions_count && avgProfitFactor > 1

    let adjustedVolumeFactor = config.volume_factor
    const appliedAdjustments: AdjustmentType[] = []

    if (applyAdjustments && config.adjustments) {
      if (config.adjustments.block?.enabled) {
        adjustedVolumeFactor = this.applyBlockAdjustment(
          pseudoPositions,
          config,
          config.adjustments.block.blockSize,
          config.adjustments.block.adjustmentRatio,
        )
        appliedAdjustments.push("block")
      }

      if (config.adjustments.dca?.enabled) {
        adjustedVolumeFactor = this.applyDCAdjustment(
          lastPositions,
          adjustedVolumeFactor,
          config.adjustments.dca.levels,
        )
        appliedAdjustments.push("dca")
      }
    }

    return {
      id: uuidv4(),
      name: `Base Strategy (Last ${config.last_positions_count})${this.getAdjustmentSuffix(appliedAdjustments)}`,
      mainType: "base",
      adjustments: appliedAdjustments,
      config,
      isActive: false,
      validation_state: isValid ? "valid" : "invalid",
      last_positions: lastPositions,
      avg_profit_factor: avgProfitFactor,
      should_open_position: isValid,
      volume_factor: adjustedVolumeFactor,
      stats: this.calculateStrategyStats(pseudoPositions, config),
    }
  }

  calculateMainStrategy(
    pseudoPositions: PseudoPosition[],
    config: StrategyConfig,
    applyAdjustments = true,
  ): StrategyResult {
    if (pseudoPositions.some(p => p.status !== "closed")) pseudoPositions = pseudoPositions.filter(p => p.status === "closed")
    const mainPositions = pseudoPositions.slice(-config.main_positions_count)

    const positivePositions = mainPositions.filter((p) => this.signed(p) > 0)
    const negativePositions = mainPositions.filter((p) => this.signed(p) <= 0)

    const positiveAvg = positivePositions.length > 0 ? this.calculateAverageProfitFactor(positivePositions) : 0
    const negativeAvg = negativePositions.length > 0 ? this.calculateAverageProfitFactor(negativePositions) : 0

    const overallAvg = this.calculateAverageProfitFactor(mainPositions)
    const isValid = mainPositions.length === config.main_positions_count && overallAvg > 1

    let adjustedVolumeFactor = config.volume_factor
    const appliedAdjustments: AdjustmentType[] = []

    if (applyAdjustments && config.adjustments) {
      if (config.adjustments.block?.enabled) {
        adjustedVolumeFactor = this.applyBlockAdjustment(
          pseudoPositions,
          config,
          config.adjustments.block.blockSize,
          config.adjustments.block.adjustmentRatio,
        )
        appliedAdjustments.push("block")
      }

      if (config.adjustments.dca?.enabled) {
        adjustedVolumeFactor = this.applyDCAdjustment(
          mainPositions,
          adjustedVolumeFactor,
          config.adjustments.dca.levels,
        )
        appliedAdjustments.push("dca")
      }
    }

    return {
      id: uuidv4(),
      name: `Main Strategy (${config.main_positions_count} positions)${this.getAdjustmentSuffix(appliedAdjustments)}`,
      mainType: "main",
      adjustments: appliedAdjustments,
      config,
      isActive: false,
      validation_state: isValid ? "valid" : "invalid",
      last_positions: mainPositions,
      avg_profit_factor: overallAvg,
      should_open_position: isValid,
      volume_factor: adjustedVolumeFactor,
      stats: this.calculateStrategyStats(pseudoPositions, config),
    }
  }

  private calculateRealStrategyInternal(
    pseudoPositions: PseudoPosition[],
    config: StrategyConfig,
    positionCount: number,
    applyAdjustments = true,
  ): StrategyResult {
    if (pseudoPositions.some(p => p.status !== "closed")) pseudoPositions = pseudoPositions.filter(p => p.status === "closed")
    const lastPositions = pseudoPositions.slice(-positionCount)
    const avgProfitFactor = this.calculateAverageProfitFactor(lastPositions)

    const last15 = pseudoPositions.slice(-15)
    const last25 = pseudoPositions.slice(-25)

    const avg15 = this.calculateAverageProfitFactor(last15)
    const avg25 = this.calculateAverageProfitFactor(last25)

    const isValid = (last15.length === 15 && avg15 > 1 || last25.length === 25 && avg25 > 1) && avgProfitFactor > 1

    let adjustedVolumeFactor = config.volume_factor
    const appliedAdjustments: AdjustmentType[] = []

    if (applyAdjustments && config.adjustments) {
      if (config.adjustments.block?.enabled) {
        adjustedVolumeFactor = this.applyBlockAdjustment(
          pseudoPositions,
          config,
          config.adjustments.block.blockSize,
          config.adjustments.block.adjustmentRatio,
        )
        appliedAdjustments.push("block")
      }

      if (config.adjustments.dca?.enabled) {
        adjustedVolumeFactor = this.applyDCAdjustment(
          lastPositions,
          adjustedVolumeFactor,
          config.adjustments.dca.levels,
        )
        appliedAdjustments.push("dca")
      }
    }

    return {
      id: uuidv4(),
      name: `Real Strategy (${positionCount} positions)${this.getAdjustmentSuffix(appliedAdjustments)}`,
      mainType: "real",
      adjustments: appliedAdjustments,
      config: { ...config, last_positions_count: positionCount },
      isActive: false,
      validation_state: isValid ? "valid" : "invalid",
      last_positions: lastPositions,
      avg_profit_factor: avgProfitFactor,
      should_open_position: isValid,
      volume_factor: adjustedVolumeFactor,
      stats: this.calculateStrategyStats(pseudoPositions, config),
    }
  }

  private applyBlockAdjustment(
    pseudoPositions: PseudoPosition[],
    config: StrategyConfig,
    blockSize: number,
    blockAdjustmentRatio = 1,
  ): number {
    // Evaluate only this count's completed blocks on the caller's own tape.
    // A prior call for another count or symbol must never affect the size.
    if (!Number.isSafeInteger(blockSize) || blockSize < 1) return config.volume_factor
    const end = pseudoPositions.length - pseudoPositions.length % blockSize
    if (end < 2 * blockSize) return config.volume_factor
    const current = pseudoPositions.slice(end - blockSize, end)
    const previous = pseudoPositions.slice(end - 2 * blockSize, end - blockSize)
    const supported = this.calculateAverageProfitFactor(previous) > 1 &&
      this.calculateAverageProfitFactor(current) > 1
    return config.volume_factor * (supported ? 1 + Math.max(0, blockAdjustmentRatio) : 1)
  }

  private applyDCAdjustment(positions: PseudoPosition[], currentVolumeFactor: number, dcaLevels: number): number {
    if (!Number.isSafeInteger(dcaLevels) || dcaLevels < 1) return currentVolumeFactor
    // Reduce exposure through a losing sequence, never compound losses.
    let losses = 0
    for (let i = positions.length - 1; i >= 0 && losses < dcaLevels; i--) {
      if (this.signed(positions[i]) >= 0) break
      losses++
    }
    return currentVolumeFactor / (1 + losses / dcaLevels)
  }

  private getAdjustmentSuffix(adjustments: AdjustmentType[]): string {
    if (adjustments.length === 0) return ""
    return ` + ${adjustments.map((adj) => adj.toUpperCase()).join(" + ")}`
  }

  generateAllStrategies(
    pseudoPositions: PseudoPosition[],
    blockAdjustmentRatio = 1,
    blockAutoDisableEnabled = true,
    blockAutoDisableComparisonWindow = 50,
  ): StrategyResult[] {
    return Array.from(this.iterateStrategies(pseudoPositions, blockAdjustmentRatio))
  }

  // This method is for synthetic API previews only. Production iterators
  // have no result limit and can release each configuration after use.
  demoStrategies(positions: PseudoPosition[]): StrategyResult[] {
    const preview: StrategyResult[] = []
    for (const row of this.iterateStrategies(positions, 1, true)) {
      preview.push(row)
      if (preview.length === 150) break
    }
    return preview
  }

  // Never pool outcomes from different symbols, directions or indications. Index once
  // so a history from a different bracket cannot qualify an unseen set.
  *iterateStrategies(input: PseudoPosition[], blockAdjustmentRatio = 1, demo = false): Generator<StrategyResult> {
    const relations = new Map<string, PseudoPosition[]>()
    for (const p of input) {
      if (p.status !== "closed") continue
      const x = p as PseudoPosition & { side?: string; direction?: string; indication_config_id?: string }
      const relation = demo ? "demo" : JSON.stringify([p.connection_id, p.symbol, x.side ?? x.direction,
        p.indication_type, p.indication_range, p.indication_interval, p.indication_timeout, x.indication_config_id])
      const rows = relations.get(relation) ?? []
      rows.push(p)
      relations.set(relation, rows)
    }
    if (!relations.size) relations.set("empty", [])
    for (const [relation, rows] of relations) {
      for (const result of this.evaluateRelation(rows, blockAdjustmentRatio, demo)) {
        result.relationKey = relation
        yield result
      }
    }
  }

  private *evaluateRelation(input: PseudoPosition[], blockAdjustmentRatio: number, demo: boolean): Generator<StrategyResult> {
    const key = (x: StrategyConfig | PseudoPosition) => [
      x.takeprofit_factor, Math.round(x.stoploss_ratio * 1e8),
      ...(x.trailing_enabled ? [Math.round((x.trail_start ?? 0) * 1e8),
        Math.round((x.trail_stop ?? 0) * 1e8)] : []),
    ].join("/")
    const configs = new Map(this.generateBaseConfigurations().map(c => [key(c), c] as const))
    const histories = new Map<string, PseudoPosition[]>()
    const seen = new Set<string>()
    const closed: PseudoPosition[] = []
    for (const p of input) {
      if (p.status !== "closed" || seen.has(p.id)) continue
      seen.add(p.id)
      if (demo) { closed.push(p); continue }
      const k = key(p)
      if (!configs.has(k)) configs.set(k, {
        takeprofit_factor: p.takeprofit_factor, stoploss_ratio: p.stoploss_ratio,
        trailing_enabled: p.trailing_enabled, trail_start: p.trail_start, trail_stop: p.trail_stop,
        last_positions_count: 8, main_positions_count: 3, volume_factor: 1,
      })
      const rows = histories.get(k) ?? []
      rows.push(p)
      histories.set(k, rows)
    }
    for (const [k, config] of configs) {
      const pseudoPositions = demo ? closed : histories.get(k) ?? []
      const strategies: StrategyResult[] = []
      strategies.push(this.calculateBaseStrategy(pseudoPositions, config, false))
      strategies.push(this.calculateMainStrategy(pseudoPositions, config, false))
      ;[2, 4].forEach((count) => {
        strategies.push(this.calculateRealStrategyInternal(pseudoPositions, config, count, false))
      })
      ;[2, 4].forEach((blockSize) => {
        const configWithBlock: StrategyConfig = {
          ...config,
          adjustments: {
            block: {
              enabled: true,
              blockSize,
              adjustmentRatio: blockAdjustmentRatio,
            },
          },
        }
        strategies.push(this.calculateBaseStrategy(pseudoPositions, configWithBlock, true))
        strategies.push(this.calculateMainStrategy(pseudoPositions, configWithBlock, true))
      })
      ;[3, 5].forEach((levels) => {
        const configWithDCA: StrategyConfig = {
          ...config,
          adjustments: {
            dca: {
              enabled: true,
              levels,
            },
          },
        }
        strategies.push(this.calculateBaseStrategy(pseudoPositions, configWithDCA, true))
        strategies.push(this.calculateMainStrategy(pseudoPositions, configWithDCA, true))
      })

      const configWithBoth: StrategyConfig = {
        ...config,
        adjustments: {
          block: {
            enabled: true,
            blockSize: 2,
            adjustmentRatio: blockAdjustmentRatio,
          },
          dca: {
            enabled: true,
            levels: 3,
          },
        },
      }
      strategies.push(this.calculateBaseStrategy(pseudoPositions, configWithBoth, true))
      yield* strategies
    }
  }

  private signed(position: PseudoPosition): number {
    const row = position as PseudoPosition & { signedResultR?: number; costNormalizedReturn?: number }
    return row.signedResultR ?? row.costNormalizedReturn ?? row.profit_factor
  }

  private calculateAverageProfitFactor(positions: PseudoPosition[]): number {
    let gain = 0, loss = 0
    for (const p of positions) {
      const net = this.signed(p)
      if (!Number.isFinite(net)) return 0
      if (net > 0) gain += net
      else loss -= net
    }
    return loss ? gain / loss : gain ? Infinity : 0
  }

  private calculateStrategyStats(positions: PseudoPosition[], config: StrategyConfig) {
    const last8 = positions.slice(-8)
    const last20 = positions.slice(-20)
    const last50 = positions.slice(-50)

    const winningPositions = positions.filter((p) => this.signed(p) > 0)
    const winRate = positions.length > 0 ? winningPositions.length / positions.length : 0

    const drawdownHours = this.calculateDrawdownHours(positions)

    return {
      last_8_avg: this.calculateAverageProfitFactor(last8),
      last_20_avg: this.calculateAverageProfitFactor(last20),
      last_50_avg: this.calculateAverageProfitFactor(last50),
      positions_per_day: this.calculatePositionsPerDay(positions),
      drawdown_hours: drawdownHours,
      total_trades: positions.length,
      win_rate: winRate,
    }
  }

  private calculatePositionsPerDay(positions: PseudoPosition[]): number {
    if (positions.length < 2) return 0

    const firstDate = new Date(positions[0].created_at)
    const lastDate = new Date(positions[positions.length - 1].created_at)
    const daysDiff = (lastDate.getTime() - firstDate.getTime()) / (1000 * 60 * 60 * 24)

    return daysDiff > 0 ? positions.length / daysDiff : 0
  }

  private calculateDrawdownHours(positions: PseudoPosition[]): number {
    let maxProfit = 0
    let drawdownHours = 0
    let currentDrawdownStart: Date | null = null

    positions.forEach((position) => {
      if (this.signed(position) > maxProfit) {
        maxProfit = this.signed(position)
        if (currentDrawdownStart) {
          const drawdownEnd = new Date(position.updated_at)
          drawdownHours += (drawdownEnd.getTime() - currentDrawdownStart.getTime()) / (1000 * 60 * 60)
          currentDrawdownStart = null
        }
      } else if (this.signed(position) <= maxProfit && !currentDrawdownStart) {
        currentDrawdownStart = new Date(position.updated_at)
      }
    })

    return drawdownHours
  }

  validateStrategyForTrading(strategy: StrategyResult): boolean {
    return strategy.validation_state === "valid" && strategy.should_open_position && strategy.avg_profit_factor > 1
  }

  private generateBaseConfigurations(): StrategyConfig[] {
    const configs: StrategyConfig[] = []

    for (let tp = 2; tp <= 22; tp++) {
      for (let tick = 2; tick <= 22; tick++) {
        const sl = tick / 10
        configs.push({
          takeprofit_factor: tp,
          stoploss_ratio: sl,
          trailing_enabled: false,
          last_positions_count: 8,
          main_positions_count: 3,
          volume_factor: 1,
        })
        ;[0.3, 0.6, 1.0].forEach((trailStart) => {
          ;[0.1, 0.2, 0.3].forEach((trailStop) => {
            configs.push({
              takeprofit_factor: tp,
              stoploss_ratio: sl,
              trailing_enabled: true,
              trail_start: trailStart,
              trail_stop: trailStop,
              last_positions_count: 8,
              main_positions_count: 3,
              volume_factor: 1,
            })
          })
        })
      }
    }

    return configs
  }
}
