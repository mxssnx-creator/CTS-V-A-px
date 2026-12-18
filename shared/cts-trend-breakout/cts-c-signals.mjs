// CTS-C main f4b3144: core/technical-signals.ts and core/replay.ts signal accumulator.
export const TECHNICAL_INDICATIONS = [
    "Trend",
    "Trend_ADX",
    "Trend_Efficiency",
    "Trend_Fade",
    "Break",
    "Break_ATR",
    "Break_Volume",
    "Break_Retest",
    "Break_Reversal",
    "Break_Continuation"
];
export function technicalSignal(state, bar, type, period) {
    const s = state.technical ??= {
        count: 0,
        bars: [],
        fast: bar.close,
        slow: bar.close,
        trSum: 0,
        plusSum: 0,
        minusSum: 0,
        dxSum: 0,
        dxCount: 0
    };
    const prior = s.bars.at(-1), fast = s.fast, slow = s.slow, atr = s.atr;
    const channelReady = s.bars.length >= period;
    const channelStart = s.bars.length - period;
    if (prior) {
        const tr = Math.max(bar.high - bar.low, Math.abs(bar.high - prior.close), Math.abs(bar.low - prior.close));
        const up = bar.high - prior.high, down = prior.low - bar.low, plus = up > down && up > 0 ? up : 0, minus = down > up && down > 0 ? down : 0;
        if (s.atr === undefined) {
            s.trSum += tr;
            s.plusSum += plus;
            s.minusSum += minus;
            if (s.count === period) {
                s.atr = s.trSum / period;
                s.plus = s.plusSum / period;
                s.minus = s.minusSum / period;
            }
        } else {
            s.atr = (s.atr * (period - 1) + tr) / period;
            s.plus = (s.plus * (period - 1) + plus) / period;
            s.minus = (s.minus * (period - 1) + minus) / period;
        }
        if (s.atr !== undefined) {
            const denominator = s.plus + s.minus, dx = denominator ? 100 * Math.abs(s.plus - s.minus) / denominator : 0;
            if (s.adx === undefined) {
                s.dxSum += dx;
                s.dxCount++;
                if (s.dxCount === period) s.adx = s.dxSum / period;
            } else s.adx = (s.adx * (period - 1) + dx) / period;
        }
    }
    s.fast += 2 / (period + 1) * (bar.close - s.fast);
    s.slow += 2 / (2 * period + 1) * (bar.close - s.slow);
    let signal;
    if (channelReady && prior) {
        let upper = -Infinity, lower = Infinity, volume = 0;
        if (type.startsWith('Break') && type !== 'Break_ATR') for(let i = channelStart; i < s.bars.length; i++){
            const previous = s.bars[i];
            upper = Math.max(upper, previous.high);
            lower = Math.min(lower, previous.low);
            volume += previous.volume;
        }
        const long = s.fast > s.slow && s.slow > slow && bar.close > s.fast, short = s.fast < s.slow && s.slow < slow && bar.close < s.fast;
        if (type === 'Trend') {
            if (long) signal = 'long';
            else if (short) signal = 'short';
        }
        if (type === 'Trend_ADX' && s.adx !== undefined && s.adx >= 20) {
            if (long && s.plus > s.minus) signal = 'long';
            else if (short && s.minus > s.plus) signal = 'short';
        }
        if (type === 'Trend_Efficiency') {
            let distance = 0;
            for(let i = channelStart + 1; i < s.bars.length; i++)distance += Math.abs(s.bars[i].close - s.bars[i - 1].close);
            distance += Math.abs(bar.close - prior.close);
            const efficiency = distance ? Math.abs(bar.close - s.bars[channelStart].close) / distance : 0;
            if (efficiency >= .3) {
                if (long) signal = 'long';
                else if (short) signal = 'short';
            }
        }
        if (type === 'Trend_Fade' || type === 'Break_Reversal') {
            const priorCloses = s.bars.map((b)=>b.close), sample = priorCloses.slice(-31), returns = sample.slice(1).map((c, i)=>Math.log(c / sample[i]));
            const mean = returns.reduce((sum, v)=>sum + v, 0) / Math.max(1, returns.length), sigma = Math.sqrt(returns.reduce((sum, v)=>sum + (v - mean) ** 2, 0) / Math.max(1, returns.length));
            if (sigma > 0 && returns.length >= Math.min(30, period)) {
                if (type === 'Trend_Fade') {
                    const spread = (s.fast - s.slow) / bar.close, turn = [
                        ...priorCloses.slice(-3),
                        bar.close
                    ], falling = turn.slice(1).every((c, i)=>c < turn[i]), rising = turn.slice(1).every((c, i)=>c > turn[i]);
                    if (Math.abs(spread) / sigma >= 1.5) {
                        if (spread > 0 && falling) signal = 'short';
                        else if (spread < 0 && rising) signal = 'long';
                    }
                } else if (s.bars.length >= 60) {
                    const context = bar.close / s.bars.at(-60).close - 1, priorChannel = s.bars.slice(-period - 1, -1);
                    if (bar.close > upper && prior.close <= Math.max(...priorChannel.map((b)=>b.high)) && context / sigma <= -6) signal = 'long';
                    else if (bar.close < lower && prior.close >= Math.min(...priorChannel.map((b)=>b.low)) && context / sigma >= 6) signal = 'short';
                }
            }
        }
        if (type === 'Break' || type === 'Break_Volume') {
            const averageVolume = volume / period;
            const volumeReady = type !== 'Break_Volume' || averageVolume > 0 && bar.volume >= 1.5 * averageVolume;
            if (volumeReady) {
                if (bar.close > upper && long) signal = 'long';
                else if (bar.close < lower && short) signal = 'short';
            }
        }
        if (type === 'Break_ATR' && atr !== undefined && atr > 0) {
            if (prior.close <= fast + 2 * atr && bar.close > fast + 2 * atr && long) signal = 'long';
            else if (prior.close >= fast - 2 * atr && bar.close < fast - 2 * atr && short) signal = 'short';
        }
        if (type === 'Break_Retest') {
            const pending = s.retest;
            if (pending && s.count <= pending.expires) {
                if (pending.direction === 'long' && bar.low <= pending.level && bar.close > pending.level && long) signal = 'long';
                else if (pending.direction === 'short' && bar.high >= pending.level && bar.close < pending.level && short) signal = 'short';
                if (signal) s.retest = undefined;
            } else s.retest = undefined;
            if (!s.retest && !signal) {
                if (bar.close > upper && long) s.retest = {
                    direction: 'long',
                    level: upper,
                    expires: s.count + period
                };
                else if (bar.close < lower && short) s.retest = {
                    direction: 'short',
                    level: lower,
                    expires: s.count + period
                };
            }
        }
        if (type === 'Break_Continuation') {
            if (bar.close > upper && long) s.retest = {
                direction: 'long',
                level: upper,
                expires: s.count + period
            };
            else if (bar.close < lower && short) s.retest = {
                direction: 'short',
                level: lower,
                expires: s.count + period
            };
            const breakout = s.retest;
            if (breakout && s.count <= breakout.expires && (breakout.direction === 'long' ? long && bar.close > breakout.level : short && bar.close < breakout.level)) signal = breakout.direction;
            else s.retest = undefined;
        }
    }
    const retained = type === 'Break_Reversal' ? Math.max(period + 1, 60) : type === 'Trend_Fade' ? Math.max(period + 1, 31) : period;
    s.bars.push({
        ...bar
    });
    if (s.bars.length > retained) s.bars.shift();
    s.count++;
    state.count++;
    return signal;
}
export function newSignalState() {
    return {
        count: 0,
        prices: [],
        gains: [],
        losses: [],
        emaFast: 0,
        emaSlow: 0,
        emaSignal: 0,
        avgGain: 0,
        avgLoss: 0
    };
}
const mean = (values)=>values.length ? values.reduce((a, b)=>a + b, 0) / values.length : 0;
export function advanceSignal(state, price, type, step, bar) {
    if (TECHNICAL_INDICATIONS.includes(type)) return technicalSignal(state, bar ?? {
        timestamp: state.count + 1,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: 0
    }, type, step);
    const priorMean = mean(state.prices), priorReady = state.prices.length >= step * 2;
    const priorFast = state.emaFast, priorSlow = state.emaSlow;
    const priorWidth = 2 * Math.sqrt(mean(state.prices.map((value)=>(value - priorMean) ** 2)));
    state.prices.push(price);
    if (state.prices.length > step * 2) state.prices.shift();
    const ready = state.prices.length >= step * 2;
    const diff = mean(state.prices.slice(-step)) - mean(state.prices);
    if (state.count === 0) state.emaFast = state.emaSlow = price;
    else {
        state.emaFast += 2 / (step + 1) * (price - state.emaFast);
        state.emaSlow += 2 / (step * 2 + 1) * (price - state.emaSlow);
    }
    const macd = state.emaFast - state.emaSlow;
    state.emaSignal += 2 / (Math.max(2, Math.floor(step / 2)) + 1) * (macd - state.emaSignal);
    const histogram = macd - state.emaSignal;
    let rsi;
    if (state.previousPrice !== undefined) {
        const change = price - state.previousPrice, gain = Math.max(0, change), loss = Math.max(0, -change);
        if (state.gains.length < step) {
            state.gains.push(gain);
            state.losses.push(loss);
            if (state.gains.length === step) {
                state.avgGain = mean(state.gains);
                state.avgLoss = mean(state.losses);
            }
        } else {
            state.avgGain = (state.avgGain * (step - 1) + gain) / step;
            state.avgLoss = (state.avgLoss * (step - 1) + loss) / step;
        }
        if (state.gains.length >= step) rsi = state.avgLoss === 0 ? state.avgGain === 0 ? 50 : 100 : 100 - 100 / (1 + state.avgGain / state.avgLoss);
    }
    let signal;
    if (ready && state.previousPrice !== undefined) {
        if ((type === "MA_Cross" || type === "MA_Inverse") && state.previousSmaDiff !== undefined) {
            if (state.previousSmaDiff <= 0 && diff > 0) signal = type === "MA_Inverse" ? "short" : "long";
            if (state.previousSmaDiff >= 0 && diff < 0) signal = type === "MA_Inverse" ? "long" : "short";
        } else if (type === "MACD_Signal" && state.previousHistogram !== undefined) {
            if (state.previousHistogram <= 0 && histogram > 0) signal = "long";
            if (state.previousHistogram >= 0 && histogram < 0) signal = "short";
        } else if (type === "RSI_Band" && rsi !== undefined && state.previousRsi !== undefined) {
            if (state.previousRsi <= 30 && rsi > 30) signal = "long";
            if (state.previousRsi >= 70 && rsi < 70) signal = "short";
        } else if (type === "Bollinger_Bounce" && priorReady) {
            if (price >= priorMean - priorWidth && price <= priorMean + priorWidth) {
                if (state.bandExcursion === "below") signal = "long";
                if (state.bandExcursion === "above") signal = "short";
                state.bandExcursion = undefined;
            } else state.bandExcursion = price < priorMean - priorWidth ? "below" : "above";
        } else if (type === "Trend_Pullback") {
            if (state.emaFast > state.emaSlow && state.emaSlow > priorSlow && state.previousPrice <= priorFast && price > state.emaFast) signal = "long";
            if (state.emaFast < state.emaSlow && state.emaSlow < priorSlow && state.previousPrice >= priorFast && price < state.emaFast) signal = "short";
        } else if (type === "RSI_Momentum" && rsi !== undefined && state.previousRsi !== undefined) {
            if (state.previousRsi <= 50 && rsi > 50 && state.emaFast > state.emaSlow) signal = "long";
            if (state.previousRsi >= 50 && rsi < 50 && state.emaFast < state.emaSlow) signal = "short";
        } else if (type === "Bollinger_Breakout" && priorReady && priorWidth > 0) {
            if (state.previousPrice <= priorMean + priorWidth && price > priorMean + priorWidth && state.emaFast > state.emaSlow) signal = "long";
            if (state.previousPrice >= priorMean - priorWidth && price < priorMean - priorWidth && state.emaFast < state.emaSlow) signal = "short";
        }
    }
    state.count++;
    state.previousPrice = price;
    state.previousSmaDiff = ready ? diff : undefined;
    state.previousHistogram = ready ? histogram : undefined;
    state.previousRsi = rsi;
    return signal;
}
