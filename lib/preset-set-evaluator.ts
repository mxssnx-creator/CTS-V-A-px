/**
 * Preset Set Evaluator - Redis-native
 * Hourly re-evaluation of active Sets to auto-disable underperformers
 */

import { initRedis, getRedisClient, getSettings, setSettings } from "@/lib/redis-db"

interface SetEvaluationMetrics {
  setId: string
  symbolStats: Map<string, {
    totalPositions: number
    lastNPositions: number
    avgProfitFactor: number
    recentAvgProfitFactor: number
    shouldDisable: boolean
  }>
  overallProfitFactor: number
  shouldDisableSet: boolean
}

export class PresetSetEvaluator {
  private evaluationInterval: NodeJS.Timeout | null = null
  private evaluating = false
  private isRunning = false

  start() {
    if (this.isRunning) return
    console.log("[v0] Starting hourly Set re-evaluation")
    this.isRunning = true
    this.evaluateAllSets()
    this.evaluationInterval = setInterval(() => { this.evaluateAllSets() }, 60 * 60 * 1000)
  }

  stop() {
    if (this.evaluationInterval) {
      clearInterval(this.evaluationInterval)
      this.evaluationInterval = null
    }
    this.isRunning = false
    console.log("[v0] Stopped Set re-evaluation")
  }

  private async evaluateAllSets() {
    // A slow Redis pass may span another timer tick.
    if (this.evaluating) return
    this.evaluating = true
    try {
      await initRedis()
      const client = getRedisClient()
      console.log("[v0] Starting hourly Set evaluation...")

      const setIds = await client.smembers("preset_configuration_sets:active")
      let evaluated = 0

      for (const setId of setIds) {
        const set = await getSettings(`preset_config_set:${setId}`)
        if (set && set.is_active) {
          await this.evaluateSet(set)
          evaluated++
        }
      }

      console.log(`[v0] Completed evaluation of ${evaluated} Sets`)
    } catch (error) {
      console.error("[v0] Error during Set evaluation:", error)
    } finally {
      this.evaluating = false
    }
  }

  private async evaluateSet(set: any): Promise<SetEvaluationMetrics> {
    const setId = set.id
    const evaluationCount = set.evaluation_positions_count1 || 25
    const minProfitFactor = set.profit_factor_min || 0.5

    await initRedis()
    const client = getRedisClient()

    // Get pseudo positions for this set's indication type
    const positionIds = await client.smembers(`pseudo_positions:set:${setId}`)
    const positions: { position: any; timestamp: number }[] = []

    for (const posId of positionIds) {
      const pos = await getSettings(`pseudo_position:${posId}`)
      if (pos && pos.indication_type === set.indication_type) {
        positions.push({ position: pos, timestamp: new Date(pos.created_at || 0).getTime() })
      }
    }

    // Sort by created_at DESC
    positions.sort((a, b) => b.timestamp - a.timestamp)

    // Group by symbol
    const symbolPositions = new Map<string, any[]>()
    let overallSum = 0
    for (const { position: pos } of positions) {
      overallSum += pos.profit_factor || 0
      if (!symbolPositions.has(pos.symbol)) symbolPositions.set(pos.symbol, [])
      symbolPositions.get(pos.symbol)!.push(pos)
    }

    const symbolStats = new Map()
    let shouldDisableSet = false

    for (const [symbol, symPositions] of symbolPositions.entries()) {
      const totalPositions = symPositions.length
      const lastNPositions = symPositions.slice(0, evaluationCount)

      if (lastNPositions.length < evaluationCount) {
        symbolStats.set(symbol, { totalPositions, lastNPositions: lastNPositions.length, avgProfitFactor: 0, recentAvgProfitFactor: 0, shouldDisable: false })
        continue
      }

      let total = 0, recent = 0
      for (let i = 0; i < totalPositions; i++) {
        const pf = symPositions[i].profit_factor || 0
        total += pf
        if (i < lastNPositions.length) recent += pf
      }
      const avgProfitFactor = total / totalPositions
      const recentAvgProfitFactor = recent / lastNPositions.length

      const shouldDisable = recentAvgProfitFactor < minProfitFactor
      symbolStats.set(symbol, { totalPositions, lastNPositions: lastNPositions.length, avgProfitFactor, recentAvgProfitFactor, shouldDisable })

      if (shouldDisable) {
        shouldDisableSet = true
        console.log(`[v0] Symbol ${symbol} in Set ${set.name} underperforming: recent PF ${recentAvgProfitFactor.toFixed(3)} < min ${minProfitFactor}`)
      }
    }

    const overallProfitFactor = positions.length ? overallSum / positions.length : 0

    if (shouldDisableSet) {
      console.log(`[v0] Auto-disabling Set ${set.name} due to underperformance`)
      await setSettings(`preset_config_set:${setId}`, {
        ...set,
        is_active: false,
        last_evaluation_at: new Date().toISOString(),
        auto_disabled_at: new Date().toISOString(),
        auto_disabled_reason: "Profit factor below threshold for one or more symbols",
      })
      await client.srem("preset_configuration_sets:active", setId)
    } else {
      await setSettings(`preset_config_set:${setId}`, {
        ...set,
        last_evaluation_at: new Date().toISOString(),
      })
    }

    return { setId, symbolStats, overallProfitFactor, shouldDisableSet }
  }

  async evaluateSetById(setId: string): Promise<SetEvaluationMetrics | null> {
    try {
      await initRedis()
      const set = await getSettings(`preset_config_set:${setId}`)
      if (!set) return null
      return await this.evaluateSet(set)
    } catch (error) {
      console.error(`[v0] Error evaluating Set ${setId}:`, error)
      return null
    }
  }
}

let evaluatorInstance: PresetSetEvaluator | null = null

export function getSetEvaluator(): PresetSetEvaluator {
  if (!evaluatorInstance) {
    evaluatorInstance = new PresetSetEvaluator()
  }
  return evaluatorInstance
}
