/**
 * FSRS Helper (unofficial web port)
 *
 * Unofficial web port; not affiliated with Anki or the original desktop add-on authors.
 * Original desktop add-on: FSRS Helper (addonId 759844606, open-spaced-repetition/fsrs4anki-helper).
 *
 * This file is a single-file browser ES module that works through the host plugin API and core RPCs:
 *   SearchService.SearchCards / NotesService.GetNotesAndCards / CardsService.GetCard+UpdateCards /
 *   SchedulerService.SetDueDate+ComputeMemoryState+FuzzDelta+SchedTimingToday / DecksService.* /
 *   DeckConfigService.GetDeckConfig / StatsService.Graphs /
 *   AnkidroidService.RunDbCommand (read-only SQL for stats extensions, transactional revlog writes for Remedy/reset).
 * Round 3 also includes: template field filters fsrs-D/S/R (host registerFieldFilter/Preparer), stats window injection
 * (True Retention / FSRS Stats / retention graph / Steps Stats), Browser Target R column injection,
 * Tools menu equivalent entries, external links (window.open on click), and ExportDataset download.
 * Every rescheduling operation previews counts and asks for confirmation; operations that edit revlog directly require an extra checkbox confirmation.
 */

export const manifest = {
    name: "FSRS Helper",
    version: "1.0.0",
    author: "Unofficial web port by the Anki Web NG project",
    description:
        "Unofficial web port of the desktop add-on FSRS Helper (759844606 / open-spaced-repetition/fsrs4anki-helper). Not affiliated with Anki or the original authors. Web port of FSRS Helper: Reschedule, Postpone/Advance, Disperse Siblings, Easy Days and specific dates, Schedule Break, Flatten, future due distribution, stats page injection (True Retention / FSRS Stats / retention graph / Steps Stats), template filters fsrs-D/S/R, Browser Target R column, Remedy Hard Misuse, Reset, Tools menu / external links / dataset export; rescheduling previews and confirms first, operations that edit review history require an extra checkbox confirmation, and some features depend on AnkidroidService.RunDbCommand.",
};

const DISCLAIMER_TEXT = "Unofficial web port · Not affiliated with Anki";
const SETTINGS_STORAGE_KEY = "ankiweb-ng.plugin.fsrs-helper";
const CORE_UNAVAILABLE_TEXT =
    "The Anki core is not ready yet (demo mode or still loading), so deck data cannot be read or modified. Wait for the main window to finish loading and try again.";
const DAY_SECS = 86400;
const FETCH_BATCH = 300;
const UPDATE_BATCH = 800;
const MAX_SCOPE_CARDS = 20000;
const PREVIEW_ROW_LIMIT = 25;
const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const CHANGE_TABLE_COLUMNS = ["Card ID", "Old Due", "New Due", "Old Interval", "New Interval"];

function defaultSettings() {
    return {
        scope: "current",
        postponeMode: "days",
        postponeDays: 3,
        postponeCount: 10,
        advanceMode: "days",
        advanceDays: 3,
        advanceCount: 10,
        horizonDays: 30,
        flattenLimit: 50,
        weekdayWeights: [100, 100, 100, 100, 100, 100, 100],
        weightsFromPreset: true,
        // Original add-on configuration (config.json defaults)
        daysToReschedule: 7,
        rescheduleThreshold: 0,
        rescheduleSetDueDate: false,
        autoRescheduleAfterSync: false,
        autoDisperseAfterSync: false,
        autoDisperseWhenReview: false,
        autoDisperseAfterReschedule: false,
        matureIvl: 21,
        debugNotify: false,
        fsrsStats: true,
        displayMemoryState: false,
        hasRated: false,
        showStepsStats: false,
        showTrueRetention: true,
        easyDates: [],
        // Extra second-round options
        breakDays: 3,
        breakSpreadDays: 7,
        remedyStartDate: "2006-01-01",
        remedyEndDate: "",
        remedyRecord: null,
        stepsPeriod: "all",
        stepsDesiredRetention: 0.9,
    };
}

function normalizeEasyDates(value) {
    if (!Array.isArray(value)) return [];
    const out = [];
    const seen = new Set();
    for (let i = 0; i < value.length; i++) {
        const s = String(value[i] || "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) continue;
        if (Number.isNaN(parseIsoDateToLocalMs(s))) continue;
        if (seen.has(s)) continue;
        seen.add(s);
        out.push(s);
    }
    out.sort();
    return out;
}

function normalizeRemedyRecord(value) {
    if (!value || typeof value !== "object") return null;
    if (!Array.isArray(value.ids) || value.ids.length === 0) return null;
    const ids = [];
    for (let i = 0; i < value.ids.length; i++) {
        const n = Number(value.ids[i]);
        if (Number.isFinite(n) && n > 0) ids.push(Math.trunc(n));
    }
    if (ids.length === 0) return null;
    return {
        ids: ids,
        at: Number(value.at || 0),
        startDate: typeof value.startDate === "string" ? value.startDate : "",
        endDate: typeof value.endDate === "string" ? value.endDate : "",
        scope: typeof value.scope === "string" ? value.scope : "",
    };
}

function normalizeFloat(value, min, max, fallback) {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

function clampInt(value, min, max, fallback) {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
}

function normalizeWeekdayWeights(value) {
    const fallback = [100, 100, 100, 100, 100, 100, 100];
    if (!Array.isArray(value) || value.length !== 7) return fallback;
    return value.map(function (item) {
        return clampInt(item, 0, 100, 100);
    });
}

function loadSettings() {
    const base = defaultSettings();
    try {
        if (typeof localStorage === "undefined") return base;
        const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
        if (!raw) return base;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return base;
        return {
            scope: parsed.scope === "all" ? "all" : "current",
            postponeMode: parsed.postponeMode === "count" ? "count" : "days",
            postponeDays: clampInt(parsed.postponeDays, 1, 365, base.postponeDays),
            postponeCount: clampInt(parsed.postponeCount, 1, 5000, base.postponeCount),
            advanceMode: parsed.advanceMode === "count" ? "count" : "days",
            advanceDays: clampInt(parsed.advanceDays, 1, 365, base.advanceDays),
            advanceCount: clampInt(parsed.advanceCount, 1, 5000, base.advanceCount),
            horizonDays: clampInt(parsed.horizonDays, 1, 365, base.horizonDays),
            flattenLimit: clampInt(parsed.flattenLimit, 1, 1000, base.flattenLimit),
            weekdayWeights: normalizeWeekdayWeights(parsed.weekdayWeights),
            weightsFromPreset: parsed.weightsFromPreset !== false,
            daysToReschedule: clampInt(parsed.daysToReschedule, 1, 365, base.daysToReschedule),
            rescheduleThreshold: Math.round(normalizeFloat(parsed.rescheduleThreshold, 0, 0.5, base.rescheduleThreshold) * 100) / 100,
            rescheduleSetDueDate: parsed.rescheduleSetDueDate === true,
            autoRescheduleAfterSync: parsed.autoRescheduleAfterSync === true,
            autoDisperseAfterSync: parsed.autoDisperseAfterSync === true,
            autoDisperseWhenReview: parsed.autoDisperseWhenReview === true,
            autoDisperseAfterReschedule: parsed.autoDisperseAfterReschedule === true,
            matureIvl: clampInt(parsed.matureIvl, 1, 365, base.matureIvl),
            debugNotify: parsed.debugNotify === true,
            fsrsStats: parsed.fsrsStats !== false,
            displayMemoryState: parsed.displayMemoryState === true,
            hasRated: parsed.hasRated === true,
            showStepsStats: parsed.showStepsStats === true,
            showTrueRetention: parsed.showTrueRetention !== false,
            easyDates: normalizeEasyDates(parsed.easyDates),
            breakDays: clampInt(parsed.breakDays, 1, 60, base.breakDays),
            breakSpreadDays: clampInt(parsed.breakSpreadDays, 1, 180, base.breakSpreadDays),
            remedyStartDate: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.remedyStartDate || "")) ? parsed.remedyStartDate : base.remedyStartDate,
            remedyEndDate: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.remedyEndDate || "")) ? parsed.remedyEndDate : "",
            remedyRecord: normalizeRemedyRecord(parsed.remedyRecord),
            stepsPeriod: parsed.stepsPeriod === "year" || parsed.stepsPeriod === "month" ? parsed.stepsPeriod : "all",
            stepsDesiredRetention: normalizeFloat(parsed.stepsDesiredRetention, 0.7, 0.98, base.stepsDesiredRetention),
        };
    } catch (err) {
        return base;
    }
}

function saveSettings(settings) {
    try {
        if (typeof localStorage === "undefined") return true;
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
        return true;
    } catch (err) {
        /* storage unavailable or quota exceeded: keep in-memory settings */
        return false;
    }
}

function pad2(n) {
    return n < 10 ? "0" + n : String(n);
}

function addDays(base, offset) {
    return new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset);
}

function formatDate(d) {
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}

function weekdayMondayIndex(d) {
    return (d.getDay() + 6) % 7;
}

function weekdayLabel(d) {
    return WEEKDAY_NAMES[weekdayMondayIndex(d)];
}

function dateForDue(baseDate, today, due) {
    return addDays(baseDate, due - today);
}

function escapeSearchValue(value) {
    return String(value == null ? "" : value)
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"');
}

function toNum(value, fallback) {
    const n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) ? n : fallback == null ? 0 : fallback;
}

function normalizeCard(raw) {
    const w = raw && typeof raw === "object" ? raw : {};
    const ms = w.memoryState && typeof w.memoryState === "object" ? w.memoryState : null;
    const stability = ms ? toNum(ms.stability, 0) : 0;
    const dr = typeof w.desiredRetention === "number" && w.desiredRetention > 0 ? w.desiredRetention : null;
    const decay = typeof w.decay === "number" && w.decay > 0 ? w.decay : null;
    const customData = typeof w.customData === "string" ? w.customData : "";
    return {
        raw: w,
        id: toNum(w.id, 0),
        noteId: toNum(w.noteId, 0),
        deckId: toNum(w.deckId, 0),
        ctype: toNum(w.ctype, 0),
        queue: toNum(w.queue, 0),
        due: toNum(w.due, 0),
        interval: Math.max(0, toNum(w.interval, 0)),
        originalDue: toNum(w.originalDue, 0),
        originalDeckId: toNum(w.originalDeckId, 0),
        easeFactor: toNum(w.easeFactor, 0),
        memoryState: ms ? { stability: toNum(ms.stability, 0), difficulty: toNum(ms.difficulty, 0) } : null,
        stability: Math.max(0, stability),
        desiredRetention: dr,
        decay: decay,
        customData: customData,
    };
}

function cardEffectiveDue(card) {
    return card.originalDeckId ? card.originalDue : card.due;
}

function cardLastReview(card) {
    return cardEffectiveDue(card) - card.interval;
}

function cardDecayValue(card) {
    return card.decay && card.decay > 0 ? card.decay : 0.5;
}

function cardRetentionValue(card, fallback) {
    return card.desiredRetention && card.desiredRetention > 0 ? card.desiredRetention : fallback;
}

function utf8Length(str) {
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code < 0x80) bytes += 1;
        else if (code < 0x800) bytes += 2;
        else if (code >= 0xd800 && code <= 0xdbff) {
            bytes += 4;
            i++;
        } else bytes += 3;
    }
    return bytes;
}

function withCustomTag(customData, value) {
    let obj = {};
    if (customData) {
        try {
            const parsed = JSON.parse(customData);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) obj = parsed;
        } catch (err) {
            obj = {};
        }
    }
    obj.v = value;
    let serialized = "";
    try {
        serialized = JSON.stringify(obj);
    } catch (err) {
        return customData || "";
    }
    if (utf8Length(serialized) > 100) return customData || "";
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
        if (utf8Length(keys[i]) > 8) return customData || "";
    }
    return serialized;
}

function seededRandom(seed) {
    let t = (Number(seed) >>> 0) + 0x6d2b79f5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function powerForgettingCurve(t, s, decay) {
    if (!(s > 0) || !(decay < 0)) return 0;
    const factor = Math.pow(0.9, 1 / decay) - 1;
    if (!Number.isFinite(factor) || factor === 0) return 0;
    return Math.pow(1 + (factor * Math.max(t, 0)) / s, decay);
}

function nextInterval(s, r, decay) {
    if (!(s > 0) || !(r > 0) || !(r < 1) || !(decay < 0)) return 1;
    const factor = Math.pow(0.9, 1 / decay) - 1;
    const ivl = (s / factor) * (Math.pow(r, 1 / decay) - 1);
    if (!Number.isFinite(ivl)) return 1;
    return Math.max(1, Math.round(ivl));
}

function retentionRatio(cur, dr, decay) {
    if (!(cur > 0) || !(dr > 0) || !(dr < 1) || !(decay < 0)) return 0;
    const curTerm = Math.pow(cur, -1 / decay) - 1;
    const drTerm = Math.pow(dr, -1 / decay) - 1;
    if (!Number.isFinite(curTerm) || !Number.isFinite(drTerm) || drTerm === 0) return 0;
    return curTerm / drTerm - 1;
}

function getFuzzRange(interval, lastInterval, maximumInterval) {
    const fuzzRanges = [
        [2.5, 7, 0.15],
        [7, 20, 0.1],
        [20, Infinity, 0.05],
    ];
    let delta = 1;
    for (let i = 0; i < fuzzRanges.length; i++) {
        const start = fuzzRanges[i][0];
        const end = fuzzRanges[i][1];
        const factor = fuzzRanges[i][2];
        delta += factor * Math.max(Math.min(interval, end) - start, 0);
    }
    const capped = Math.min(interval, maximumInterval);
    let minIvl = Math.round(capped - delta);
    let maxIvl = Math.round(capped + delta);
    minIvl = Math.max(2, minIvl);
    maxIvl = Math.min(maxIvl, maximumInterval);
    if (capped > lastInterval) minIvl = Math.max(minIvl, lastInterval + 1);
    minIvl = Math.min(minIvl, maxIvl);
    return [minIvl, maxIvl];
}

function planPostponeDays(cards, timing, days) {
    const today = timing.today;
    const nextDayAt = timing.nextDayAt;
    const changes = [];
    for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        if (c.queue !== 2) continue;
        const due = cardEffectiveDue(c);
        if (due > today) continue;
        const lastReview = due - c.interval;
        let newIvl = c.interval;
        if (c.stability > 0) {
            const lastReviewSecs = toNum(c.raw.lastReviewTimeSecs, 0);
            const elapsed =
                lastReviewSecs > 0 && nextDayAt > 0
                    ? Math.max(0, Math.floor((nextDayAt - lastReviewSecs) / DAY_SECS))
                    : Math.max(0, today - lastReview);
            newIvl = Math.max(1, elapsed + days);
        }
        changes.push({
            card: c,
            oldDue: due,
            newDue: today + days,
            oldIvl: c.interval,
            newIvl: newIvl,
        });
    }
    return changes;
}

function planPostponeCount(cards, timing, count, configForCard) {
    const today = timing.today;
    const items = [];
    for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        if (c.queue !== 2) continue;
        const due = cardEffectiveDue(c);
        if (due > today) continue;
        if (!(c.stability > 0)) continue;
        const lastReview = due - c.interval;
        const cfg = configForCard(c);
        const dr = cardRetentionValue(c, cfg.desiredRetention || 0.9);
        const decayParam = -cardDecayValue(c);
        const elapsed = today - lastReview + c.interval * 0.075;
        const cur = powerForgettingCurve(Math.max(elapsed, 0), c.stability, decayParam);
        const ratio = retentionRatio(cur, dr, decayParam);
        items.push({
            card: c,
            due: due,
            lastReview: lastReview,
            ratio: ratio,
            maxIvl: cfg.maxIvl || 36500,
        });
    }
    let safeCnt = 0;
    for (let i = 0; i < items.length; i++) {
        if (items[i].ratio < 0.15) safeCnt++;
    }
    items.sort(function (a, b) {
        return a.ratio - b.ratio || b.card.stability - a.card.stability;
    });
    const selected = items.slice(0, Math.max(0, count));
    const changes = [];
    let reachMax = 0;
    for (let i = 0; i < selected.length; i++) {
        const item = selected[i];
        const c = item.card;
        const r = seededRandom(c.id + c.interval);
        const delay = Math.max(today - item.lastReview - c.interval, 0);
        let newIvl = Math.max(1, Math.ceil(c.interval * (1.05 + 0.05 * r)) + delay);
        newIvl = Math.min(newIvl, item.maxIvl);
        if (newIvl <= c.interval && newIvl === item.maxIvl) reachMax++;
        changes.push({
            card: c,
            oldDue: item.due,
            newDue: item.lastReview + newIvl,
            oldIvl: c.interval,
            newIvl: newIvl,
        });
    }
    return { changes: changes, safeCnt: safeCnt, candidateCnt: items.length, reachMax: reachMax };
}

function planAdvanceDays(cards, timing, days) {
    const today = timing.today;
    const changes = [];
    for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        if (c.queue !== 2) continue;
        const due = cardEffectiveDue(c);
        if (due <= today) continue;
        const lastReview = due - c.interval;
        let newDue = Math.max(today, due - days);
        if (newDue > due) newDue = due;
        let newIvl = newDue - lastReview;
        if (newIvl < 1) {
            newIvl = 1;
            newDue = lastReview + 1;
        }
        if (newDue > due) {
            newDue = due;
            newIvl = Math.max(1, newDue - lastReview);
        }
        if (newDue === due && newIvl === c.interval) continue;
        changes.push({
            card: c,
            oldDue: due,
            newDue: newDue,
            oldIvl: c.interval,
            newIvl: newIvl,
        });
    }
    return changes;
}

function planAdvanceCount(cards, timing, count, configForCard) {
    const today = timing.today;
    const items = [];
    for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        if (c.queue !== 2) continue;
        const due = cardEffectiveDue(c);
        if (due <= today) continue;
        if (!(c.stability > 0)) continue;
        const lastReview = due - c.interval;
        const cfg = configForCard(c);
        const dr = cardRetentionValue(c, cfg.desiredRetention || 0.9);
        const decayParam = -cardDecayValue(c);
        const cur = powerForgettingCurve(Math.max(today - lastReview, 0), c.stability, decayParam);
        const ratio = retentionRatio(cur, dr, decayParam);
        items.push({
            card: c,
            due: due,
            lastReview: lastReview,
            score: -ratio,
        });
    }
    let safeCnt = 0;
    for (let i = 0; i < items.length; i++) {
        if (items[i].score < 0.13) safeCnt++;
    }
    items.sort(function (a, b) {
        return a.score - b.score || b.card.stability - a.card.stability;
    });
    const selected = items.slice(0, Math.max(0, count));
    const changes = [];
    for (let i = 0; i < selected.length; i++) {
        const item = selected[i];
        const c = item.card;
        const newIvl = Math.max(1, today - item.lastReview);
        changes.push({
            card: c,
            oldDue: item.due,
            newDue: item.lastReview + newIvl,
            oldIvl: c.interval,
            newIvl: newIvl,
        });
    }
    return { changes: changes, safeCnt: safeCnt, candidateCnt: items.length };
}

function cardDueRange(card, today, maxIvl, dr) {
    const due = cardEffectiveDue(card);
    const ivl = Math.max(1, card.interval);
    const lastReview = due - ivl;
    const decayParam = -cardDecayValue(card);
    let newIvl = card.stability > 0 ? nextInterval(card.stability, dr, decayParam) : ivl;
    if (newIvl <= 2.5) {
        return { left: due, right: due, lastReview: lastReview };
    }
    let fuzz = getFuzzRange(newIvl, ivl, maxIvl);
    let minIvl = fuzz[0];
    let maxIvlRange = fuzz[1];
    if (due > lastReview + maxIvlRange + 2) {
        const cur = due - lastReview;
        fuzz = getFuzzRange(cur, ivl, cur);
        minIvl = fuzz[0];
        maxIvlRange = fuzz[1];
    } else if (due < lastReview + minIvl - 2) {
        const cur = due - lastReview;
        fuzz = getFuzzRange(cur, ivl, maxIvl);
        minIvl = Math.max(cur, fuzz[0]);
        maxIvlRange = fuzz[1];
    }
    let left;
    let right;
    if (due >= today) {
        left = Math.max(lastReview + minIvl, today);
        right = Math.max(lastReview + maxIvlRange, today);
    } else if (lastReview + maxIvlRange > today) {
        left = today;
        right = lastReview + maxIvlRange;
    } else {
        left = due;
        right = due;
    }
    if (right < left) right = left;
    return { left: left, right: right, lastReview: lastReview };
}

function solveGapDates(ranges, gap) {
    const n = ranges.length;
    const order = [];
    for (let i = 0; i < n; i++) order.push(i);
    order.sort(function (a, b) {
        return ranges[a].right - ranges[b].right || ranges[a].left - ranges[b].left || a - b;
    });
    const dates = new Array(n);
    let prev = -Infinity;
    for (let k = 0; k < n; k++) {
        const i = order[k];
        const d = Math.max(ranges[i].left, prev + gap);
        if (d > ranges[i].right) return null;
        dates[i] = d;
        prev = d;
    }
    let next = Infinity;
    for (let k = n - 1; k >= 0; k--) {
        const i = order[k];
        const d = Math.min(ranges[i].right, next - gap);
        if (d < ranges[i].left) return null;
        dates[i] = d;
        next = d;
    }
    return dates;
}

function maximizeGapDates(ranges) {
    const n = ranges.length;
    if (n === 0) return [];
    if (n === 1) return [ranges[0].left];
    let minLeft = ranges[0].left;
    let maxRight = ranges[0].right;
    for (let i = 1; i < n; i++) {
        if (ranges[i].left < minLeft) minLeft = ranges[i].left;
        if (ranges[i].right > maxRight) maxRight = ranges[i].right;
    }
    if (maxRight < minLeft) maxRight = minLeft;
    let low = 1;
    let high = Math.floor((maxRight - minLeft) / (n - 1));
    let best = { gap: 0, dates: solveGapDates(ranges, 0) };
    while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        const candidate = solveGapDates(ranges, mid);
        if (candidate) {
            best = { gap: mid, dates: candidate };
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }
    return best.dates;
}

function planDisperse(cards, timing, configForCard) {
    const today = timing.today;
    const groups = new Map();
    for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        if (c.ctype !== 2 || c.queue === -1) continue;
        if (!groups.has(c.noteId)) groups.set(c.noteId, []);
        groups.get(c.noteId).push(c);
    }
    const changes = [];
    let notesAffected = 0;
    let siblingGroups = 0;
    groups.forEach(function (list, noteId) {
        if (list.length < 2) return;
        siblingGroups++;
        const entries = [];
        for (let i = 0; i < list.length; i++) {
            const c = list[i];
            const cfg = configForCard(c);
            const dr = cardRetentionValue(c, cfg.desiredRetention || 0.9);
            const range = cardDueRange(c, today, cfg.maxIvl || 36500, dr);
            entries.push({ card: c, left: range.left, right: range.right, lastReview: range.lastReview });
        }
        const ranges = entries.map(function (e) {
            return { left: e.left, right: e.right };
        });
        const dates = maximizeGapDates(ranges);
        let changedInNote = false;
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            const c = entry.card;
            const oldDue = cardEffectiveDue(c);
            const newDue = dates[i];
            if (newDue === oldDue) continue;
            let newIvl = newDue - entry.lastReview;
            let finalDue = newDue;
            if (newIvl < 1) {
                newIvl = 1;
                finalDue = entry.lastReview + 1;
            }
            if (finalDue === oldDue && newIvl === c.interval) continue;
            changes.push({
                card: c,
                noteId: noteId,
                oldDue: oldDue,
                newDue: finalDue,
                oldIvl: c.interval,
                newIvl: newIvl,
            });
            changedInNote = true;
        }
        if (changedInNote) notesAffected++;
    });
    return { changes: changes, notesAffected: notesAffected, siblingGroups: siblingGroups };
}

function planEasyDays(cards, timing, baseDate, weights, horizon) {
    const today = timing.today;
    const maxWeight = Math.max.apply(null, weights);
    const hasEasyDay = weights.some(function (w) {
        return w < maxWeight;
    });
    const changes = [];
    let skipped = 0;
    let scanned = 0;
    function weightAtDue(due) {
        return weights[weekdayMondayIndex(dateForDue(baseDate, today, due))];
    }
    if (!hasEasyDay) return { changes: changes, skipped: skipped, scanned: scanned, hasEasyDay: false };
    for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        if (c.queue !== 2) continue;
        const due = cardEffectiveDue(c);
        if (due < today || due > today + horizon) continue;
        scanned++;
        const w = weightAtDue(due);
        if (!(w < maxWeight)) continue;
        let target = null;
        for (let step = 1; step <= 14; step++) {
            const forward = due + step;
            if (weightAtDue(forward) >= maxWeight) {
                target = forward;
                break;
            }
            const backward = due - step;
            if (backward >= today && weightAtDue(backward) >= maxWeight) {
                target = backward;
                break;
            }
        }
        if (target == null) {
            skipped++;
            continue;
        }
        const lastReview = due - c.interval;
        if (target - lastReview < 1) {
            skipped++;
            continue;
        }
        changes.push({
            card: c,
            oldDue: due,
            newDue: target,
            oldIvl: c.interval,
            newIvl: target - lastReview,
        });
    }
    return { changes: changes, skipped: skipped, scanned: scanned, hasEasyDay: true };
}

function planFlatten(cards, timing, limit) {
    const today = timing.today;
    const byDay = new Map();
    const pool = [];
    for (let i = 0; i < cards.length; i++) {
        if (cards[i].queue !== 2) continue;
        pool.push(cards[i]);
        const d = cardEffectiveDue(cards[i]);
        if (!byDay.has(d)) byDay.set(d, []);
        byDay.get(d).push(cards[i]);
    }
    function sortStability(a, b) {
        return a.stability - b.stability || a.interval - b.interval || a.id - b.id;
    }
    const counts = new Map();
    const backlog = [];
    const overflow = [];
    byDay.forEach(function (list, day) {
        if (day < today) {
            for (let i = 0; i < list.length; i++) backlog.push(list[i]);
            return;
        }
        if (list.length > limit) {
            const sorted = list.slice().sort(sortStability);
            counts.set(day, limit);
            for (let i = limit; i < sorted.length; i++) overflow.push(sorted[i]);
        } else {
            counts.set(day, list.length);
        }
    });
    backlog.sort(sortStability);
    overflow.sort(function (a, b) {
        return cardEffectiveDue(a) - cardEffectiveDue(b) || sortStability(a, b);
    });
    const queue = backlog.concat(overflow);
    const maxDay = today + 36500;
    let pointer = today;
    const changes = [];
    for (let i = 0; i < queue.length; i++) {
        const c = queue[i];
        const due = cardEffectiveDue(c);
        const lastReview = due - c.interval;
        let day = Math.max(pointer, lastReview + 1, today);
        while ((counts.get(day) || 0) >= limit) day++;
        if (day > maxDay) break;
        counts.set(day, (counts.get(day) || 0) + 1);
        pointer = day;
        if (day === due) continue;
        const newIvl = Math.max(1, day - lastReview);
        changes.push({
            card: c,
            oldDue: due,
            newDue: day,
            oldIvl: c.interval,
            newIvl: newIvl,
        });
    }
    return {
        changes: changes,
        backlogCount: backlog.length,
        overflowCount: overflow.length,
        totalMoved: queue.length,
    };
}

function parseIsoDateToLocalMs(str) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str == null ? "" : str).trim());
    if (!m) return NaN;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return NaN;
    return dt.getTime();
}

function dayNumberOfDate(d) {
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_SECS / 1000);
}

function dayNumberOfIso(str) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str == null ? "" : str).trim());
    if (!m) return NaN;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return NaN;
    return dayNumberOfDate(dt);
}

function isoDateAddDays(str, offset) {
    const ms = parseIsoDateToLocalMs(str);
    if (!Number.isFinite(ms)) return "";
    return formatDate(addDays(new Date(ms), offset));
}

function lastReviewDayOf(card, timing) {
    const lrt = toNum(card.raw && card.raw.lastReviewTimeSecs, 0);
    if (lrt > 0 && timing && timing.nextDayAt > 0) {
        return timing.today + Math.ceil((lrt - timing.nextDayAt) / DAY_SECS);
    }
    return cardEffectiveDue(card) - card.interval;
}

function isoDatesToOffsets(easyDates, baseDate, today) {
    const set = new Set();
    if (!Array.isArray(easyDates) || !baseDate) return set;
    const baseDay = dayNumberOfDate(baseDate);
    for (let i = 0; i < easyDates.length; i++) {
        const dn = dayNumberOfIso(easyDates[i]);
        if (Number.isFinite(dn)) set.add(today + (dn - baseDay));
    }
    return set;
}

function rotateNumberByK(n, k) {
    const s = String(Math.trunc(Math.abs(n)));
    const kk = ((k % s.length) + s.length) % s.length;
    if (kk === 0) return Number(s);
    return Number(s.slice(kk) + s.slice(0, kk));
}

function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function cloneRawCard(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const out = {};
    const keys = Object.keys(src);
    for (let i = 0; i < keys.length; i++) out[keys[i]] = src[keys[i]];
    return out;
}

function getDrForCard(card, cfg) {
    if (cfg && cfg.desiredRetentionOverride != null && cfg.desiredRetentionOverride > 0) {
        const v = Number(cfg.desiredRetentionOverride);
        return v > 1 ? v / 100 : v;
    }
    return cfg && cfg.desiredRetention ? cfg.desiredRetention : 0.9;
}

function easyRatiosFromConfig(cfg, settings) {
    let ratios = null;
    if (settings.weightsFromPreset && cfg && Array.isArray(cfg.easyDaysPercentages) && cfg.easyDaysPercentages.length === 7) {
        ratios = cfg.easyDaysPercentages.map(Number);
    }
    if (!ratios) {
        ratios = settings.weekdayWeights.map(function (v) {
            return normalizeFloat(v, 0, 100, 100) / 100;
        });
    }
    return ratios.map(function (v) {
        return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
    });
}

function checkReviewDistribution(actualReviews, percentages) {
    const mapped = percentages.map(function (p) {
        return p === 0 ? 0.0001 : p;
    });
    const n = actualReviews.length;
    if (n <= 1) return actualReviews.map(function () { return 1; });
    const total = actualReviews.reduce(function (a, b) { return a + b; }, 0);
    const out = [];
    for (let i = 0; i < n; i++) {
        const p = mapped[i];
        if (p === 1) {
            out.push(1);
        } else if (p === 0.0001) {
            out.push(0);
        } else {
            let otherP = 0;
            for (let j = 0; j < n; j++) if (j !== i) otherP += mapped[j];
            const otherCount = total - actualReviews[i];
            if (otherP <= 0) {
                out.push(1);
            } else if (actualReviews[i] / p >= otherCount / otherP) {
                out.push(0);
            } else {
                out.push(1);
            }
        }
    }
    return out;
}

function loadBalanceChoose(possibleIntervals, reviewCounts, lastReview, today, baseDate, easyRatios, easySpecificDueSet, rng) {
    const weights = possibleIntervals.map(function (ivl, idx) {
        const r = Number(reviewCounts[idx] || 0);
        if (r === 0) return 1;
        return (1 / Math.pow(r, 2.15)) * (1 / Math.pow(ivl, 3));
    });
    const weekdays = possibleIntervals.map(function (ivl) {
        return weekdayMondayIndex(dateForDue(baseDate, today, lastReview + ivl));
    });
    const ratios = weekdays.map(function (wd) {
        if (easyRatios && easyRatios[wd] != null && easyRatios[wd] !== undefined) return easyRatios[wd];
        return 1;
    });
    const modifiers = checkReviewDistribution(reviewCounts, ratios);
    for (let i = 0; i < possibleIntervals.length; i++) {
        if (easySpecificDueSet && easySpecificDueSet.has(lastReview + possibleIntervals[i])) modifiers[i] = 0;
    }
    let finalWeights = weights.map(function (w, idx) {
        return w * modifiers[idx];
    });
    let sum = finalWeights.reduce(function (a, b) { return a + b; }, 0);
    if (!(sum > 0)) {
        finalWeights = weights;
        sum = finalWeights.reduce(function (a, b) { return a + b; }, 0);
    }
    if (!(sum > 0)) return possibleIntervals[0];
    let r = rng() * sum;
    for (let i = 0; i < possibleIntervals.length; i++) {
        r -= finalWeights[i];
        if (r <= 0) return possibleIntervals[i];
    }
    return possibleIntervals[possibleIntervals.length - 1];
}

function chooseFuzzedInterval(opts) {
    const baseIvl = opts.baseIvl;
    if (baseIvl < 2.5) return baseIvl;
    const lastInt = Math.max(1, opts.lastInterval || 1);
    const maximumInterval = Math.max(1, opts.maximumInterval || 36500);
    let fuzz = getFuzzRange(baseIvl, lastInt, maximumInterval);
    let minIvl = fuzz[0];
    let maxIvl = fuzz[1];
    if (opts.applyEasyDays && opts.currentDue > opts.lastReview + maxIvl + 2) {
        const cur = opts.currentDue - opts.lastReview;
        fuzz = getFuzzRange(cur, lastInt, cur);
        minIvl = fuzz[0];
        maxIvl = fuzz[1];
    }
    if (opts.lastReview + maxIvl < opts.today) return Math.min(baseIvl, maxIvl);
    minIvl = Math.max(minIvl, opts.today - opts.lastReview);
    if (maxIvl < minIvl) maxIvl = minIvl;
    const possible = [];
    for (let i = minIvl; i <= maxIvl; i++) possible.push(i);
    const counts = possible.map(function (ivl) {
        const checkDue = opts.lastReview + ivl;
        if (checkDue > opts.today) return opts.dueCnt ? Number(opts.dueCnt.get(checkDue) || 0) : 0;
        return (Number(opts.dueToday) || 0) + (Number(opts.reviewedToday) || 0);
    });
    return loadBalanceChoose(
        possible,
        counts,
        opts.lastReview,
        opts.today,
        opts.baseDate,
        opts.easyRatios,
        opts.easySpecificDueDates || new Set(),
        opts.rng
    );
}

function buildLoadContext(cards, timing, configForCard, settings) {
    const today = timing.today;
    const presets = new Map();
    function keyFor(card, cfg) {
        if (cfg && cfg.presetId) return "p:" + cfg.presetId;
        return "d:" + (card.originalDeckId || card.deckId || 0);
    }
    function entryFor(card, cfg) {
        const key = keyFor(card, cfg);
        let entry = presets.get(key);
        if (!entry) {
            entry = {
                dueCnt: new Map(),
                dueToday: 0,
                reviewedToday: 0,
                easyRatios: easyRatiosFromConfig(cfg, settings),
            };
            presets.set(key, entry);
        }
        return entry;
    }
    for (let i = 0; i < cards.length; i++) {
        const card = cards[i];
        if (card.ctype !== 2 || card.queue === -1) continue;
        const cfg = configForCard(card);
        const entry = entryFor(card, cfg);
        const due = cardEffectiveDue(card);
        entry.dueCnt.set(due, (entry.dueCnt.get(due) || 0) + 1);
        if (due <= today) entry.dueToday++;
        const lrt = toNum(card.raw && card.raw.lastReviewTimeSecs, 0);
        if (lrt > 0 && timing.nextDayAt > 0 && lrt >= timing.nextDayAt - DAY_SECS) entry.reviewedToday++;
    }
    return {
        forCard: function (card, cfg) {
            return entryFor(card, cfg);
        },
        update: function (card, cfg, dueBefore, dueAfter) {
            const entry = entryFor(card, cfg);
            entry.dueCnt.set(dueBefore, Math.max(0, (entry.dueCnt.get(dueBefore) || 0) - 1));
            entry.dueCnt.set(dueAfter, (entry.dueCnt.get(dueAfter) || 0) + 1);
            if (dueBefore <= today && dueAfter > today) entry.dueToday = Math.max(0, entry.dueToday - 1);
            if (dueBefore > today && dueAfter <= today) entry.dueToday++;
        },
    };
}

function planRescheduleWithStates(cards, statesById, options) {
    const timing = options.timing;
    const configForCard = options.configForCard;
    const settings = options.settings;
    const loadCtx = options.loadCtx || null;
    const manualDueSet = options.manualDueSet || null;
    const skipManual = !options.rescheduleSetDueDate && manualDueSet && manualDueSet.size > 0 ? manualDueSet : null;
    const easySpecific = options.easySpecificDueDates || new Set();
    const updates = [];
    const changes = [];
    const affectedNoteIds = new Set();
    let stateCount = 0;
    let reviewChanged = 0;
    let skippedThreshold = 0;
    let skippedManual = 0;
    let skippedNoState = 0;
    for (let i = 0; i < cards.length; i++) {
        const card = cards[i];
        if (skipManual && skipManual.has(card.id)) {
            skippedManual++;
            continue;
        }
        let state = null;
        if (options.recompute) {
            state = statesById ? statesById.get(card.id) : null;
            if (!state || !(state.stability > 0)) {
                skippedNoState++;
                continue;
            }
        } else {
            if (!(card.stability > 0) || !card.memoryState) {
                skippedNoState++;
                continue;
            }
            state = { stability: card.stability, difficulty: card.memoryState.difficulty, decay: card.decay || 0.5 };
        }
        const raw = cloneRawCard(card.raw);
        raw.memoryState = { stability: state.stability, difficulty: state.difficulty };
        if (state.decay) raw.decay = state.decay;
        stateCount++;
        if (card.ctype === 2) {
            const cfg = configForCard(card);
            const dr = getDrForCard(card, cfg);
            const decay = Number(state.decay || raw.decay || cardDecayValue(card)) || 0.5;
            raw.desiredRetention = dr;
            let skipInterval = false;
            if (options.threshold > 0 && !(options.applyEasyDays || options.autoReschedule)) {
                const odds = dr / (1 - dr);
                const oddsLower = (1 - options.threshold) * odds;
                const drLower = oddsLower / (oddsLower + 1);
                const adjustedIvlUpper = nextInterval(state.stability, drLower, -decay);
                const oddsUpper = (1 + options.threshold) * odds;
                const drUpper = oddsUpper / (oddsUpper + 1);
                const adjustedIvlLower = nextInterval(state.stability, drUpper, -decay);
                if (card.interval >= adjustedIvlLower && card.interval <= adjustedIvlUpper) skipInterval = true;
            }
            if (!skipInterval) {
                const lastReview = lastReviewDayOf(card, timing);
                const lastInterval = Math.max(1, card.interval);
                const effectiveDue = cardEffectiveDue(card);
                const baseIvl = nextInterval(state.stability, dr, -decay);
                const rng = mulberry32(loadBalanceSeed(card, Math.round(baseIvl)));
                let newIvl = baseIvl;
                if (loadCtx) {
                    const entry = loadCtx.forCard(card, cfg);
                    newIvl = chooseFuzzedInterval({
                        baseIvl: baseIvl,
                        lastInterval: lastInterval,
                        maximumInterval: cfg.maxIvl || 36500,
                        currentDue: effectiveDue,
                        lastReview: lastReview,
                        today: timing.today,
                        baseDate: timing.baseDate,
                        applyEasyDays: !!options.applyEasyDays,
                        easySpecificDueDates: easySpecific,
                        easyRatios: entry.easyRatios,
                        dueCnt: entry.dueCnt,
                        dueToday: entry.dueToday,
                        reviewedToday: entry.reviewedToday,
                        rng: rng,
                    });
                }
                newIvl = Math.max(1, Math.round(newIvl));
                raw.interval = newIvl;
                const newDue = lastReview + newIvl;
                if (card.originalDeckId) raw.originalDue = newDue;
                else raw.due = newDue;
                raw.customData = withCustomTag(card.customData, "reschedule");
                if (loadCtx) loadCtx.update(card, cfg, effectiveDue, newDue);
                changes.push({
                    card: card,
                    oldDue: effectiveDue,
                    newDue: newDue,
                    oldIvl: card.interval,
                    newIvl: newIvl,
                    stability: state.stability,
                    difficulty: state.difficulty,
                });
                reviewChanged++;
            } else {
                skippedThreshold++;
            }
        }
        updates.push(raw);
        affectedNoteIds.add(card.noteId);
    }
    return {
        updates: updates,
        changes: changes,
        stateCount: stateCount,
        reviewChanged: reviewChanged,
        skippedThreshold: skippedThreshold,
        skippedManual: skippedManual,
        skippedNoState: skippedNoState,
        affectedNoteIds: affectedNoteIds,
    };
}

function loadBalanceSeed(card, baseIvl) {
    return (rotateNumberByK(card.id, 8) + toNum(card.raw && card.raw.reps, 0) + baseIvl) >>> 0;
}

function planScheduleBreakWithStates(cards, timing, breakDays, spreadDays, statesById) {
    const today = timing.today;
    const breakEnd = today + breakDays - 1;
    const windowEnd = today + breakDays + spreadDays - 1;
    const candidateDays = [];
    for (let d = breakEnd + 1; d <= windowEnd; d++) candidateDays.push(d);
    if (candidateDays.length === 0) {
        return { changes: [], skipped: 0, breakPeriodCards: 0, windowTotal: 0, candidateDays: [], breakEnd: breakEnd, windowEnd: windowEnd };
    }
    const candidateSet = new Set(candidateDays);
    const entries = [];
    let skipped = 0;
    let breakPeriodCards = 0;
    const baseCounts = new Map();
    for (let i = 0; i < cards.length; i++) {
        const card = cards[i];
        if (card.ctype !== 2) continue;
        if (card.queue === -1 || card.queue === 0 || card.queue === 4) continue;
        const due = cardEffectiveDue(card);
        if (due > windowEnd) continue;
        let state = null;
        if (card.memoryState && card.stability > 0) {
            state = { stability: card.stability, difficulty: card.memoryState.difficulty };
        } else if (statesById) {
            state = statesById.get(card.id) || null;
        }
        if (!state || !(state.stability > 0)) {
            skipped++;
            continue;
        }
        const lrt = lastReviewDayOf(card, timing);
        entries.push({
            card: card,
            originalDue: due,
            lastReview: lrt,
            stability: state.stability,
            originalInterval: Math.max(1, due - lrt),
        });
        if (due <= breakEnd) breakPeriodCards++;
        else if (candidateSet.has(due)) baseCounts.set(due, (baseCounts.get(due) || 0) + 1);
    }
    if (entries.length === 0) {
        return {
            changes: [],
            skipped: skipped,
            breakPeriodCards: breakPeriodCards,
            windowTotal: 0,
            candidateDays: candidateDays,
            breakEnd: breakEnd,
            windowEnd: windowEnd,
        };
    }
    const extra = breakPeriodCards;
    const quota = Math.floor(extra / candidateDays.length);
    const remainder = extra % candidateDays.length;
    const remaining = new Map();
    for (let idx = 0; idx < candidateDays.length; idx++) {
        const day = candidateDays[idx];
        remaining.set(day, (baseCounts.get(day) || 0) + quota + (idx < remainder ? 1 : 0));
    }
    const sorted = entries.slice().sort(function (a, b) {
        return a.originalInterval - b.originalInterval || a.originalDue - b.originalDue || a.card.id - b.card.id;
    });
    const changes = [];
    for (let i = 0; i < sorted.length; i++) {
        const entry = sorted[i];
        const earliest = Math.max(candidateDays[0], entry.originalDue);
        let feasible = candidateDays.filter(function (d) {
            return d >= earliest && (remaining.get(d) || 0) > 0;
        });
        if (feasible.length === 0) {
            feasible = candidateDays.filter(function (d) {
                return (remaining.get(d) || 0) > 0;
            });
        }
        if (feasible.length === 0) continue;
        let best = feasible[0];
        let bestCost = Infinity;
        for (let j = 0; j < feasible.length; j++) {
            const d = feasible[j];
            const cost = Math.abs(d - entry.originalDue) / entry.originalInterval;
            if (cost < bestCost - 1e-12 || (Math.abs(cost - bestCost) <= 1e-12 && d < best)) {
                best = d;
                bestCost = cost;
            }
        }
        remaining.set(best, (remaining.get(best) || 0) - 1);
        const newIvl = Math.max(1, best - entry.lastReview);
        const newDue = entry.lastReview + newIvl;
        changes.push({
            card: entry.card,
            oldDue: entry.originalDue,
            newDue: newDue,
            oldIvl: entry.card.interval,
            newIvl: newIvl,
        });
    }
    return {
        changes: changes,
        skipped: skipped,
        breakPeriodCards: breakPeriodCards,
        windowTotal: entries.length,
        candidateDays: candidateDays,
        breakEnd: breakEnd,
        windowEnd: windowEnd,
    };
}

function stepsLogLoss(yTrue, yPred) {
    const eps = 1e-15;
    const p = Math.max(eps, Math.min(1 - eps, yPred));
    return -(yTrue * Math.log(p) + (1 - yTrue) * Math.log(1 - p));
}

function stepsTotalLoss(points, stability) {
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
        sum += stepsLogLoss(points[i][1], powerForgettingCurve(points[i][0], stability, -0.2));
    }
    return sum;
}

function fitForgettingCurve(points, low, high, tolerance) {
    if (!points || points.length === 0) return 1;
    low = low == null ? 1 : low;
    high = high == null ? 86400 * 30 : high;
    tolerance = tolerance == null ? 0.1 : tolerance;
    while (high - low > tolerance) {
        const leftThird = low + (high - low) / 3;
        const rightThird = high - (high - low) / 3;
        const lossLeft = stepsTotalLoss(points, leftThird);
        const lossRight = stepsTotalLoss(points, rightThird);
        if (lossLeft < lossRight) high = rightThird;
        else low = leftThird;
    }
    return (high + low) / 2;
}

function computeStepsStatsResults(rowsByKind) {
    const statsDict = {};
    function add(rating, point) {
        if (!statsDict[rating]) statsDict[rating] = [];
        statsDict[rating].push(point);
    }
    const data = rowsByKind || {};
    (data.learning || []).forEach(function (row) {
        const rating = Number(row[0]);
        if (rating >= 1 && rating <= 3) add(rating, [Number(row[1]), Number(row[2])]);
    });
    (data.againThenGood || []).forEach(function (row) {
        add(4, [Number(row[0]), Number(row[1])]);
    });
    (data.goodThenAgain || []).forEach(function (row) {
        add(5, [Number(row[0]), Number(row[1])]);
    });
    (data.relearning || []).forEach(function (row) {
        add(0, [Number(row[0]), Number(row[1])]);
    });
    const results = {};
    const stability = {};
    Object.keys(statsDict).forEach(function (key) {
        const rating = Number(key);
        const points = statsDict[key].slice().sort(function (a, b) {
            return a[0] - b[0];
        });
        const n = points.length;
        if (n === 0) return;
        const deltaT = points.map(function (p) { return p[0]; });
        const recalls = points.map(function (p) { return p[1]; });
        const q1i = Math.floor(n / 4);
        const q2i = Math.floor(n / 2);
        const q3i = Math.floor((3 * n) / 4);
        const delayQ1 = n % 4 ? deltaT[q1i] : (deltaT[q1i - 1] + deltaT[q1i]) / 2;
        const delayQ2 = n % 2 ? deltaT[q2i] : (deltaT[q2i - 1] + deltaT[q2i]) / 2;
        const delayQ3 = n % 4 ? deltaT[q3i] : (deltaT[q3i - 1] + deltaT[q3i]) / 2;
        function mean(arr) {
            if (!arr.length) return NaN;
            return arr.reduce(function (a, b) { return a + b; }, 0) / arr.length;
        }
        const r1 = q1i > 0 ? mean(recalls.slice(0, q1i)) : NaN;
        const r2 = q2i > q1i ? mean(recalls.slice(q1i, q2i)) : NaN;
        const r3 = q3i > q2i ? mean(recalls.slice(q2i, q3i)) : NaN;
        const r4 = q3i < n ? mean(recalls.slice(q3i)) : NaN;
        const retention = mean(recalls);
        const delayQ1R = Math.round(delayQ1);
        const delayQ2R = Math.round(delayQ2);
        const delayQ3R = Math.round(delayQ3);
        results[rating] = {
            delayQ1: delayQ1R,
            delayQ2: delayQ2R,
            delayQ3: delayQ3R,
            r1: r1,
            r2: r2,
            r3: r3,
            r4: r4,
            retention: retention,
            count: n,
        };
        let fitPoints = points;
        if (n >= 250) {
            const iqr = delayQ3R - delayQ1R;
            const lower = delayQ1R - 1.5 * iqr;
            const upper = delayQ3R + 1.5 * iqr;
            fitPoints = points.filter(function (p) {
                return p[0] >= lower && p[0] <= upper;
            });
            if (fitPoints.length === 0) fitPoints = points;
        }
        stability[rating] = Math.round(fitForgettingCurve(fitPoints));
    });
    return { stats: results, stability: stability };
}

function formatStepTime(seconds) {
    if (!Number.isFinite(seconds)) return "";
    const h = Math.round(seconds / 3600);
    const m = Math.round(seconds / 60);
    if (h > 5) return Math.round(h) + "h";
    if (m > 5) return Math.round(m) + "m";
    return Math.round(seconds) + "s";
}

function computeStepsRecommendation(stats, stability, desiredRetention) {
    const st = stats || {};
    const s = stability || {};
    function countOf(r) {
        return st[r] && st[r].count ? st[r].count : 0;
    }
    const DECAY = -0.5;
    const FACTOR = Math.pow(0.9, 1 / DECAY) - 1;
    const dr = normalizeFloat(desiredRetention, 0.7, 0.98, 0.9);
    const factor = (1 / FACTOR) * (Math.pow(dr, 1 / DECAY) - 1);
    const cutoff = 86400 / 2;
    function calc(stab) {
        if (!(stab > 0)) return "";
        const step = stab * factor;
        if (!(step < cutoff)) return "";
        return formatStepTime(Math.max(step, 1));
    }
    const c0 = countOf(0);
    const c1 = countOf(1);
    const c2 = countOf(2);
    const c3 = countOf(3);
    const c4 = countOf(4);
    const step1 = calc(s[1]);
    const candidates = [];
    if (c2 >= 100) candidates.push(s[2] * 2 - s[1]);
    if (c3 >= 100) candidates.push(s[3]);
    if (c4 >= 100) candidates.push(s[4]);
    let step2 = "";
    if (candidates.length > 0) step2 = calc(Math.max(Math.min.apply(null, candidates), s[1]));
    const learningStep2Count = (c2 + c3 + c4) / 3;
    let learningText;
    if (c1 < 100) learningText = "Not enough samples (first Again needs at least 100 samples)";
    else if (learningStep2Count < 100) learningText = step1 || "Keep empty";
    else if (!step1 && !step2) learningText = "No learning steps needed (keep empty)";
    else learningText = (step1 + " " + step2).trim();
    const relearnStep = calc(s[0]);
    let relearningText;
    if (c0 < 100) relearningText = "Not enough samples (relearning needs at least 100 samples)";
    else if (!relearnStep) relearningText = "No relearning steps needed";
    else relearningText = relearnStep;
    return { learningText: learningText, relearningText: relearningText, desiredRetention: dr };
}

export default async function setup(ankiApi) {
    const api = ankiApi;
    if (typeof document === "undefined") return function () {};

    // Idempotent setup: remove any stale nodes left by a previous instance.
    try {
        const stale = document.querySelectorAll('[data-awp="fsrs-helper"]');
        for (let i = 0; i < stale.length; i++) stale[i].remove();
    } catch (err) {
        /* ignore */
    }

    const state = {
        settings: loadSettings(),
        panelOpen: false,
        busy: false,
        busyText: "",
        preview: null,
        previewAck: false,
        previewAckFor: null,
        message: null,
        stats: null,
        statsError: null,
        steps: null,
        stepsError: null,
        syncSnapshot: null,
        syncSnapshotPromise: null,
        syncWork: false,
        autoWork: false,
        autoTimer: null,
        dsrEl: null,
        dsrCardId: 0,
        dsrToken: 0,
        statsInjectDirty: false,
        scope: {
            loading: false,
            loaded: false,
            error: "",
            today: 0,
            nextDayAt: 0,
            baseDate: null,
            deckId: 0,
            deckName: "",
        },
        configCache: new Map(),
        layer: null,
        coreUnavailable: false,
    };
    let disposed = false;
    let fab = null;
    let bodyObserver = null;
    let rootObserver = null;
    let observedRoot = null;
    let rafId = 0;
    let scopePromise = null;
    let openReturnFocus = null;
    const subscriptions = [];
    let dsrCache = new Map();
    let dsrTimingCache = { at: 0, today: 0, nextDayAt: 0 };
    let statsInjectRoot = null;
    let statsInjectKey = "";
    let statsInjectTimer = null;
    let statsInjectToken = 0;
    let statsInjectScheduled = false;
    let browserCellCache = new Map();
    let browserInjectTimer = null;
    let browserInjectInFlight = false;
    let browserInjectQueued = false;
    let browserBaseWidth = 0;
    let browserSortCache = new Map();
    let browserSortState = { key: "", dir: "", mode: "" };
    let statsMenuObserver = null;

    /* ======================================================================
     * DOM helpers
     * ====================================================================== */

    function h(tag, props) {
        const el = document.createElement(tag);
        if (props) {
            const keys = Object.keys(props);
            for (let i = 0; i < keys.length; i++) {
                const key = keys[i];
                const val = props[key];
                if (val == null || val === false) continue;
                if (key === "class") el.className = String(val);
                else if (key === "text") el.textContent = String(val);
                else if (key === "style" && typeof val === "object") Object.assign(el.style, val);
                else if (key === "dataset" && typeof val === "object") Object.assign(el.dataset, val);
                else if (key.slice(0, 2) === "on" && typeof val === "function") {
                    el.addEventListener(key.slice(2).toLowerCase(), val);
                } else if (key === "checked" || key === "disabled" || key === "selected" || key === "hidden") {
                    el[key] = !!val;
                } else if (key === "value") el.value = String(val);
                else if (val === true) el.setAttribute(key, "");
                else el.setAttribute(key, String(val));
            }
        }
        for (let i = 2; i < arguments.length; i++) appendChild(el, arguments[i]);
        return el;
    }

    function appendChild(el, child) {
        if (child == null || child === false) return;
        if (Array.isArray(child)) {
            for (let i = 0; i < child.length; i++) appendChild(el, child[i]);
            return;
        }
        if (typeof child === "string" || typeof child === "number") {
            el.appendChild(document.createTextNode(String(child)));
            return;
        }
        if (child && typeof child === "object" && typeof child.nodeType === "number") {
            el.appendChild(child);
        }
    }

    function errorText(err) {
        if (!err) return "Unknown error";
        if (typeof err === "string") return err.slice(0, 400);
        const msg = err.message || err.error || "";
        return msg ? String(msg).slice(0, 400) : "Unknown error";
    }

    function persistSettings() {
        return saveSettings(state.settings);
    }

    /* ======================================================================
     * Core RPC helpers
     * ====================================================================== */

    async function rpc(service, method, request) {
        if (state.coreUnavailable || !api || typeof api.rpc !== "function") {
            throw new Error(CORE_UNAVAILABLE_TEXT);
        }
        try {
            const result = await api.rpc(service, method, request);
            state.coreUnavailable = false;
            return result;
        } catch (err) {
            let coreAvailable = true;
            try {
                coreAvailable = !!api.anki;
            } catch (e) {
                coreAvailable = false;
            }
            if (!coreAvailable) {
                state.coreUnavailable = true;
                throw new Error(CORE_UNAVAILABLE_TEXT);
            }
            throw err;
        }
    }

    async function getTiming() {
        const res = await rpc("SchedulerService", "SchedTimingToday", {});
        const rawToday = res && (res.daysElapsed != null ? res.daysElapsed : res.days_elapsed);
        const rawNext = res && (res.nextDayAt != null ? res.nextDayAt : res.next_day_at);
        return {
            today: clampInt(rawToday, 0, 100000000, 0),
            nextDayAt: Number(rawNext || 0),
        };
    }

    function computeBaseDate(timing) {
        if (timing && timing.nextDayAt > 0) {
            const raw = new Date((timing.nextDayAt - DAY_SECS) * 1000);
            return new Date(raw.getFullYear(), raw.getMonth(), raw.getDate());
        }
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }

    async function getCurrentDeckSafe() {
        try {
            const d = await rpc("DecksService", "GetCurrentDeck", {});
            const rawId = d && (d.id != null ? d.id : d.deckId);
            const id = Number(rawId || 0);
            return {
                id: Number.isFinite(id) ? id : 0,
                name: d && typeof d.name === "string" ? d.name : "",
            };
        } catch (err) {
            return null;
        }
    }

    function domCurrentDeck() {
        try {
            const row = document.querySelector(".deck-row.is-current[data-deck-id]");
            if (!row) return null;
            const id = Number(row.getAttribute("data-deck-id") || 0);
            const link = row.querySelector("[data-testid^='deck-link-']");
            const name = link ? link.getAttribute("title") || link.textContent || "" : "";
            return { id: Number.isFinite(id) ? id : 0, name: String(name).trim() };
        } catch (err) {
            return null;
        }
    }

    async function resolveDeckNameById(id) {
        try {
            const root = await rpc("DecksService", "DeckTree", { now: Math.floor(Date.now() / 1000) });
            function walk(node, prefix) {
                if (!node) return "";
                const seg = typeof node.name === "string" ? node.name : "";
                const full = prefix ? prefix + "::" + seg : seg;
                const nid = Number(node.deckId != null ? node.deckId : node.id);
                if (Number.isFinite(nid) && nid === id && full) return full;
                const children = Array.isArray(node.children) ? node.children : [];
                for (let i = 0; i < children.length; i++) {
                    const hit = walk(children[i], full);
                    if (hit) return hit;
                }
                return "";
            }
            return walk(root, "");
        } catch (err) {
            return "";
        }
    }

    function refreshScopeInfo(force) {
        if (scopePromise) return scopePromise;
        state.scope.loading = true;
        state.scope.error = "";
        if (!disposed && state.panelOpen) render();
        scopePromise = (async function () {
            try {
                const timing = await getTiming();
                let deck = await getCurrentDeckSafe();
                const dom = domCurrentDeck();
                if ((!deck || !deck.id) && dom) deck = { id: dom.id, name: dom.name };
                if (deck && deck.id && !deck.name) {
                    const resolved = await resolveDeckNameById(deck.id);
                    if (resolved) deck.name = resolved;
                    if (!deck.name && dom && dom.id === deck.id) deck.name = dom.name;
                }
                if (force) state.configCache.clear();
                state.scope.loading = false;
                state.scope.loaded = true;
                state.scope.error = "";
                state.scope.today = timing.today;
                state.scope.nextDayAt = timing.nextDayAt;
                state.scope.baseDate = computeBaseDate(timing);
                state.scope.deckId = deck && deck.id ? deck.id : 0;
                state.scope.deckName = deck && deck.name ? deck.name : "";
            } catch (err) {
                state.scope.loading = false;
                state.scope.error = errorText(err);
            }
        })().finally(function () {
            scopePromise = null;
            if (!disposed && state.panelOpen) render();
        });
        return scopePromise;
    }

    async function ensureScopeReady() {
        if (!state.scope.loaded || state.scope.error) await refreshScopeInfo();
        if (state.scope.error) throw new Error(state.scope.error);
        if (state.settings.scope === "current" && !state.scope.deckId && !state.scope.deckName) {
            throw new Error("Current deck not found. Select a deck in the deck browser and try again, or change the scope to \"All decks\".");
        }
        const timing = await getTiming();
        const baseDate = computeBaseDate(timing);
        state.scope.today = timing.today;
        state.scope.nextDayAt = timing.nextDayAt;
        state.scope.baseDate = baseDate;
        state.scope.loaded = true;
        return { today: timing.today, nextDayAt: timing.nextDayAt, baseDate: baseDate };
    }

    function currentSearch() {
        if (state.settings.scope === "all") return "";
        if (state.scope.deckName) return 'deck:"' + escapeSearchValue(state.scope.deckName) + '"';
        if (state.scope.deckId) return "did:" + state.scope.deckId;
        return "";
    }

    function getDeckConfig(deckId) {
        if (!deckId) return Promise.resolve(null);
        if (state.configCache.has(deckId)) return state.configCache.get(deckId);
        const promise = (async function () {
            try {
                const deck = await rpc("DecksService", "GetDeck", { did: deckId });
                const normal = deck && deck.normal ? deck.normal : null;
                const rawConfigId = normal && (normal.configId != null ? normal.configId : normal.config_id);
                const configId = Number(rawConfigId || 0);
                if (!configId) {
                    state.configCache.delete(deckId);
                    return null;
                }
                const cfg = await rpc("DeckConfigService", "GetDeckConfig", { dcid: configId });
                const c = cfg && cfg.config ? cfg.config : {};
                const rawMax = c.maximumReviewInterval != null ? c.maximumReviewInterval : c.maximum_review_interval;
                const rawDr = c.desiredRetention != null ? c.desiredRetention : c.desired_retention;
                const overrideDr = normal && normal.desiredRetention != null ? Number(normal.desiredRetention) : null;
                return {
                    configId: configId,
                    name: cfg && typeof cfg.name === "string" ? cfg.name : "",
                    maximumReviewInterval: clampInt(rawMax, 1, 100000, 36500),
                    desiredRetention: Number(rawDr) || 0.9,
                    desiredRetentionOverride: Number.isFinite(overrideDr) && overrideDr > 0 ? overrideDr : null,
                    easyDaysPercentages: Array.isArray(c.easyDaysPercentages)
                        ? c.easyDaysPercentages.map(function (v) {
                              return Number(v);
                          })
                        : [],
                    fsrsParams:
                        Array.isArray(c.fsrsParams6) && c.fsrsParams6.length > 0
                            ? c.fsrsParams6.map(Number)
                            : Array.isArray(c.fsrsParams5) && c.fsrsParams5.length > 0
                              ? c.fsrsParams5.map(Number)
                              : Array.isArray(c.fsrsParams4) && c.fsrsParams4.length > 0
                                ? c.fsrsParams4.map(Number)
                                : [],
                };
            } catch (err) {
                state.configCache.delete(deckId);
                return null;
            }
        })();
        state.configCache.set(deckId, promise);
        return promise;
    }

    async function buildConfigLookup(cards) {
        const ids = [];
        const seen = new Set();
        for (let i = 0; i < cards.length; i++) {
            const id = cards[i].originalDeckId || cards[i].deckId;
            if (id && !seen.has(id)) {
                seen.add(id);
                ids.push(id);
            }
        }
        const map = new Map();
        const limited = ids.slice(0, 80);
        for (let i = 0; i < limited.length; i += 6) {
            const chunk = limited.slice(i, i + 6);
            const results = await Promise.all(
                chunk.map(async function (id) {
                    return [id, await getDeckConfig(id)];
                })
            );
            for (let j = 0; j < results.length; j++) map.set(results[j][0], results[j][1]);
        }
        return function (card) {
            const id = card.originalDeckId || card.deckId;
            const cfg = map.get(id) || null;
            return {
                presetId: cfg && cfg.configId ? cfg.configId : 0,
                maxIvl: cfg && cfg.maximumReviewInterval ? cfg.maximumReviewInterval : 36500,
                desiredRetention: cfg && cfg.desiredRetention ? cfg.desiredRetention : 0.9,
                desiredRetentionOverride: cfg && cfg.desiredRetentionOverride != null ? cfg.desiredRetentionOverride : null,
                easyDaysPercentages: cfg && Array.isArray(cfg.easyDaysPercentages) ? cfg.easyDaysPercentages : [],
            };
        };
    }

    async function fetchSearchIds(search) {
        const res = await rpc("SearchService", "SearchCards", { search: search });
        const ids = res && Array.isArray(res.ids) ? res.ids : [];
        const out = [];
        for (let i = 0; i < ids.length; i++) {
            const n = Number(ids[i]);
            if (Number.isFinite(n) && n > 0) out.push(n);
        }
        return out;
    }

    async function fetchCardsByIds(ids) {
        const collected = [];
        for (let i = 0; i < ids.length; i += FETCH_BATCH) {
            const chunk = ids.slice(i, i + FETCH_BATCH);
            const res = await rpc("NotesService", "GetNotesAndCards", { nids: [], cids: chunk });
            const rawCards = res && Array.isArray(res.cards) ? res.cards : [];
            for (let j = 0; j < rawCards.length; j++) {
                const raw = rawCards[j];
                if (raw && raw.id != null) collected.push(normalizeCard(raw));
            }
        }
        const byId = new Map();
        for (let i = 0; i < collected.length; i++) byId.set(collected[i].id, collected[i]);
        const ordered = [];
        for (let i = 0; i < ids.length; i++) {
            const c = byId.get(ids[i]);
            if (c) ordered.push(c);
        }
        return ordered;
    }

    async function loadScopeCards() {
        const base = currentSearch();
        if (state.settings.scope === "current" && !base) {
            throw new Error("Current deck not found; cannot determine the search scope.");
        }
        const search = (base ? base + " " : "") + "is:review";
        const ids = await fetchSearchIds(search);
        if (ids.length === 0) return [];
        if (ids.length > MAX_SCOPE_CARDS) {
            throw new Error(
                "Too many review cards in scope (" + ids.length + " cards, limit " + MAX_SCOPE_CARDS + "). Narrow to a specific deck and try again."
            );
        }
        return await fetchCardsByIds(ids);
    }

    function buildUpdateRaw(change, tag) {
        const c = change.card;
        const raw = {};
        const src = c.raw && typeof c.raw === "object" ? c.raw : {};
        const keys = Object.keys(src);
        for (let i = 0; i < keys.length; i++) raw[keys[i]] = src[keys[i]];
        raw.interval = Math.max(1, Math.round(change.newIvl));
        const due = Math.round(change.newDue);
        if (c.originalDeckId) raw.originalDue = due;
        else raw.due = due;
        if (tag) raw.customData = withCustomTag(c.customData, tag);
        return raw;
    }

    async function applyCardUpdates(changes, tag, onProgress) {
        const raws = [];
        for (let i = 0; i < changes.length; i++) raws.push(buildUpdateRaw(changes[i], tag));
        let batches = 0;
        for (let i = 0; i < raws.length; i += UPDATE_BATCH) {
            const chunk = raws.slice(i, i + UPDATE_BATCH);
            await rpc("CardsService", "UpdateCards", { cards: chunk });
            batches++;
            if (onProgress) onProgress(Math.min(raws.length, i + UPDATE_BATCH), raws.length);
        }
        return { changed: raws.length, batches: batches };
    }

    async function applySetDueDate(changes, days, onProgress) {
        const ids = [];
        for (let i = 0; i < changes.length; i++) ids.push(changes[i].card.id);
        let batches = 0;
        for (let i = 0; i < ids.length; i += UPDATE_BATCH) {
            const chunk = ids.slice(i, i + UPDATE_BATCH);
            await rpc("SchedulerService", "SetDueDate", { cardIds: chunk, days: String(days) });
            batches++;
            if (onProgress) onProgress(Math.min(ids.length, i + UPDATE_BATCH), ids.length);
        }
        return { changed: ids.length, batches: batches };
    }

    /* ======================================================================
     * Database RPC helpers (AnkidroidService.RunDbCommand)
     * Response bytes decoded from Uint8Array / Buffer / base64 / raw string.
     * ====================================================================== */

    function bytesToString(value) {
        if (value == null) return "";
        if (typeof value === "string") {
            const trimmed = value.trim();
            if (trimmed.startsWith("{") || trimmed.startsWith("[") || trimmed === "null") return value;
            if (typeof atob === "function") {
                try {
                    const bin = atob(value);
                    const bytes = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                    return new TextDecoder().decode(bytes);
                } catch (err) {
                    /* fall through */
                }
            }
            return value;
        }
        if (typeof TextDecoder !== "undefined") {
            try {
                if (value instanceof Uint8Array) return new TextDecoder().decode(value);
                if (Array.isArray(value)) return new TextDecoder().decode(new Uint8Array(value));
                if (value && value.type === "Buffer" && Array.isArray(value.data)) {
                    return new TextDecoder().decode(new Uint8Array(value.data));
                }
                if (value && typeof value.length === "number") return new TextDecoder().decode(new Uint8Array(value));
            } catch (err) {
                /* ignore */
            }
        }
        return "";
    }

    function stringToBytes(str) {
        if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(str);
        const bytes = [];
        for (let i = 0; i < str.length; i++) bytes.push(str.charCodeAt(i) & 0xff);
        return bytes;
    }

    async function dbRun(request) {
        const payload = JSON.stringify(request);
        let res;
        try {
            res = await rpc("AnkidroidService", "RunDbCommand", { json: stringToBytes(payload) });
        } catch (err) {
            const msg = errorText(err);
            if (/unknown service|unknown method|unavailable|not ready|no core/i.test(msg)) {
                throw new Error("This core does not support the database query interface (AnkidroidService.RunDbCommand): " + msg);
            }
            throw err instanceof Error ? err : new Error("Database query failed (AnkidroidService.RunDbCommand): " + msg);
        }
        let raw = res;
        if (
            res &&
            typeof res === "object" &&
            !(res instanceof Uint8Array) &&
            !Array.isArray(res) &&
            res.json !== undefined
        ) {
            raw = res.json;
        }
        const text = bytesToString(raw);
        if (!text) return null;
        try {
            return JSON.parse(text);
        } catch (err) {
            return null;
        }
    }

    async function dbQuery(sql, args) {
        const res = await dbRun({ kind: "query", sql: sql, args: args || [], first_row_only: false });
        if (Array.isArray(res)) return res;
        if (res && Array.isArray(res.rows)) return res.rows;
        return [];
    }

    async function dbExecuteMany(sql, argRows) {
        await dbRun({ kind: "begin" });
        try {
            await dbRun({ kind: "executemany", sql: sql, args: argRows });
            await dbRun({ kind: "commit" });
        } catch (err) {
            try {
                await dbRun({ kind: "rollback" });
            } catch (e) {
                /* ignore rollback failure */
            }
            throw err;
        }
    }

    async function loadCardsForSearch(search) {
        const ids = await fetchSearchIds(search);
        if (ids.length === 0) return [];
        if (ids.length > MAX_SCOPE_CARDS) {
            throw new Error(
                "Too many cards in scope (" + ids.length + " cards, limit " + MAX_SCOPE_CARDS + "). Narrow to a specific deck and try again."
            );
        }
        return await fetchCardsByIds(ids);
    }

    async function loadDeckTreeMeta() {
        const root = await rpc("DecksService", "DeckTree", { now: Math.floor(Date.now() / 1000) });
        const out = [];
        function walk(node, prefix) {
            if (!node) return;
            const seg = typeof node.name === "string" ? node.name : "";
            const full = prefix ? prefix + "::" + seg : seg;
            const id = Number(node.deckId != null ? node.deckId : node.id);
            if (Number.isFinite(id) && id) out.push({ id: id, name: full, filtered: !!node.filtered });
            const children = Array.isArray(node.children) ? node.children : [];
            for (let i = 0; i < children.length; i++) walk(children[i], full);
        }
        walk(root, "");
        return out;
    }

    function deckIdsUnder(meta, rootId) {
        const root = meta.find(function (n) {
            return n.id === rootId;
        });
        if (!root) return rootId ? [rootId] : [];
        return meta
            .filter(function (n) {
                return n.name === root.name || n.name.indexOf(root.name + "::") === 0;
            })
            .map(function (n) {
                return n.id;
            });
    }

    async function computeMemoryStates(cards, onProgress) {
        const map = new Map();
        let okCount = 0;
        let firstError = null;
        for (let i = 0; i < cards.length; i++) {
            const card = cards[i];
            try {
                const resp = await rpc("SchedulerService", "ComputeMemoryState", { cid: card.id });
                okCount++;
                const st = resp && resp.state ? resp.state : null;
                if (st && Number(st.stability) > 0) {
                    map.set(card.id, {
                        stability: Number(st.stability),
                        difficulty: Number(st.difficulty),
                        decay: resp.decay != null ? Number(resp.decay) : null,
                        desiredRetention: resp.desiredRetention != null ? Number(resp.desiredRetention) : null,
                    });
                } else {
                    map.set(card.id, null);
                }
            } catch (err) {
                if (!firstError) firstError = err;
                map.set(card.id, null);
            }
            if (onProgress && (i % 10 === 9 || i === cards.length - 1)) onProgress(i + 1, cards.length);
        }
        if (cards.length > 0 && okCount === 0 && firstError) throw firstError;
        return map;
    }

    async function applyRawUpdates(raws, onProgress) {
        let batches = 0;
        for (let i = 0; i < raws.length; i += UPDATE_BATCH) {
            const chunk = raws.slice(i, i + UPDATE_BATCH);
            await rpc("CardsService", "UpdateCards", { cards: chunk });
            batches++;
            if (onProgress) onProgress(Math.min(raws.length, i + UPDATE_BATCH), raws.length);
        }
        return { changed: raws.length, batches: batches };
    }

    async function loadManualDueSet() {
        try {
            const rows = await dbQuery(
                "SELECT cid FROM revlog GROUP BY cid HAVING MAX(CASE WHEN type = 4 THEN id ELSE NULL END) = MAX(id)",
                []
            );
            const set = new Set();
            for (let i = 0; i < rows.length; i++) {
                const n = Number(rows[i][0]);
                if (Number.isFinite(n)) set.add(n);
            }
            return set;
        } catch (err) {
            return null;
        }
    }

    async function loadRecentReviewedSet(timing) {
        const days = clampInt(state.settings.daysToReschedule, 1, 365, 7);
        const baseSec = timing.nextDayAt > 0 ? timing.nextDayAt : Math.floor(Date.now() / 1000);
        const cutoffSec = baseSec - (days + 1) * DAY_SECS;
        try {
            const rows = await dbQuery(
                "SELECT DISTINCT cid FROM revlog WHERE id >= ? AND ease > 0 AND (type < 3 OR factor != 0)",
                [cutoffSec * 1000]
            );
            const set = new Set();
            for (let i = 0; i < rows.length; i++) {
                const n = Number(rows[i][0]);
                if (Number.isFinite(n)) set.add(n);
            }
            return { set: set, approx: false, cutoffSec: cutoffSec };
        } catch (err) {
            return { set: new Set(), approx: true, cutoffSec: cutoffSec };
        }
    }

    async function fetchAllCardsForIds(ids) {
        if (!ids || ids.length === 0) return [];
        return await fetchCardsByIds(ids);
    }

    async function loadNoteIdsForCards(cids) {
        const out = new Set();
        if (!cids || cids.length === 0) return out;
        const cards = await fetchCardsByIds(cids.slice(0, 5000));
        for (let i = 0; i < cards.length; i++) if (cards[i].noteId) out.add(cards[i].noteId);
        return out;
    }

    async function applyDisperseForNotes(noteIds, onProgress) {
        const nids = Array.from(noteIds || []);
        if (nids.length === 0) return { changed: 0, batches: 0, notes: 0 };
        const cards = [];
        for (let start = 0; start < nids.length; start += 500) {
            const res = await rpc("NotesService", "GetNotesAndCards", { nids: nids.slice(start, start + 500), cids: [] });
            const rawCards = res && Array.isArray(res.cards) ? res.cards : [];
            for (let i = 0; i < rawCards.length; i++) {
                if (rawCards[i] && rawCards[i].id != null) cards.push(normalizeCard(rawCards[i]));
            }
        }
        if (cards.length === 0) return { changed: 0, batches: 0, notes: 0 };
        const configForCard = await buildConfigLookup(cards);
        const t = await getTiming();
        const timing = { today: t.today, nextDayAt: t.nextDayAt, baseDate: computeBaseDate(t) };
        const plan = planDisperse(cards, timing, configForCard);
        if (plan.changes.length === 0) return { changed: 0, batches: 0, notes: 0 };
        const r = await applyCardUpdates(plan.changes, "disperse", onProgress);
        return { changed: r.changed, batches: r.batches, notes: plan.notesAffected };
    }

    /* ======================================================================
     * Panel builders
     * ====================================================================== */

    function buildTable(columns, rows, moreLabel) {
        const headCells = columns.map(function (col) {
            return h("th", { text: col });
        });
        const bodyRows = rows.map(function (row) {
            return h(
                "tr",
                null,
                row.map(function (cell) {
                    return h("td", { text: String(cell) });
                })
            );
        });
        return h(
            "div",
            { class: "awp-fsrs-helper-table-wrap" },
            h("table", { class: "awp-fsrs-helper-table" }, h("thead", null, h("tr", null, headCells)), h("tbody", null, bodyRows)),
            moreLabel ? h("div", { class: "awp-fsrs-helper-more", text: moreLabel }) : null
        );
    }

    function sampleChangeRows(changes, limit, timing) {
        const rows = [];
        const count = Math.min(changes.length, limit);
        for (let i = 0; i < count; i++) {
            const ch = changes[i];
            rows.push([
                String(ch.card.id),
                formatDate(dateForDue(timing.baseDate, timing.today, ch.oldDue)),
                formatDate(dateForDue(timing.baseDate, timing.today, ch.newDue)),
                String(ch.oldIvl),
                String(ch.newIvl),
            ]);
        }
        return { rows: rows, more: Math.max(0, changes.length - count) };
    }

    function buildPreviewEl(preview) {
        const moreLabel = preview.more > 0 ? "…and " + preview.more + " more not listed" : "";
        if (preview.ackText && state.previewAckFor !== preview) {
            state.previewAckFor = preview;
            state.previewAck = false;
        }
        const warningText =
            preview.warning ||
            "This will modify deck data. Confirm the scope and count; after execution you can undo in the main window with Ctrl+Z (if updates are split into batches, each batch takes one undo entry).";
        const confirmBtn = h(
            "button",
            {
                class: preview.danger ? "awp-fsrs-helper-btn is-danger" : "awp-fsrs-helper-btn is-primary",
                type: "button",
                "data-action": "confirm-preview",
                disabled: state.busy || (!!preview.ackText && !state.previewAck),
                onClick: function () {
                    void confirmPreview();
                },
            },
            preview.confirmLabel || "Confirm"
        );
        let ackRow = null;
        if (preview.ackText) {
            const box = h("input", { type: "checkbox", checked: !!state.previewAck, "data-role": "preview-ack" });
            box.addEventListener("change", function () {
                state.previewAck = !!box.checked;
                confirmBtn.disabled = state.busy || !state.previewAck;
            });
            ackRow = h("label", { class: "awp-fsrs-helper-ack" }, box, " " + preview.ackText);
        }
        return h(
            "section",
            { class: "awp-fsrs-helper-preview", "data-awp-preview": preview.kind },
            h("div", { class: "awp-fsrs-helper-preview-title", text: "Confirm action: " + preview.title }),
            h("div", { class: "awp-fsrs-helper-preview-summary", text: preview.summary }),
            h("div", {
                class: "awp-fsrs-helper-warning",
                text: warningText,
            }),
            preview.rows.length ? buildTable(preview.columns, preview.rows, moreLabel) : null,
            ackRow,
            h(
                "div",
                { class: "awp-fsrs-helper-actions" },
                confirmBtn,
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        "data-action": "cancel-preview",
                        disabled: state.busy,
                        onClick: function () {
                            if (state.busy) return;
                            state.preview = null;
                            state.previewAckFor = null;
                            state.previewAck = false;
                            state.message = null;
                            render();
                        },
                    },
                    "Cancel"
                )
            )
        );
    }

    function buildStatsEl() {
        if (state.statsError) {
            return h("div", {
                class: "awp-fsrs-helper-message",
                "data-tone": "error",
                role: "status",
                text: "Failed to load stats: " + state.statsError,
            });
        }
        if (!state.stats) {
            return h("div", { class: "awp-fsrs-helper-hint", text: "Stats not loaded yet; click \"Load Stats\" to read the future due distribution." });
        }
        const stats = state.stats;
        const map = stats.map || {};
        const horizon = stats.horizon;
        const weights = state.settings.weekdayWeights;
        const maxWeight = Math.max.apply(null, weights);
        let total = 0;
        let maxCount = 0;
        const rows = [];
        for (let offset = 0; offset <= horizon; offset++) {
            const count = Number(map[offset] || 0);
            total += count;
            if (count > maxCount) maxCount = count;
            const date = dateForDue(stats.baseDate, stats.today, stats.today + offset);
            const wd = weekdayMondayIndex(date);
            rows.push({
                offset: offset,
                date: date,
                weekday: WEEKDAY_NAMES[wd],
                count: count,
                isEasy: weights[wd] < maxWeight,
            });
        }
        let backlog = 0;
        const keys = Object.keys(map);
        for (let i = 0; i < keys.length; i++) {
            const k = Number(keys[i]);
            if (k < 0) backlog += Number(map[keys[i]]) || 0;
        }
        const todayCount = Number(map[0] || 0);
        const tomorrowCount = Number(map[1] || 0);
        const avg = (total / (horizon + 1)).toFixed(1);
        const parts = [
            "Next " + horizon + " days: " + total + " cards",
            "Today " + todayCount,
            "Tomorrow " + tomorrowCount,
            "Daily average " + avg,
        ];
        if (stats.haveBacklog || backlog > 0) parts.push("Backlog " + backlog);
        if (stats.dailyLoad) parts.push("Daily load " + stats.dailyLoad);
        const summaryText = parts.join(" · ");
        const bodyRows = rows.map(function (r) {
            const label = formatDate(r.date) + (r.offset === 0 ? " (today)" : r.offset === 1 ? " (tomorrow)" : "");
            const pct = maxCount > 0 ? Math.max(0, Math.round((r.count / maxCount) * 100)) : 0;
            return h(
                "tr",
                { class: r.isEasy ? "is-easy" : "", "data-offset": String(r.offset) },
                h("td", { text: label }),
                h("td", { text: r.weekday }),
                h("td", { text: String(r.count) }),
                h(
                    "td",
                    null,
                    h(
                        "div",
                        { class: "awp-fsrs-helper-bar-wrap" },
                        h("div", { class: "awp-fsrs-helper-bar", style: { width: pct + "%" } })
                    )
                ),
                h("td", null, r.isEasy ? h("span", { class: "awp-fsrs-helper-tag", text: "Easy day" }) : null)
            );
        });
        const table = h(
            "table",
            { class: "awp-fsrs-helper-table awp-fsrs-helper-stats-table" },
            h(
                "thead",
                null,
                h(
                    "tr",
                    null,
                    ["Date", "Weekday", "Due", "Distribution", ""].map(function (col) {
                        return h("th", { text: col });
                    })
                )
            ),
            h("tbody", null, bodyRows)
        );
        return h(
            "div",
            { class: "awp-fsrs-helper-stats" },
            h("div", { class: "awp-fsrs-helper-stats-summary", text: summaryText }),
            h("div", { class: "awp-fsrs-helper-table-wrap awp-fsrs-helper-stats-wrap" }, table)
        );
    }

    function numberInput(key, min, max, step, label) {
        const input = h("input", {
            class: "awp-fsrs-helper-input",
            type: "number",
            min: String(min),
            max: String(max),
            step: String(step || 1),
            value: String(state.settings[key]),
            "aria-label": label,
            "data-setting": key,
        });
        input.addEventListener("input", function () {
            const v = Number(input.value);
            if (Number.isFinite(v)) state.settings[key] = v;
        });
        input.addEventListener("change", function () {
            const v = clampInt(input.value, min, max, state.settings[key]);
            state.settings[key] = v;
            input.value = String(v);
            persistSettings();
            if (key === "matureIvl") {
                state.statsInjectDirty = true;
                scheduleStatsInjection();
            }
        });
        return input;
    }

    function weightInput(index) {
        const input = h("input", {
            class: "awp-fsrs-helper-input awp-fsrs-helper-weight-input",
            type: "number",
            min: "0",
            max: "100",
            step: "10",
            value: String(state.settings.weekdayWeights[index]),
            "aria-label": WEEKDAY_NAMES[index] + " weight",
            "data-weekday": String(index),
        });
        input.addEventListener("input", function () {
            const v = Number(input.value);
            if (Number.isFinite(v)) {
                state.settings.weekdayWeights[index] = v;
                state.settings.weightsFromPreset = false;
            }
        });
        input.addEventListener("change", function () {
            const v = clampInt(input.value, 0, 100, 100);
            state.settings.weekdayWeights[index] = v;
            state.settings.weightsFromPreset = false;
            input.value = String(v);
            persistSettings();
        });
        return input;
    }

    function modeRadio(groupName, value, settingsKey) {
        const input = h("input", {
            type: "radio",
            name: groupName,
            value: value,
            checked: state.settings[settingsKey] === value,
        });
        input.addEventListener("change", function () {
            if (input.checked) {
                state.settings[settingsKey] = value;
                persistSettings();
            }
        });
        return input;
    }

    function floatInput(key, min, max, step, label) {
        const input = h("input", {
            class: "awp-fsrs-helper-input",
            type: "number",
            min: String(min),
            max: String(max),
            step: String(step || 0.01),
            value: String(state.settings[key]),
            "aria-label": label,
            "data-setting": key,
        });
        input.addEventListener("input", function () {
            const v = Number(input.value);
            if (Number.isFinite(v)) state.settings[key] = v;
        });
        input.addEventListener("change", function () {
            const v = normalizeFloat(input.value, min, max, state.settings[key]);
            state.settings[key] = v;
            input.value = String(v);
            persistSettings();
        });
        return input;
    }

    function checkboxInput(key, label) {
        const input = h("input", { type: "checkbox", checked: !!state.settings[key], "data-setting": key });
        input.addEventListener("change", function () {
            state.settings[key] = !!input.checked;
            persistSettings();
            if (key === "displayMemoryState" && !input.checked) hideDsr();
            if (key === "showTrueRetention" || key === "fsrsStats" || key === "showStepsStats") {
                state.statsInjectDirty = true;
                scheduleStatsInjection();
            }
        });
        return h("label", { class: "awp-fsrs-helper-check-label" }, input, " " + label);
    }

    function dateField(key, fallback, label) {
        const value = state.settings[key] || fallback || "";
        const input = h("input", {
            class: "awp-fsrs-helper-input awp-fsrs-helper-date-input",
            type: "date",
            value: value,
            "aria-label": label,
            "data-setting": key,
        });
        input.addEventListener("change", function () {
            const v = /^\d{4}-\d{2}-\d{2}$/.test(String(input.value || "")) ? input.value : "";
            state.settings[key] = v || fallback || "";
            persistSettings();
        });
        return input;
    }

    function selectInput(key, options, label) {
        const select = h(
            "select",
            { class: "awp-fsrs-helper-select", "aria-label": label, "data-setting": key },
            options.map(function (opt) {
                return h("option", { value: opt.value, selected: state.settings[key] === opt.value, text: opt.label });
            })
        );
        select.value = state.settings[key];
        select.addEventListener("change", function () {
            state.settings[key] = select.value;
            persistSettings();
        });
        return select;
    }

    function todayIsoDate() {
        if (state.scope && state.scope.baseDate) return formatDate(state.scope.baseDate);
        return formatDate(new Date());
    }

    function updateBusyText(text) {
        state.busyText = text;
        try {
            const el = document.querySelector(".awp-fsrs-helper-busy");
            if (el) el.textContent = text;
        } catch (err) {
            /* ignore */
        }
    }

    function formatPercentCell(v) {
        return Number.isFinite(v) ? (v * 100).toFixed(2) + "%" : "—";
    }

    function buildStepsEl() {
        if (state.stepsError) {
            return h("div", {
                class: "awp-fsrs-helper-message",
                "data-tone": "error",
                role: "status",
                text: "Steps Stats failed: " + state.stepsError,
            });
        }
        if (!state.steps) {
            return h("div", {
                class: "awp-fsrs-helper-hint",
                text: "Click \"Compute Steps Stats\" to derive short-term memory performance from review history and get learning step suggestions.",
            });
        }
        const res = state.steps;
        const labels = {
            0: "Relearn (Lapse)",
            1: "First Again",
            2: "First Hard",
            3: "First Good",
            4: "Again → Good",
            5: "Good → Again",
        };
        const order = [1, 2, 3, 4, 5, 0];
        const rows = [];
        for (let i = 0; i < order.length; i++) {
            const rating = order[i];
            const st = res.stats[rating];
            if (!st) continue;
            const stability = res.stability[rating];
            rows.push([
                labels[rating],
                String(st.count),
                formatStepTime(st.delayQ1),
                formatStepTime(st.delayQ2),
                formatStepTime(st.delayQ3),
                formatPercentCell(st.r1),
                formatPercentCell(st.r2),
                formatPercentCell(st.r3),
                formatPercentCell(st.r4),
                formatPercentCell(st.retention),
                Number.isFinite(stability) ? formatStepTime(stability) + " (" + stability + "s)" : "—",
            ]);
        }
        const columns = ["Rating scenario", "Samples", "Q1 delay", "Q2 delay", "Q3 delay", "R1", "R2", "R3", "R4", "Total retention", "Fitted stability"];
        const rec = computeStepsRecommendation(res.stats, res.stability, state.settings.stepsDesiredRetention);
        const drInput = h("input", {
            class: "awp-fsrs-helper-input",
            type: "number",
            min: "0.7",
            max: "0.98",
            step: "0.01",
            value: String(state.settings.stepsDesiredRetention),
            "aria-label": "Desired retention",
            "data-setting": "stepsDesiredRetention",
        });
        const learningText = h("span", { class: "awp-fsrs-helper-steps-rec", "data-role": "steps-learning", text: rec.learningText });
        const relearnText = h("span", { class: "awp-fsrs-helper-steps-rec", "data-role": "steps-relearning", text: rec.relearningText });
        drInput.addEventListener("input", function () {
            const v = Number(drInput.value);
            if (!Number.isFinite(v)) return;
            state.settings.stepsDesiredRetention = v;
            const next = computeStepsRecommendation(res.stats, res.stability, v);
            learningText.textContent = next.learningText;
            relearnText.textContent = next.relearningText;
        });
        drInput.addEventListener("change", function () {
            const v = normalizeFloat(drInput.value, 0.7, 0.98, state.settings.stepsDesiredRetention);
            state.settings.stepsDesiredRetention = v;
            drInput.value = String(v);
            persistSettings();
            const next = computeStepsRecommendation(res.stats, res.stability, v);
            learningText.textContent = next.learningText;
            relearnText.textContent = next.relearningText;
        });
        return h(
            "div",
            { class: "awp-fsrs-helper-steps" },
            h("div", { class: "awp-fsrs-helper-steps-summary", text: res.summaryText || "" }),
            rows.length ? buildTable(columns, rows, "") : h("div", { class: "awp-fsrs-helper-hint", text: "Not enough review history data." }),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h("label", { class: "awp-fsrs-helper-radio-label" }, "Desired retention: ", drInput),
                h("span", { class: "awp-fsrs-helper-hint", text: "Changing desired retention immediately updates the recommended learning steps (original add-on algorithm)." })
            ),
            h("div", { class: "awp-fsrs-helper-steps-rec-row" }, h("strong", { text: "Recommended learning steps: " }), learningText),
            h("div", { class: "awp-fsrs-helper-steps-rec-row" }, h("strong", { text: "Recommended relearning steps: " }), relearnText),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "Original thresholds: each scenario needs at least 100 samples to participate in recommendations; the second learning step candidate is the minimum of S(Hard)*2-S(Again), S(Good), S(Again→Good) (not less than S(Again)). Fitting uses the original decay -0.2; recommendation conversion uses -0.5.",
            })
        );
    }

    function scopeSummary() {
        const scope = state.scope;
        if (scope.loading) return "Loading deck and date information…";
        const parts = [];
        if (state.settings.scope === "all") parts.push("Scope: all decks");
        else if (scope.deckName) parts.push("Scope: current deck \"" + scope.deckName + "\"");
        else if (scope.deckId) parts.push("Scope: current deck #" + scope.deckId);
        else parts.push("Scope: current deck (not detected; go back to the deck browser)");
        if (scope.baseDate) {
            const todayDate = dateForDue(scope.baseDate, scope.today, scope.today);
            parts.push("Today " + formatDate(todayDate) + " (" + weekdayLabel(todayDate) + ")");
        }
        return parts.join(" · ");
    }

    function buildPanel() {
        const s = state.settings;
        const header = h(
            "div",
            { class: "awp-fsrs-helper-header" },
            h(
                "div",
                { class: "awp-fsrs-helper-title-row" },
                h("h2", { class: "awp-fsrs-helper-title", text: "FSRS Helper" }),
                h("span", { class: "awp-fsrs-helper-subtitle", text: "Unofficial web port · study scheduling helper" }),
                h("span", { class: "awp-fsrs-helper-badge", text: DISCLAIMER_TEXT })
            ),
            h(
                "button",
                {
                    class: "awp-fsrs-helper-btn awp-fsrs-helper-close",
                    type: "button",
                    "aria-label": "Close",
                    disabled: state.busy,
                    onClick: function () {
                        if (!state.busy) closePanel();
                    },
                },
                "×"
            )
        );

        const scopeSelect = h(
            "select",
            { class: "awp-fsrs-helper-select", "aria-label": "Scope", disabled: state.busy },
            h("option", { value: "current", selected: s.scope === "current", text: "Current deck (with subdecks)" }),
            h("option", { value: "all", selected: s.scope === "all", text: "All decks" })
        );
        scopeSelect.value = s.scope;
        scopeSelect.addEventListener("change", function () {
            if (state.busy) return;
            state.settings.scope = scopeSelect.value === "all" ? "all" : "current";
            persistSettings();
            state.preview = null;
            state.message = null;
            state.stats = null;
            state.statsError = null;
            void refreshScopeInfo().then(async function () {
                if (disposed || !state.panelOpen) return;
                if (!state.scope.error) await applyPresetWeightsIfNeeded();
                if (disposed || !state.panelOpen) return;
                render();
                if (!state.scope.error && !state.busy) void loadStats();
            });
        });

        const scopeRow = h(
            "div",
            { class: "awp-fsrs-helper-scope-row" },
            h("label", { class: "awp-fsrs-helper-scope-label", text: "Scope" }),
            scopeSelect,
            h(
                "button",
                {
                    class: "awp-fsrs-helper-btn",
                    type: "button",
                    "data-action": "refresh-scope",
                    disabled: state.busy || state.scope.loading,
                    onClick: function () {
                        if (state.busy) return;
                        state.preview = null;
                        state.message = null;
                        state.stats = null;
                        state.statsError = null;
                        void refreshScopeInfo(true).then(async function () {
                            if (disposed || !state.panelOpen) return;
                            if (!state.scope.error) await applyPresetWeightsIfNeeded();
                            if (disposed || !state.panelOpen) return;
                            render();
                            if (!state.scope.error && !state.busy) void loadStats();
                        });
                    },
                },
                "Refresh deck info"
            )
        );

        const messageEl = state.message
            ? h("div", {
                  class: "awp-fsrs-helper-message",
                  "data-tone": state.message.tone || "info",
                  role: "status",
                  text: state.message.text,
              })
            : null;
        const busyEl = state.busy
            ? h("div", { class: "awp-fsrs-helper-busy", role: "status", text: state.busyText || "Working…" })
            : null;
        const scopeErrorEl = state.scope.error
            ? h("div", { class: "awp-fsrs-helper-message", "data-tone": "error", text: "Failed to read deck info: " + state.scope.error })
            : null;
        const previewEl = state.preview ? buildPreviewEl(state.preview) : null;

        const postponeSection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "postpone" },
            h("h3", { class: "awp-fsrs-helper-h3", text: "Postpone due cards" }),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h("label", { class: "awp-fsrs-helper-radio-label" }, modeRadio("awp-fsrs-helper-postpone-mode", "days", "postponeMode"), " By days"),
                numberInput("postponeDays", 1, 365, 1, "Postpone days"),
                h("span", { class: "awp-fsrs-helper-unit", text: "days" }),
                h("label", { class: "awp-fsrs-helper-radio-label" }, modeRadio("awp-fsrs-helper-postpone-mode", "count", "postponeMode"), " Original by card count"),
                numberInput("postponeCount", 1, 5000, 1, "Postpone card count"),
                h("span", { class: "awp-fsrs-helper-unit", text: "cards" }),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn is-primary",
                        type: "button",
                        "data-action": "preview-postpone",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void previewPostpone();
                        },
                    },
                    "Preview & postpone…"
                )
            ),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "By days: sets the new due date of due (including overdue) review cards to \"today + N days\", batch-applied via SchedulerService.SetDueDate. Original by card count: sorts by FSRS retention loss, postpones only the first N cards, increases intervals by about 5%–10% and adds overdue delay (requires FSRS memory state stability on the card).",
            })
        );

        const advanceSection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "advance" },
            h("h3", { class: "awp-fsrs-helper-h3", text: "Advance not-yet-due cards" }),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h("label", { class: "awp-fsrs-helper-radio-label" }, modeRadio("awp-fsrs-helper-advance-mode", "days", "advanceMode"), " By days"),
                numberInput("advanceDays", 1, 365, 1, "Advance days"),
                h("span", { class: "awp-fsrs-helper-unit", text: "days" }),
                h("label", { class: "awp-fsrs-helper-radio-label" }, modeRadio("awp-fsrs-helper-advance-mode", "count", "advanceMode"), " Original by card count"),
                numberInput("advanceCount", 1, 5000, 1, "Advance card count"),
                h("span", { class: "awp-fsrs-helper-unit", text: "cards" }),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn is-primary",
                        type: "button",
                        "data-action": "preview-advance",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void previewAdvance();
                        },
                    },
                    "Preview & advance…"
                )
            ),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "By days: moves each not-yet-due review card's due date earlier by N days, at earliest to today. Original by card count: sorts by FSRS retention loss and advances only the first N cards to today. Updates due date and equivalent interval via CardsService.UpdateCards.",
            })
        );

        const disperseSection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "disperse" },
            h("h3", { class: "awp-fsrs-helper-h3", text: "Disperse Siblings" }),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn is-primary",
                        type: "button",
                        "data-action": "preview-disperse",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void previewDisperse();
                        },
                    },
                    "Preview & disperse…"
                )
            ),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "For multiple review cards (not suspended) under the same note, spreads them as far apart as possible within the FSRS fuzz range, preferring later dates; without FSRS memory state, approximates using the fuzz range of the current interval.",
            })
        );

        const easyDaysSection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "easy-days" },
            h("h3", { class: "awp-fsrs-helper-h3", text: "Easy Days" }),
            h(
                "div",
                { class: "awp-fsrs-helper-weekdays" },
                WEEKDAY_NAMES.map(function (name, idx) {
                    return h("label", { class: "awp-fsrs-helper-weekday" }, h("span", { text: name }), weightInput(idx));
                })
            ),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h("span", { class: "awp-fsrs-helper-unit", text: "Process cards due within the next" }),
                numberInput("horizonDays", 1, 365, 1, "Easy Days horizon in days"),
                h("span", { class: "awp-fsrs-helper-unit", text: "days" }),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        "data-action": "load-preset-weights",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void fillWeightsFromPreset();
                        },
                    },
                    "Read deck preset weights"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        disabled: state.busy,
                        onClick: function () {
                            if (state.busy) return;
                            state.settings.weekdayWeights = [100, 100, 100, 100, 100, 0, 0];
                            state.settings.weightsFromPreset = false;
                            persistSettings();
                            render();
                        },
                    },
                    "Weekend easy"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        disabled: state.busy,
                        onClick: function () {
                            if (state.busy) return;
                            state.settings.weekdayWeights = [100, 100, 100, 100, 100, 100, 100];
                            state.settings.weightsFromPreset = false;
                            persistSettings();
                            render();
                        },
                    },
                    "All 100"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn is-primary",
                        type: "button",
                        "data-action": "preview-easy-days",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void previewEasyDays();
                        },
                    },
                    "Preview & move only (simplified)…"
                )
            ),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn is-primary",
                        type: "button",
                        "data-action": "preview-easy-days-original",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void previewEasyDaysOriginal();
                        },
                    },
                    "Preview & apply original Easy Days (reschedule intervals)…"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        "data-action": "preview-easy-specific-dates",
                        disabled: state.busy || !!state.preview || state.settings.easyDates.length === 0,
                        onClick: function () {
                            void previewEasySpecificDates();
                        },
                    },
                    "Preview & apply specific-date Easy Days (reschedule intervals)…"
                )
            ),
            h(
                "div",
                { class: "awp-fsrs-helper-easy-dates" },
                h(
                    "div",
                    { class: "awp-fsrs-helper-row" },
                    h("span", { class: "awp-fsrs-helper-unit", text: "Specific easy dates (easy_dates): " }),
                    state.settings.easyDates.length === 0
                        ? h("span", { class: "awp-fsrs-helper-hint", text: "(none added)" })
                        : h(
                              "span",
                              { class: "awp-fsrs-helper-chips" },
                              state.settings.easyDates.map(function (dateStr) {
                                  return h(
                                      "span",
                                      { class: "awp-fsrs-helper-chip" },
                                      dateStr,
                                      h(
                                          "button",
                                          {
                                              class: "awp-fsrs-helper-chip-x",
                                              type: "button",
                                              "data-action": "remove-easy-date",
                                              "data-date": dateStr,
                                              "aria-label": "Remove date " + dateStr,
                                              disabled: state.busy,
                                              onClick: function () {
                                                  if (state.busy) return;
                                                  state.settings.easyDates = state.settings.easyDates.filter(function (d) {
                                                      return d !== dateStr;
                                                  });
                                                  persistSettings();
                                                  render();
                                              },
                                          },
                                          "×"
                                      )
                                  );
                              })
                          ),
                    h("input", {
                        class: "awp-fsrs-helper-input awp-fsrs-helper-date-input",
                        type: "date",
                        value: "",
                        "aria-label": "Add easy date",
                        "data-role": "easy-date-input",
                    }),
                    h(
                        "button",
                        {
                            class: "awp-fsrs-helper-btn",
                            type: "button",
                            "data-action": "add-easy-date",
                            disabled: state.busy,
                            onClick: function () {
                                if (state.busy) return;
                                const input = document.querySelector('[data-role="easy-date-input"]');
                                const val = input ? String(input.value || "") : "";
                                if (!/^\d{4}-\d{2}-\d{2}$/.test(val) || Number.isNaN(parseIsoDateToLocalMs(val))) {
                                    state.message = { tone: "error", text: "Enter a valid date (YYYY-MM-DD)." };
                                    render();
                                    return;
                                }
                                if (val < todayIsoDate()) {
                                    state.message = { tone: "info", text: "The original add-on does not allow adding past dates as specific easy days." };
                                    render();
                                    return;
                                }
                                if (state.settings.easyDates.indexOf(val) === -1) {
                                    state.settings.easyDates.push(val);
                                    state.settings.easyDates.sort();
                                    persistSettings();
                                    state.message = { tone: "success", text: "Added specific easy date: " + val };
                                } else {
                                    state.message = { tone: "info", text: "That date is already in the list." };
                                }
                                render();
                            },
                        },
                        "Add date"
                    )
                )
            ),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "Weights 0–100, all 100 by default; unless edited manually, they follow the current deck preset's Easy Days weights (easyDaysPercentages), and panel settings take precedence after editing. \"Original Easy Days\" applies to review cards due within the next 35 days in all decks: it recomputes memory state from full review history and uses load balancing plus weekday weights within the fuzz range to avoid easy days (matching the original easy_days.py); \"Specific-date Easy Days\" reschedules all cards whose due date falls on those dates (align dates with today/future dates) and avoids them within the fuzz range; \"Move only (simplified)\" only moves due dates that fall on easy days without recomputing FSRS state.",
            })
        );

        const flattenSection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "flatten" },
            h("h3", { class: "awp-fsrs-helper-h3", text: "Flatten · daily limit" }),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h("span", { class: "awp-fsrs-helper-unit", text: "Max per day" }),
                numberInput("flattenLimit", 1, 1000, 1, "Daily limit"),
                h("span", { class: "awp-fsrs-helper-unit", text: "review cards" }),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn is-primary",
                        type: "button",
                        "data-action": "preview-flatten",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void previewFlatten();
                        },
                    },
                    "Preview & flatten…"
                )
            ),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "Fills overdue backlog review cards and cards over the daily limit into days with spare capacity starting today (never exceeding the limit per day); cards with lower stability are moved earlier first.",
            })
        );

        const statsSection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "stats" },
            h(
                "div",
                { class: "awp-fsrs-helper-section-head" },
                h("h3", { class: "awp-fsrs-helper-h3", text: "Future Due" }),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        "data-action": "refresh-stats",
                        disabled: state.busy,
                        onClick: function () {
                            void loadStats();
                        },
                    },
                    state.stats ? "Refresh stats" : "Load stats"
                )
            ),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "Data comes from StatsService.Graphs futureDue (same as the stats page \"Future Due\"), shown as a table and bar chart of daily due counts.",
            }),
            buildStatsEl()
        );

        const rescheduleSection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "reschedule" },
            h("h3", { class: "awp-fsrs-helper-h3", text: "Reschedule · from full review history" }),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h("span", { class: "awp-fsrs-helper-unit", text: "Last" }),
                numberInput("daysToReschedule", 1, 365, 1, "Reschedule recent days"),
                h("span", { class: "awp-fsrs-helper-unit", text: "days (days_to_reschedule)" }),
                h("span", { class: "awp-fsrs-helper-unit", text: "Retention threshold" }),
                floatInput("rescheduleThreshold", 0, 0.5, 0.05, "reschedule_threshold"),
                checkboxInput("rescheduleSetDueDate", "Overwrite manually set due dates (reschedule-set-due-date)")
            ),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn is-primary",
                        type: "button",
                        "data-action": "preview-reschedule-all",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void previewReschedule("all");
                        },
                    },
                    "Preview reschedule all cards…"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        "data-action": "preview-reschedule-recent",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void previewReschedule("recent");
                        },
                    },
                    "Preview reschedule cards reviewed in the last " + clampInt(state.settings.daysToReschedule, 1, 365, 7) + " days…"
                )
            ),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "Uses SchedulerService.ComputeMemoryState to recompute memory state (S/D/decay) from full review history and current FSRS parameters, then computes new intervals from desired retention and applies fuzz with load balancing and Easy Days weights; review cards get updated intervals and due dates (custom marker v=reschedule), while non-review cards only get memory state updates. With threshold > 0, cards already near the optimal interval are skipped; by default cards whose last change was manual rescheduling are skipped. Threshold and load balancing follow the original formulas; load balancing and Easy Days (including specific easy dates) are applied automatically.",
            })
        );

        const breakSection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "schedule-break" },
            h("h3", { class: "awp-fsrs-helper-h3", text: "Schedule Break" }),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h("span", { class: "awp-fsrs-helper-unit", text: "Break days" }),
                numberInput("breakDays", 1, 60, 1, "Break days"),
                h("span", { class: "awp-fsrs-helper-unit", text: "days; spread over the following" }),
                numberInput("breakSpreadDays", 1, 180, 1, "Spread days"),
                h("span", { class: "awp-fsrs-helper-unit", text: "days" }),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn is-primary",
                        type: "button",
                        "data-action": "preview-schedule-break",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void previewScheduleBreak();
                        },
                    },
                    "Preview & schedule break…"
                )
            ),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "Break = break days starting today; the following spread days are reschedule days. Review cards due in the window (through the end of the spread days) are redistributed with the original algorithm: cards due during the break are spread as evenly as possible across the spread days, and existing cards on spread days are rebalanced by capacity; processing in ascending original interval order, pick the date minimizing |new date - original due| / original interval. Cards without memory state are skipped (computed first if the core can). This lowers future retention and can be undone with Ctrl+Z.",
            })
        );

        const stepsSection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "steps-stats" },
            h(
                "div",
                { class: "awp-fsrs-helper-section-head" },
                h("h3", { class: "awp-fsrs-helper-h3", text: "Steps Stats" }),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        "data-action": "compute-steps-stats",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void computeStepsStats();
                        },
                    },
                    state.steps ? "Recompute Steps Stats" : "Compute Steps Stats"
                )
            ),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h("span", { class: "awp-fsrs-helper-unit", text: "Time range: " }),
                selectInput(
                    "stepsPeriod",
                    [
                        { value: "all", label: "All time" },
                        { value: "year", label: "Last year" },
                        { value: "month", label: "Last month" },
                    ],
                    "Steps Stats time range"
                )
            ),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "Reads revlog through read-only database queries (AnkidroidService.RunDbCommand, SELECT), computes short-term performance and stability for first/review ratings with the original steps.py SQL semantics, and recommends learning steps; when scope is \"Current deck\" it aggregates decks sharing the same deck preset (same semantics as the stats page), and \"All decks\" uses the whole collection.",
            }),
            buildStepsEl()
        );

        const remedySection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "remedy" },
            h("h3", { class: "awp-fsrs-helper-h3", text: "Remedy Hard Misuse" }),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h("span", { class: "awp-fsrs-helper-unit", text: "Start date: " }),
                dateField("remedyStartDate", "2006-01-01", "Start date"),
                h("span", { class: "awp-fsrs-helper-unit", text: "End date (inclusive): " }),
                dateField("remedyEndDate", todayIsoDate(), "End date")
            ),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn is-danger",
                        type: "button",
                        "data-action": "preview-remedy",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void previewRemedy(false);
                        },
                    },
                    "Preview Remedy Hard Misuse…"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        "data-action": "preview-undo-remedy",
                        disabled: state.busy || !!state.preview || !state.settings.remedyRecord,
                        onClick: function () {
                            void previewRemedy(true);
                        },
                    },
                    "Preview undo last Remedy…"
                )
            ),
            state.settings.remedyRecord
                ? h("div", {
                      class: "awp-fsrs-helper-hint",
                      text:
                          "Saved last Remedy record: " +
                          state.settings.remedyRecord.ids.length +
                          " revlog entries (" +
                          (state.settings.remedyRecord.startDate || "?") +
                          " ~ " +
                          (state.settings.remedyRecord.endDate || "?") +
                          ", scope: " +
                          (state.settings.remedyRecord.scope || "All decks") +
                          ").",
                  })
                : h("div", { class: "awp-fsrs-helper-hint", text: "No Remedy undo record yet." }),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "Original logic: changes Hard reviews (ease=2) within the given date range (and the deck scope selected at the top) to Again (ease=1) and sets usn to -1; scope is selected at the top. This directly modifies review history (requires core support for AnkidroidService.RunDbCommand) and affects FSRS parameters and sync; back up first and prepare for a one-way sync. The count is shown and an extra checkbox confirmation is required; failures attempt to roll back the transaction. Undo restores ease=2 using the last saved list of revlog ids in this plugin (stored in localStorage settings, which can sync with settings).",
            })
        );

        const resetSection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "reset" },
            h("h3", { class: "awp-fsrs-helper-h3", text: "Reset" }),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        "data-action": "preview-clear-custom-data",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void previewClearCustomData();
                        },
                    },
                    "Preview: clear custom data…"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn is-danger",
                        type: "button",
                        "data-action": "preview-clear-manual",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void previewClearManualRescheduling();
                        },
                    },
                    "Preview: clear manual reschedule records…"
                )
            ),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "Clear custom data: removes custom data written by this plugin from all cards (custom_data/cd, e.g. v=reschedule/postpone markers), keeping FSRS memory state and other fields; executed via UpdateCards (undoable). Clear manual reschedule records: deletes consecutive manual/reschedule records in revlog (original SQL condition: type>=4, factor!=0, and the next revlog entry has type>=4); directly modifies review history, cannot be undone with Ctrl+Z, and requires an extra checkbox confirmation.",
            })
        );

        const configSection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "settings" },
            h("h3", { class: "awp-fsrs-helper-h3", text: "Original settings and automation" }),
            h(
                "div",
                { class: "awp-fsrs-helper-checks" },
                checkboxInput("autoRescheduleAfterSync", "Auto-reschedule cards reviewed on other devices after sync (auto_reschedule_after_sync)"),
                checkboxInput("autoDisperseAfterSync", "Auto-disperse siblings of cards reviewed on other devices after sync (auto_disperse_after_sync)"),
                checkboxInput("autoDisperseAfterReschedule", "Auto-disperse siblings after reschedule / Easy Days (auto_disperse_after_reschedule)"),
                checkboxInput("autoDisperseWhenReview", "Auto-disperse siblings of the note after rating a review card (auto_disperse_when_review)"),
                checkboxInput("displayMemoryState", "Show memory state D/S/R after answering (display_memory_state)"),
                checkboxInput("showStepsStats", "Enable Steps Stats (show_steps_stats; original stats-page toggle; the panel can always compute manually)"),
                checkboxInput("showTrueRetention", "Inject True Retention into the stats page (show_true_retention)"),
                checkboxInput("fsrsStats", "Inject FSRS Stats and retention graph into the stats page (fsrs_stats)"),
                checkboxInput("debugNotify", "Debug notifications (debug_notify)")
            ),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h("span", { class: "awp-fsrs-helper-unit", text: "Mature card threshold mature_ivl: " }),
                numberInput("matureIvl", 1, 365, 1, "Mature card interval threshold"),
                h("span", { class: "awp-fsrs-helper-unit", text: "days (original default 21)" })
            ),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "Auto-sync hooks listen to the host sync:finished started/synced events; if the core supports RunDbCommand, newly synced review records are located via revlog diffs, otherwise skipped with a debug notification. auto_disperse_after_sync is ignored per the original rule when both auto_reschedule_after_sync and auto_disperse_after_reschedule are enabled.",
            })
        );

        const toolsSection = h(
            "section",
            { class: "awp-fsrs-helper-section", "data-section": "tools" },
            h("h3", { class: "awp-fsrs-helper-h3", text: "Tools, links and export" }),
            h(
                "div",
                { class: "awp-fsrs-helper-row" },
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn is-primary",
                        type: "button",
                        "data-action": "export-dataset",
                        disabled: state.busy || !!state.preview,
                        onClick: function () {
                            void exportDataset();
                        },
                    },
                    "Export review history (download dataset)…"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        "data-action": "visualize-schedule",
                        disabled: state.busy,
                        onClick: function () {
                            void openVisualizer();
                        },
                    },
                    "Visualize FSRS schedule (open link)"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        "data-action": "contact-author",
                        onClick: function () {
                            openExternalUrl("https://github.com/open-spaced-repetition/fsrs4anki-helper", false);
                        },
                    },
                    "Contact author (GitHub)"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        "data-action": "rate-addon",
                        onClick: function () {
                            openExternalUrl("https://ankiweb.net/shared/review/759844606", true);
                        },
                    },
                    state.settings.hasRated ? "Rate this plugin on AnkiWeb (rated)" : "Rate this plugin on AnkiWeb"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        onClick: function () {
                            openExternalUrl("https://ankiweb.net/shared/info/876946123", false);
                        },
                    },
                    "Recommended: Pass/Fail"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        onClick: function () {
                            openExternalUrl("https://ankiweb.net/shared/info/1021636467", false);
                        },
                    },
                    "Recommended: AJT Card Management"
                ),
                h(
                    "button",
                    {
                        class: "awp-fsrs-helper-btn",
                        type: "button",
                        onClick: function () {
                            openExternalUrl("https://ankiweb.net/shared/info/1613056169", false);
                        },
                    },
                    "Recommended: Search Stats Extended"
                )
            ),
            h("div", {
                class: "awp-fsrs-helper-hint",
                text: "Export first calls SchedulerService.ExportDataset to write under /anki/exports, reads the virtual filesystem bytes and downloads via a browser Blob (same binary Dataset format as the original); if unavailable, falls back to read-only SQL exporting an equivalent revlog CSV and notes the difference. External links only open via window.open on click, with no silent network requests. The original donation/research campaign depends on desktop donation-campaign integration, which has no web equivalent here; it is not included and never silently reports data.",
            })
        );

        const notesSection = h(
            "section",
            { class: "awp-fsrs-helper-section awp-fsrs-helper-notes" },
            h("h3", { class: "awp-fsrs-helper-h3", text: "Notes and limitations" }),
            h(
                "ul",
                { class: "awp-fsrs-helper-list" },
                h("li", { text: "This plugin is an unofficial web port and is not affiliated with Anki or the original desktop add-on authors; features and behavior may differ from the original add-on." }),
                h("li", {
                    text: "Reschedule, Easy Days, Schedule Break and auto-sync reschedule use the core ComputeMemoryState to compute S/D/decay from full review history, then this plugin applies fuzz / load balancing / Easy Days per the original formulas and updates cards in batches via UpdateCards; load-balancing statistics under \"Current deck\" scope use only cards in the current scope (the original uses all decks sharing the preset), and the previous review interval is approximated by the current interval (no per-card revlog reads), so this is an approximation.",
                }),
                h("li", {
                    text: "Remedy Hard Misuse and \"Clear manual reschedule records\" directly modify revlog via transactional SQL through AnkidroidService.RunDbCommand (matching the desktop original) and do not enter the undo stack; the Remedy undo record is stored in this plugin's localStorage settings; such changes may require choosing one-way/full upload during sync, so back up first. If the core does not expose this RPC, an error is shown and data is left unchanged.",
                }),
                h("li", {
                    text: "Stats page injection: when the Stats window opens, injects True Retention, FSRS Stats, retention graph and Steps Stats cards, computed with read-only SQL and shown according to show_true_retention / fsrs_stats / show_steps_stats; requires AnkidroidService.RunDbCommand, and if unavailable shows a fallback notice without affecting host charts. Chart styling and grouping approximate the original, and the time range follows the web stats page's \"Last year / All\"; Steps Stats is off by default.",
                }),
                h("li", {
                    text: "Template field filters fsrs-D / fsrs-S / fsrs-R are implemented via the host registerFieldFilter / registerFieldFilterPreparer APIs (automatically skipped on older hosts) and support {{text:Field|fsrs-D}} and {{fsrs-D}} forms; D=(difficulty-1)/9 as a percentage, S=stability (2 decimals, in days), R=retrievability from last review day and stability/decay (1-decimal percentage); outputs empty when there is no memory_state. The post-answer D/S/R overlay is still controlled by display_memory_state.",
                }),
                h("li", {
                    text: "Browser Target R column is injected via DOM into the browse results table (cards mode uses the card; notes mode uses the predicted value of the note's first card with FSRS state, showing N/A if unavailable), with 86px extra column width and ~12s cache; clicking the header toggles ascending/descending (first click descending, matching the original SORTING_DESCENDING), implemented via host registerBrowserSortValue + ankiweb-ng:browse-sort event, with a ▲/▼ header indicator updated by the host sort-changed event; N/A sorts as -1 (last in descending); virtual scrolling, reordering or re-rendering automatically re-injects the column and restores the indicator.",
                }),
                h("li", {
                    text: "Tools menu items are equivalent flat entries (they do not rebuild host nested submenus); external links use window.open only on click; ExportDataset reads/writes via the virtual filesystem and downloads, falling back to SQL CSV if unavailable; Schedule Break and Remedy do not write local log files; the original donation/research campaign depends on desktop facilities, is not included, and makes no silent network requests; back up before batch operations and mind the sync direction.",
                })
            )
        );

        const footer = h(
            "div",
            { class: "awp-fsrs-helper-footer" },
            h("span", { class: "awp-fsrs-helper-disclaimer", text: DISCLAIMER_TEXT }),
            h("span", {
                class: "awp-fsrs-helper-footer-hint",
                text: "Preview and confirm before rescheduling; card rescheduling can be undone with Ctrl+Z, while Remedy/reset operations that directly modify revlog cannot be undone, so back up first.",
            })
        );

        return h(
            "div",
            {
                class: "awp-fsrs-helper-panel",
                role: "dialog",
                "aria-modal": "true",
                "aria-label": "FSRS Helper panel (unofficial web port)",
                tabindex: "-1",
                "data-testid": "awp-fsrs-helper-panel",
            },
            header,
            h(
                "div",
                { class: "awp-fsrs-helper-body" },
                scopeRow,
                h("div", { class: "awp-fsrs-helper-scope-summary", "data-testid": "awp-fsrs-helper-scope", text: scopeSummary() }),
                scopeErrorEl,
                messageEl,
                busyEl,
                previewEl,
                rescheduleSection,
                breakSection,
                postponeSection,
                advanceSection,
                disperseSection,
                easyDaysSection,
                flattenSection,
                stepsSection,
                statsSection,
                remedySection,
                resetSection,
                configSection,
                toolsSection,
                notesSection
            ),
            footer
        );
    }

    /* ======================================================================
     * Async actions
     * ====================================================================== */

    async function withBusy(label, fn) {
        if (state.busy) return;
        state.busy = true;
        state.busyText = label || "Working…";
        state.message = null;
        render();
        try {
            await fn();
        } catch (err) {
            state.message = { tone: "error", text: errorText(err) };
        } finally {
            state.busy = false;
            state.busyText = "";
            if (!disposed) render();
        }
    }

    async function previewPostpone() {
        if (state.busy || state.preview) return;
        await withBusy("Reading due review cards…", async function () {
            const timing = await ensureScopeReady();
            const cards = await loadScopeCards();
            const s = state.settings;
            if (cards.length === 0) {
                state.message = { tone: "info", text: "No review cards in scope." };
                return;
            }
            if (s.postponeMode === "count") {
                const configForCard = await buildConfigLookup(cards);
                const count = clampInt(s.postponeCount, 1, 5000, 10);
                s.postponeCount = count;
                persistSettings();
                const plan = planPostponeCount(cards, timing, count, configForCard);
                if (plan.candidateCnt === 0) {
                    state.message = {
                        tone: "info",
                        text: "No due review cards with FSRS memory state (stability) in scope; use \"By days\" mode instead, or confirm the deck has FSRS enabled.",
                    };
                    return;
                }
                if (plan.changes.length === 0) {
                    state.message = { tone: "info", text: "No cards to postpone." };
                    return;
                }
                const sample = sampleChangeRows(plan.changes, PREVIEW_ROW_LIMIT, timing);
                state.preview = {
                    kind: "postpone",
                    title: "Postpone (original by card count)",
                    summary:
                        "Candidate due review cards: " +
                        plan.candidateCnt +
                        " (safe range with retention loss <15%: about " +
                        plan.safeCnt +
                        "); will postpone the first " +
                        plan.changes.length +
                        " (requested " +
                        count +
                        ").",
                    columns: CHANGE_TABLE_COLUMNS,
                    rows: sample.rows,
                    more: sample.more,
                    busyText: "Postponing cards…",
                    execute: async function (onProgress) {
                        const r = await applyCardUpdates(plan.changes, "postpone", onProgress);
                        return {
                            summary:
                                "Postponed " +
                                r.changed +
                                " cards using the original algorithm" +
                                (plan.reachMax > 0 ? " (" + plan.reachMax + " reached the maximum interval)" : ""),
                            batches: r.batches,
                        };
                    },
                };
                return;
            }
            const days = clampInt(s.postponeDays, 1, 365, 3);
            s.postponeDays = days;
            persistSettings();
            const changes = planPostponeDays(cards, timing, days);
            if (changes.length === 0) {
                state.message = { tone: "info", text: "No due (including overdue) review cards to postpone in scope." };
                return;
            }
            const sample = sampleChangeRows(changes, PREVIEW_ROW_LIMIT, timing);
            const newDate = formatDate(dateForDue(timing.baseDate, timing.today, timing.today + days));
            state.preview = {
                kind: "postpone",
                title: "Postpone (by days)",
                summary: "Will affect " + changes.length + " due review cards: new due date set to today + " + days + " days (" + newDate + ").",
                columns: CHANGE_TABLE_COLUMNS,
                rows: sample.rows,
                more: sample.more,
                busyText: "Postponing cards…",
                execute: async function (onProgress) {
                    const r = await applySetDueDate(changes, days, onProgress);
                    return { summary: "Postponed " + r.changed + " cards to " + newDate, batches: r.batches };
                },
            };
        });
    }

    async function previewAdvance() {
        if (state.busy || state.preview) return;
        await withBusy("Reading not-yet-due review cards…", async function () {
            const timing = await ensureScopeReady();
            const cards = await loadScopeCards();
            const s = state.settings;
            if (cards.length === 0) {
                state.message = { tone: "info", text: "No review cards in scope." };
                return;
            }
            if (s.advanceMode === "count") {
                const configForCard = await buildConfigLookup(cards);
                const count = clampInt(s.advanceCount, 1, 5000, 10);
                s.advanceCount = count;
                persistSettings();
                const plan = planAdvanceCount(cards, timing, count, configForCard);
                if (plan.candidateCnt === 0) {
                    state.message = {
                        tone: "info",
                        text: "No not-yet-due review cards with FSRS memory state (stability) in scope; use \"By days\" mode instead.",
                    };
                    return;
                }
                if (plan.changes.length === 0) {
                    state.message = { tone: "info", text: "No cards to advance." };
                    return;
                }
                const sample = sampleChangeRows(plan.changes, PREVIEW_ROW_LIMIT, timing);
                state.preview = {
                    kind: "advance",
                    title: "Advance (original by card count)",
                    summary:
                        "Candidate not-yet-due review cards: " +
                        plan.candidateCnt +
                        " (safe range with retention loss <13%: about " +
                        plan.safeCnt +
                        "); will advance the first " +
                        plan.changes.length +
                        " to today (requested " +
                        count +
                        ").",
                    columns: CHANGE_TABLE_COLUMNS,
                    rows: sample.rows,
                    more: sample.more,
                    busyText: "Advancing cards…",
                    execute: async function (onProgress) {
                        const r = await applyCardUpdates(plan.changes, "advance", onProgress);
                        return { summary: "Advanced " + r.changed + " cards to today using the original algorithm", batches: r.batches };
                    },
                };
                return;
            }
            const days = clampInt(s.advanceDays, 1, 365, 3);
            s.advanceDays = days;
            persistSettings();
            const changes = planAdvanceDays(cards, timing, days);
            if (changes.length === 0) {
                state.message = { tone: "info", text: "No not-yet-due review cards to advance in scope." };
                return;
            }
            const sample = sampleChangeRows(changes, PREVIEW_ROW_LIMIT, timing);
            state.preview = {
                kind: "advance",
                title: "Advance (by days)",
                summary:
                    "Will affect " +
                    changes.length +
                    " not-yet-due review cards: advance each due date by " +
                    days +
                    " days (at earliest to today).",
                columns: CHANGE_TABLE_COLUMNS,
                rows: sample.rows,
                more: sample.more,
                busyText: "Advancing cards…",
                execute: async function (onProgress) {
                    const r = await applyCardUpdates(changes, "advance", onProgress);
                    return { summary: "Advanced " + r.changed + " cards by " + days + " days (at earliest to today)", batches: r.batches };
                },
            };
        });
    }

    async function previewDisperse() {
        if (state.busy || state.preview) return;
        await withBusy("Analyzing siblings…", async function () {
            const timing = await ensureScopeReady();
            const cards = await loadScopeCards();
            if (cards.length === 0) {
                state.message = { tone: "info", text: "No review cards in scope." };
                return;
            }
            const configForCard = await buildConfigLookup(cards);
            const plan = planDisperse(cards, timing, configForCard);
            if (plan.changes.length === 0) {
                state.message = {
                    tone: "info",
                    text: plan.siblingGroups === 0 ? "No sibling groups with multiple review cards under the same note in scope." : "Sibling due dates are already spread enough; no adjustment needed.",
                };
                return;
            }
            const sample = sampleChangeRows(plan.changes, PREVIEW_ROW_LIMIT, timing);
            state.preview = {
                kind: "disperse",
                title: "Disperse Siblings",
                summary:
                    "Will adjust " +
                    plan.notesAffected +
                    " notes: " +
                    plan.changes.length +
                    " sibling card due dates (spread within the fuzz range, preferring later dates).",
                columns: CHANGE_TABLE_COLUMNS,
                rows: sample.rows,
                more: sample.more,
                busyText: "Dispersing siblings…",
                execute: async function (onProgress) {
                    const r = await applyCardUpdates(plan.changes, "disperse", onProgress);
                    return {
                        summary: "Dispersed " + r.changed + " sibling cards (across " + plan.notesAffected + " notes)",
                        batches: r.batches,
                    };
                },
            };
        });
    }

    async function previewEasyDays() {
        if (state.busy || state.preview) return;
        await withBusy("Analyzing Easy Days…", async function () {
            const timing = await ensureScopeReady();
            const weights = normalizeWeekdayWeights(state.settings.weekdayWeights);
            state.settings.weekdayWeights = weights;
            const horizon = clampInt(state.settings.horizonDays, 1, 365, 30);
            state.settings.horizonDays = horizon;
            persistSettings();
            const maxW = Math.max.apply(null, weights);
            const hasEasy = weights.some(function (w) {
                return w < maxW;
            });
            if (!hasEasy) {
                state.message = {
                    tone: "info",
                    text: "All weekday weights are equal (all " + maxW + "), so there are no easy days; lower the weight of some weekdays first (e.g. 0).",
                };
                return;
            }
            const cards = await loadScopeCards();
            const plan = planEasyDays(cards, timing, timing.baseDate, weights, horizon);
            if (plan.changes.length === 0) {
                state.message = {
                    tone: "info",
                    text:
                        "In the next " +
                        horizon +
                        " days there are no movable cards falling on easy days" +
                        (plan.skipped > 0 ? " (" + plan.skipped + " skipped because intervals were too short)" : "") +
                        ".",
                };
                return;
            }
            const sample = sampleChangeRows(plan.changes, PREVIEW_ROW_LIMIT, timing);
            state.preview = {
                kind: "easy-days",
                title: "Apply Easy Days",
                summary:
                    "Will move cards due within the next " +
                    horizon +
                    " days: " +
                    plan.changes.length +
                    " cards on easy days to the nearest highest-weight day" +
                    (plan.skipped > 0 ? " (another " + plan.skipped + " skipped because intervals were too short)" : "") +
                    ".",
                columns: CHANGE_TABLE_COLUMNS,
                rows: sample.rows,
                more: sample.more,
                busyText: "Moving cards off easy days…",
                execute: async function (onProgress) {
                    const r = await applyCardUpdates(plan.changes, "easy_days", onProgress);
                    return {
                        summary:
                            "Moved " + r.changed + " cards off easy days" + (plan.skipped > 0 ? " (skipped " + plan.skipped + ")" : ""),
                        batches: r.batches,
                    };
                },
            };
        });
    }

    async function previewFlatten() {
        if (state.busy || state.preview) return;
        await withBusy("Analyzing daily limit…", async function () {
            const timing = await ensureScopeReady();
            const limit = clampInt(state.settings.flattenLimit, 1, 1000, 50);
            state.settings.flattenLimit = limit;
            persistSettings();
            const cards = await loadScopeCards();
            if (cards.length === 0) {
                state.message = { tone: "info", text: "No review cards in scope." };
                return;
            }
            const plan = planFlatten(cards, timing, limit);
            if (plan.changes.length === 0) {
                state.message = {
                    tone: "info",
                    text: "The current due distribution already satisfies the daily limit (" + limit + " cards/day); no flattening needed.",
                };
                return;
            }
            const sample = sampleChangeRows(plan.changes, PREVIEW_ROW_LIMIT, timing);
            state.preview = {
                kind: "flatten",
                title: "Flatten (daily limit " + limit + ")",
                summary:
                    "Will adjust " +
                    plan.changes.length +
                    " cards: backlog " +
                    plan.backlogCount +
                    " cards, over the daily limit " +
                    plan.overflowCount +
                    " cards; fills spare capacity from today onward.",
                columns: CHANGE_TABLE_COLUMNS,
                rows: sample.rows,
                more: sample.more,
                busyText: "Flattening…",
                execute: async function (onProgress) {
                    const r = await applyCardUpdates(plan.changes, "flatten", onProgress);
                    return {
                        summary: "Flattened " + r.changed + " cards (daily limit " + limit + " cards)",
                        batches: r.batches,
                    };
                },
            };
        });
    }

    async function previewReschedule(mode) {
        if (state.busy || state.preview) return;
        await withBusy(mode === "recent" ? "Reading recently reviewed cards…" : "Reading cards…", async function () {
            const timing = await ensureScopeReady();
            const base = currentSearch();
            if (state.settings.scope === "current" && !base) {
                throw new Error("Current deck not found; cannot determine scope.");
            }
            const search = (base ? base + " " : "") + "-is:new -is:suspended";
            const rawCards = await loadCardsForSearch(search);
            let cards = rawCards.filter(function (c) {
                return c.queue !== -1 && c.queue !== 0 && c.queue !== 4;
            });
            let recentApprox = false;
            if (mode === "recent") {
                const recent = await loadRecentReviewedSet(timing);
                if (recent.approx) {
                    recentApprox = true;
                    const cutoff = recent.cutoffSec;
                    cards = cards.filter(function (c) {
                        const lrt = toNum(c.raw && c.raw.lastReviewTimeSecs, 0);
                        return lrt > 0 && lrt >= cutoff;
                    });
                } else {
                    cards = cards.filter(function (c) {
                        return recent.set.has(c.id);
                    });
                }
            }
            if (cards.length === 0) {
                state.message = {
                    tone: "info",
                    text:
                        mode === "recent"
                            ? "No reschedulable cards reviewed in the last " + clampInt(state.settings.daysToReschedule, 1, 365, 7) + " days."
                            : "No reschedulable cards in scope.",
                };
                return;
            }
            cards.sort(function (a, b) {
                return a.interval - b.interval || a.id - b.id;
            });
            updateBusyText("Recomputing memory state… 0 / " + cards.length);
            const states = await computeMemoryStates(cards, function (done, total) {
                updateBusyText("Recomputing memory state… " + done + " / " + total);
            });
            updateBusyText("Computing new intervals and load balancing…");
            const configForCard = await buildConfigLookup(cards);
            const settings = state.settings;
            const loadCtx = buildLoadContext(cards, timing, configForCard, settings);
            let manualDueSet = null;
            let manualApprox = false;
            if (!settings.rescheduleSetDueDate) {
                manualDueSet = await loadManualDueSet();
                if (manualDueSet === null) {
                    manualDueSet = new Set();
                    manualApprox = true;
                }
            }
            const easySpecific = isoDatesToOffsets(settings.easyDates, timing.baseDate, timing.today);
            const threshold = normalizeFloat(settings.rescheduleThreshold, 0, 0.5, 0);
            const plan = planRescheduleWithStates(cards, states, {
                timing: timing,
                configForCard: configForCard,
                settings: settings,
                loadCtx: loadCtx,
                manualDueSet: manualDueSet,
                rescheduleSetDueDate: settings.rescheduleSetDueDate,
                applyEasyDays: false,
                easySpecificDueDates: easySpecific,
                threshold: threshold,
                autoReschedule: false,
                recompute: true,
            });
            if (plan.stateCount === 0) {
                state.message = {
                    tone: "info",
                    text:
                        "No reschedulable cards (missing review history or memory state)." +
                        (plan.skippedNoState > 0 ? "Skipped " + plan.skippedNoState + " cards." : ""),
                };
                return;
            }
            const columns = ["Card ID", "Old Due", "New Due", "Old Interval", "New Interval", "New Stability S"];
            const rows = plan.changes.slice(0, PREVIEW_ROW_LIMIT).map(function (ch) {
                return [
                    String(ch.card.id),
                    formatDate(dateForDue(timing.baseDate, timing.today, ch.oldDue)),
                    formatDate(dateForDue(timing.baseDate, timing.today, ch.newDue)),
                    String(ch.oldIvl),
                    String(ch.newIvl),
                    String(Math.round(ch.stability * 100) / 100),
                ];
            });
            const more = Math.max(0, plan.changes.length - rows.length);
            const parts = [
                "Will recompute memory state for " + plan.stateCount + " cards",
                "Adjust intervals and due dates for " + plan.reviewChanged + " review cards",
            ];
            if (plan.skippedThreshold > 0) parts.push("Skipped by threshold: " + plan.skippedThreshold);
            if (plan.skippedManual > 0) parts.push("Skipped manual reschedule: " + plan.skippedManual);
            if (plan.skippedNoState > 0) parts.push("Skipped without memory state: " + plan.skippedNoState);
            if (manualApprox) parts.push("Could not read manual reschedule records; cards with manually set due dates were not filtered");
            if (recentApprox) parts.push("Could not read revlog; the recent-review scope is approximated by each card's last review time");
            let summary = parts.join("; ") + ".";
            if (plan.changes.length > 0) {
                const newDueDates = plan.changes
                    .map(function (ch) {
                        return ch.newDue;
                    })
                    .sort(function (a, b) {
                        return a - b;
                    });
                summary +=
                    " New due date range: " +
                    formatDate(dateForDue(timing.baseDate, timing.today, newDueDates[0])) +
                    " ~ " +
                    formatDate(dateForDue(timing.baseDate, timing.today, newDueDates[newDueDates.length - 1])) +
                    ".";
            }
            state.preview = {
                kind: "reschedule",
                title: mode === "recent" ? "Reschedule recently reviewed cards" : "Reschedule all cards",
                summary: summary,
                columns: columns,
                rows: rows,
                more: more,
                busyText: "Writing reschedule results…",
                execute: async function (onProgress) {
                    const r = await applyRawUpdates(plan.updates, onProgress);
                    let extra = "";
                    if (state.settings.autoDisperseAfterReschedule && plan.affectedNoteIds.size > 0) {
                        const d = await applyDisperseForNotes(plan.affectedNoteIds, null);
                        if (d.changed > 0) extra = "; auto-dispersed " + d.changed + " siblings";
                    }
                    return {
                        summary: "Recomputed memory state for " + plan.stateCount + " cards and adjusted " + plan.reviewChanged + " review cards" + extra,
                        batches: r.batches,
                    };
                },
            };
        });
    }

    async function previewScheduleBreak() {
        if (state.busy || state.preview) return;
        const breakDays = clampInt(state.settings.breakDays, 1, 60, 3);
        const spreadDays = clampInt(state.settings.breakSpreadDays, 1, 180, 7);
        state.settings.breakDays = breakDays;
        state.settings.breakSpreadDays = spreadDays;
        persistSettings();
        await withBusy("Analyzing Schedule Break window…", async function () {
            const timing = await ensureScopeReady();
            const base = currentSearch();
            if (state.settings.scope === "current" && !base) throw new Error("Current deck not found; cannot determine scope.");
            const windowEnd = timing.today + breakDays + spreadDays - 1;
            const search = (base ? base + " " : "") + "is:review";
            const all = await loadCardsForSearch(search);
            const cards = all.filter(function (c) {
                return (
                    c.ctype === 2 &&
                    c.queue !== -1 &&
                    c.queue !== 0 &&
                    c.queue !== 4 &&
                    cardEffectiveDue(c) <= windowEnd
                );
            });
            if (cards.length === 0) {
                state.message = { tone: "info", text: "No due review cards in the Schedule Break window." };
                return;
            }
            const missing = cards.filter(function (c) {
                return !(c.memoryState && c.stability > 0);
            });
            let states = null;
            if (missing.length > 0) {
                updateBusyText("Computing missing memory states… 0 / " + missing.length);
                states = await computeMemoryStates(missing, function (done, total) {
                    updateBusyText("Computing missing memory states… " + done + " / " + total);
                });
            }
            const plan = planScheduleBreakWithStates(cards, timing, breakDays, spreadDays, states);
            if (plan.changes.length === 0) {
                state.message = {
                    tone: "info",
                    text:
                        plan.skipped > 0
                            ? "Cards in the window are missing memory state; skipped " + plan.skipped + " cards."
                            : "No reschedulable review cards in the Schedule Break window.",
                };
                return;
            }
            const sample = sampleChangeRows(plan.changes, PREVIEW_ROW_LIMIT, timing);
            const firstDate = formatDate(dateForDue(timing.baseDate, timing.today, plan.breakEnd + 1));
            const lastDate = formatDate(dateForDue(timing.baseDate, timing.today, plan.windowEnd));
            state.preview = {
                kind: "schedule-break",
                title: "Schedule Break (" + breakDays + " break days + " + spreadDays + " spread days)",
                summary:
                    "Break: starting today for " +
                    breakDays +
                    " days; spread days: " +
                    firstDate +
                    " ~ " +
                    lastDate +
                    ". Review cards in window: " +
                    plan.windowTotal +
                    ", due during break: " +
                    plan.breakPeriodCards +
                    "; will update " +
                    plan.changes.length +
                    " cards" +
                    (plan.skipped > 0 ? ", skipped " + plan.skipped + " cards (missing memory state)" : "") +
                    ".",
                columns: CHANGE_TABLE_COLUMNS,
                rows: sample.rows,
                more: sample.more,
                busyText: "Redistributing Schedule Break cards…",
                execute: async function (onProgress) {
                    const r = await applyCardUpdates(plan.changes, "reschedule", onProgress);
                    let extra = "";
                    if (state.settings.autoDisperseAfterReschedule) {
                        const nids = new Set();
                        plan.changes.forEach(function (ch) {
                            if (ch.card.noteId) nids.add(ch.card.noteId);
                        });
                        const d = await applyDisperseForNotes(nids, null);
                        if (d.changed > 0) extra = "; auto-dispersed " + d.changed + " siblings";
                    }
                    return {
                        summary:
                            "Redistributed " + r.changed + " cards (" + breakDays + " break days, " + spreadDays + " spread days)" + extra,
                        batches: r.batches,
                    };
                },
            };
        });
    }

    async function previewEasyDaysOriginal() {
        if (state.busy || state.preview) return;
        await withBusy("Analyzing cards due within the next 35 days…", async function () {
            const timing = await ensureScopeReady();
            const all = await loadCardsForSearch("is:review");
            const today = timing.today;
            const cards = all
                .filter(function (c) {
                    if (!(c.stability > 0) || !c.memoryState) return false;
                    if (c.queue === -1 || c.queue === 0 || c.queue === 4) return false;
                    const due = cardEffectiveDue(c);
                    return due >= today && due <= today + 34;
                })
                .sort(function (a, b) {
                    return a.interval - b.interval || a.id - b.id;
                });
            if (cards.length === 0) {
                state.message = {
                    tone: "info",
                    text: "No due cards with FSRS memory state within the next 35 days to apply Easy Days to.",
                };
                return;
            }
            updateBusyText("Recomputing memory state… 0 / " + cards.length);
            const states = await computeMemoryStates(cards, function (done, total) {
                updateBusyText("Recomputing memory state… " + done + " / " + total);
            });
            updateBusyText("Rescheduling by Easy Days weights and load balancing…");
            const configForCard = await buildConfigLookup(all);
            const loadCtx = buildLoadContext(all, timing, configForCard, state.settings);
            const easySpecific = isoDatesToOffsets(state.settings.easyDates, timing.baseDate, today);
            const plan = planRescheduleWithStates(cards, states, {
                timing: timing,
                configForCard: configForCard,
                settings: state.settings,
                loadCtx: loadCtx,
                manualDueSet: null,
                rescheduleSetDueDate: true,
                applyEasyDays: true,
                easySpecificDueDates: easySpecific,
                threshold: 0,
                autoReschedule: false,
                recompute: true,
            });
            if (plan.stateCount === 0) {
                state.message = { tone: "info", text: "No reschedulable cards (missing review history or memory state)." };
                return;
            }
            const sample = sampleChangeRows(plan.changes, PREVIEW_ROW_LIMIT, timing);
            state.preview = {
                kind: "easy-days-original",
                title: "Apply original Easy Days (reschedule intervals, all decks)",
                summary:
                    "Will recompute " +
                    plan.stateCount +
                    " cards due within the next 35 days using the original Easy Days logic (adjusting " +
                    plan.reviewChanged +
                    " review cards' intervals and due dates; load balancing uses weekday weights and specific easy dates; skipped " +
                    plan.skippedNoState +
                    " cards).",
                columns: CHANGE_TABLE_COLUMNS,
                rows: sample.rows,
                more: sample.more,
                busyText: "Applying Easy Days reschedule results…",
                execute: async function (onProgress) {
                    const r = await applyRawUpdates(plan.updates, onProgress);
                    let extra = "";
                    if (state.settings.autoDisperseAfterReschedule && plan.affectedNoteIds.size > 0) {
                        const d = await applyDisperseForNotes(plan.affectedNoteIds, null);
                        if (d.changed > 0) extra = "; auto-dispersed " + d.changed + " siblings";
                    }
                    return {
                        summary: "Recomputed " + plan.stateCount + " cards with original Easy Days logic (adjusted " + plan.reviewChanged + ")" + extra,
                        batches: r.batches,
                    };
                },
            };
        });
    }

    async function previewEasySpecificDates() {
        if (state.busy || state.preview) return;
        await withBusy("Reading specific easy dates…", async function () {
            const timing = await ensureScopeReady();
            const dates = (state.settings.easyDates || []).filter(function (s) {
                return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseIsoDateToLocalMs(s));
            });
            if (dates.length === 0) {
                state.message = { tone: "info", text: "No specific easy dates configured." };
                return;
            }
            const allOffsets = isoDatesToOffsets(dates, timing.baseDate, timing.today);
            const futureOffsets = new Set();
            allOffsets.forEach(function (d) {
                if (d >= timing.today) futureOffsets.add(d);
            });
            const futureDates = dates.filter(function (s) {
                return dayNumberOfIso(s) >= dayNumberOfDate(timing.baseDate);
            });
            if (futureOffsets.size === 0) {
                state.message = { tone: "info", text: "All configured specific easy dates are before today and have passed." };
                return;
            }
            const all = await loadCardsForSearch("is:review");
            const today = timing.today;
            const cards = all
                .filter(function (c) {
                    if (!(c.stability > 0) || !c.memoryState) return false;
                    if (c.queue === -1 || c.queue === 0 || c.queue === 4) return false;
                    return futureOffsets.has(cardEffectiveDue(c));
                })
                .sort(function (a, b) {
                    return a.interval - b.interval || a.id - b.id;
                });
            if (cards.length === 0) {
                state.message = { tone: "info", text: "No review cards due on specific easy dates." };
                return;
            }
            updateBusyText("Recomputing memory state… 0 / " + cards.length);
            const states = await computeMemoryStates(cards, function (done, total) {
                updateBusyText("Recomputing memory state… " + done + " / " + total);
            });
            updateBusyText("Rescheduling by specific easy dates…");
            const configForCard = await buildConfigLookup(all);
            const loadCtx = buildLoadContext(all, timing, configForCard, state.settings);
            const plan = planRescheduleWithStates(cards, states, {
                timing: timing,
                configForCard: configForCard,
                settings: state.settings,
                loadCtx: loadCtx,
                manualDueSet: null,
                rescheduleSetDueDate: true,
                applyEasyDays: true,
                easySpecificDueDates: futureOffsets,
                threshold: 0,
                autoReschedule: false,
                recompute: true,
            });
            if (plan.stateCount === 0) {
                state.message = { tone: "info", text: "No reschedulable cards (missing review history or memory state)." };
                return;
            }
            const sample = sampleChangeRows(plan.changes, PREVIEW_ROW_LIMIT, timing);
            state.preview = {
                kind: "easy-specific-dates",
                title: "Apply specific-date Easy Days (reschedule intervals, all decks)",
                summary:
                    "Specific easy dates: " +
                    futureDates.join(", ") +
                    "; will recompute " +
                    plan.stateCount +
                    " cards due within the next 35 days using the original Easy Days logic (adjusting " +
                    plan.reviewChanged +
                    " review cards' intervals and due dates to avoid these dates; skipped " +
                    plan.skippedNoState +
                    " cards).",
                columns: CHANGE_TABLE_COLUMNS,
                rows: sample.rows,
                more: sample.more,
                busyText: "Applying specific-date Easy Days…",
                execute: async function (onProgress) {
                    const r = await applyRawUpdates(plan.updates, onProgress);
                    let extra = "";
                    if (state.settings.autoDisperseAfterReschedule && plan.affectedNoteIds.size > 0) {
                        const d = await applyDisperseForNotes(plan.affectedNoteIds, null);
                        if (d.changed > 0) extra = "; auto-dispersed " + d.changed + " siblings";
                    }
                    return {
                        summary: "Recomputed " + plan.stateCount + " cards with specific-date Easy Days (adjusted " + plan.reviewChanged + ")" + extra,
                        batches: r.batches,
                    };
                },
            };
        });
    }

    async function computeStepsStats() {
        if (state.busy || state.preview) return;
        await withBusy("Computing Steps Stats…", async function () {
            try {
                const timing = await ensureScopeReady();
                let cardLim = "";
                let scopeNote = "All decks (whole collection)";
                if (state.settings.scope === "current") {
                    if (!state.scope.deckId) throw new Error("Current deck not found.");
                    let presetId = 0;
                    let presetName = "";
                    let deckIds = [];
                    try {
                        const cfg = await getDeckConfig(state.scope.deckId);
                        if (cfg) {
                            presetId = cfg.configId;
                            presetName = cfg.name || String(cfg.configId);
                        }
                        if (presetId) {
                            const meta = await loadDeckTreeMeta();
                            const matching = [];
                            const slice = meta.slice(0, 120);
                            for (let i = 0; i < slice.length; i += 5) {
                                const chunk = slice.slice(i, i + 5);
                                const results = await Promise.all(
                                    chunk.map(async function (d) {
                                        return [d.id, d.filtered, await getDeckConfig(d.id)];
                                    })
                                );
                                for (let j = 0; j < results.length; j++) {
                                    if (results[j][1]) continue;
                                    if (results[j][2] && results[j][2].configId === presetId) matching.push(results[j][0]);
                                }
                            }
                            if (matching.length > 0) {
                                deckIds = matching;
                                scopeNote = "All decks in current deck preset \"" + (presetName || presetId) + "\"";
                            }
                        }
                        if (deckIds.length === 0) {
                            const meta = await loadDeckTreeMeta();
                            deckIds = deckIdsUnder(meta, state.scope.deckId);
                            scopeNote = "Current deck \"" + (state.scope.deckName || state.scope.deckId) + "\"";
                        }
                    } catch (err) {
                        const meta = await loadDeckTreeMeta();
                        deckIds = deckIdsUnder(meta, state.scope.deckId);
                        scopeNote = "Current deck \"" + (state.scope.deckName || state.scope.deckId) + "\"";
                    }
                    cardLim = deckIds.length
                        ? "cid in (select id from cards where did in (" +
                          deckIds
                              .map(function (n) {
                                  return Math.trunc(n);
                              })
                              .join(",") +
                          "))"
                        : "";
                }
                let periodLim = "";
                const period = state.settings.stepsPeriod;
                if (period === "year" || period === "month") {
                    const days = period === "year" ? 365 : 31;
                    const baseSec = timing.nextDayAt > 0 ? timing.nextDayAt : Math.floor(Date.now() / 1000);
                    const cutoffMs = Math.round((baseSec - days * DAY_SECS) * 1000);
                    periodLim = "first_id > " + cutoffMs;
                }
                const cardSql = cardLim ? "AND " + cardLim : "";
                const periodSql = periodLim ? " AND " + periodLim : "";
                const qLearning =
                    "WITH first_review AS (SELECT cid, MIN(id) AS first_id, ease AS first_rating FROM revlog WHERE ease BETWEEN 1 AND 4 AND type = 0 " +
                    cardSql +
                    " GROUP BY cid" +
                    (periodLim ? " HAVING " + periodLim : "") +
                    "), second_review AS (SELECT r.cid, r.id AS second_id, CASE WHEN r.ease=1 THEN 0 ELSE 1 END AS recall, ROW_NUMBER() OVER (PARTITION BY r.cid ORDER BY r.id) AS review_order FROM revlog r JOIN first_review fr ON r.cid = fr.cid AND r.id > fr.first_id WHERE r.ease BETWEEN 1 AND 4), review_stats AS (SELECT fr.first_rating, (sr.second_id - fr.first_id) / 1000.0 AS delta_t, sr.recall FROM first_review fr JOIN second_review sr ON fr.cid = sr.cid WHERE sr.review_order = 1) SELECT first_rating, delta_t, recall FROM review_stats WHERE first_rating BETWEEN 1 AND 3 ORDER BY first_rating, delta_t";
                const makeThirdQuery = function (firstRating, secondRating) {
                    return (
                        "WITH first_review AS (SELECT cid, MIN(id) AS first_id, ease AS first_rating FROM revlog WHERE ease BETWEEN 1 AND 4 AND type = 0 " +
                        cardSql +
                        " GROUP BY cid HAVING first_rating = " +
                        firstRating +
                        (periodLim ? " AND " + periodLim : "") +
                        "), second_review AS (SELECT r.cid, r.id AS second_id, r.ease AS second_rating, ROW_NUMBER() OVER (PARTITION BY r.cid ORDER BY r.id) AS review_order FROM revlog r JOIN first_review fr ON r.cid = fr.cid AND r.id > fr.first_id WHERE r.ease BETWEEN 1 AND 4), third_review AS (SELECT r.cid, r.id AS third_id, CASE WHEN r.ease=1 THEN 0 ELSE 1 END AS recall, ROW_NUMBER() OVER (PARTITION BY r.cid ORDER BY r.id) AS review_order FROM revlog r JOIN second_review sr ON r.cid = sr.cid AND r.id > sr.second_id WHERE r.ease BETWEEN 1 AND 4), review_stats AS (SELECT fr.first_rating, sr.second_rating, (tr.third_id - sr.second_id) / 1000.0 AS delta_t, tr.recall FROM first_review fr JOIN second_review sr ON fr.cid = sr.cid JOIN third_review tr ON sr.cid = tr.cid WHERE sr.review_order = 1 AND tr.review_order = 1) SELECT delta_t, recall FROM review_stats WHERE second_rating = " +
                        secondRating +
                        " ORDER BY delta_t"
                    );
                };
                const qAgainThenGood = makeThirdQuery(1, 3);
                const qGoodThenAgain = makeThirdQuery(3, 1);
                const qRelearning =
                    "WITH first_fail AS (SELECT cid, id AS first_id FROM revlog WHERE type = 1 AND ease = 1 " +
                    cardSql +
                    periodSql +
                    "), next_review AS (SELECT f.cid, f.first_id, MIN(r.id) AS next_id, CASE WHEN r.ease = 1 THEN 0 ELSE 1 END AS recall FROM first_fail f JOIN revlog r ON f.cid = r.cid AND r.id > f.first_id WHERE r.ease BETWEEN 1 AND 4 GROUP BY f.cid, f.first_id), review_stats AS (SELECT nr.cid, (nr.next_id - nr.first_id) / 1000.0 AS delta_t, nr.recall FROM next_review nr) SELECT delta_t, recall FROM review_stats ORDER BY delta_t";
                updateBusyText("Querying first-review records…");
                const learning = await dbQuery(qLearning, []);
                const againThenGood = await dbQuery(qAgainThenGood, []);
                const goodThenAgain = await dbQuery(qGoodThenAgain, []);
                updateBusyText("Querying relearning records…");
                const relearning = await dbQuery(qRelearning, []);
                const results = computeStepsStatsResults({
                    learning: learning,
                    againThenGood: againThenGood,
                    goodThenAgain: goodThenAgain,
                    relearning: relearning,
                });
                const hasData = Object.keys(results.stats).length > 0;
                const periodLabel = period === "year" ? "Last year" : period === "month" ? "Last month" : "All time";
                state.steps = {
                    stats: results.stats,
                    stability: results.stability,
                    summaryText: "Scope: " + scopeNote + " · Time: " + periodLabel + (hasData ? "" : " · Not enough data"),
                };
                state.stepsError = null;
                if (!hasData) {
                    state.message = { tone: "info", text: "No review records for Steps Stats." };
                }
            } catch (err) {
                state.steps = null;
                state.stepsError = errorText(err);
                state.message = { tone: "error", text: "Steps Stats failed: " + state.stepsError };
            }
        });
    }

    async function previewRemedy(undo) {
        if (state.busy || state.preview) return;
        await withBusy(undo ? "Reading last Remedy record…" : "Finding Hard review records…", async function () {
            await ensureScopeReady();
            if (undo) {
                const rec = state.settings.remedyRecord;
                if (!rec || !rec.ids || rec.ids.length === 0) {
                    state.message = { tone: "info", text: "No Remedy record to undo." };
                    return;
                }
                const ids = rec.ids.slice();
                state.preview = {
                    kind: "remedy-undo",
                    title: "Undo last Remedy Hard Misuse",
                    summary:
                        "Will restore the saved " +
                        ids.length +
                        " revlog entries from ease=1 back to ease=2 (usn=-1). Record from " +
                        (rec.startDate || "?") +
                        " ~ " +
                        (rec.endDate || "?") +
                        ", scope: " +
                        (rec.scope || "All decks") +
                        ".",
                    warning:
                        "This directly modifies review history (revlog) and does not enter the undo stack; confirm this is the most recent Remedy record. If sync misbehaves, you may need to choose one-way/full upload during sync.",
                    columns: [],
                    rows: [],
                    more: 0,
                    danger: true,
                    confirmLabel: "Confirm restore",
                    ackText: "I confirm restoring these " + ids.length + " Hard review records to ease=2.",
                    busyText: "Restoring revlog…",
                    execute: async function () {
                        await dbExecuteMany(
                            "UPDATE revlog SET ease = 2, usn = -1 WHERE id = ?",
                            ids.map(function (id) {
                                return [id];
                            })
                        );
                        state.settings.remedyRecord = null;
                        persistSettings();
                        return {
                            summary: "Restored " + ids.length + " revlog entries to ease=2",
                            batches: 1,
                            noUndo: true,
                            note: "Directly modifies review history; not added to the undo stack",
                        };
                    },
                };
                return;
            }
            const startDate = /^\d{4}-\d{2}-\d{2}$/.test(state.settings.remedyStartDate || "")
                ? state.settings.remedyStartDate
                : "2006-01-01";
            const endDate = /^\d{4}-\d{2}-\d{2}$/.test(state.settings.remedyEndDate || "")
                ? state.settings.remedyEndDate
                : todayIsoDate();
            const startMs = parseIsoDateToLocalMs(startDate);
            const endMs = parseIsoDateToLocalMs(endDate);
            if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
                throw new Error("Check the Remedy start/end dates (format YYYY-MM-DD, and end date not earlier than start date).");
            }
            const endExclusive = endMs + 86400000;
            let deckIds = [];
            let scopeLabel = "All decks";
            if (state.settings.scope === "current") {
                if (!state.scope.deckId) throw new Error("Current deck not found.");
                const meta = await loadDeckTreeMeta();
                deckIds = deckIdsUnder(meta, state.scope.deckId);
                scopeLabel = "Current deck \"" + (state.scope.deckName || state.scope.deckId) + "\"";
            }
            let sql = "SELECT id FROM revlog WHERE ease = 2 AND id > ? AND id < ?";
            const args = [startMs, endExclusive];
            if (deckIds.length > 0) {
                sql +=
                    " AND cid IN (SELECT id FROM cards WHERE (CASE WHEN odid = 0 THEN did ELSE odid END) IN (" +
                    deckIds
                        .map(function (n) {
                            return Math.trunc(n);
                        })
                        .join(",") +
                    "))";
            }
            updateBusyText("Querying Hard review records…");
            const rows = await dbQuery(sql, args);
            const ids = [];
            for (let i = 0; i < rows.length; i++) {
                const n = Number(rows[i][0]);
                if (Number.isFinite(n)) ids.push(Math.trunc(n));
            }
            if (ids.length === 0) {
                state.message = {
                    tone: "info",
                    text: "No Hard (ease=2) review records in the specified date range and scope.",
                };
                return;
            }
            if (ids.length > 100000) {
                throw new Error("Too many matching review records (" + ids.length + "); narrow the date or deck scope.");
            }
            state.preview = {
                kind: "remedy",
                title: "Remedy Hard Misuse(Hard → Again)",
                summary:
                    "Scope: " +
                    scopeLabel +
                    "; dates: " +
                    startDate +
                    " ~ " +
                    endDate +
                    "; matched " +
                    ids.length +
                    " ease=2 review records will be changed to ease=1 (usn=-1).",
                warning:
                    "Important: this directly modifies review history (revlog) and affects FSRS parameter calculation and sync; it does not enter the undo stack. Export/back up the collection first and prepare for one-way/full upload during sync. Confirm with the checkbox before execution; database failures roll back the transaction.",
                columns: ["revlog id sample"],
                rows: ids.slice(0, 10).map(function (id) {
                    return [String(id)];
                }),
                more: Math.max(0, ids.length - 10),
                danger: true,
                confirmLabel: "Confirm modifying " + ids.length + " records",
                ackText: "I understand this changes " + ids.length + " Hard reviews to Again (directly modifying review history) and I have backed up.",
                busyText: "Modifying revlog…",
                execute: async function () {
                    await dbExecuteMany(
                        "UPDATE revlog SET ease = 1, usn = -1 WHERE id = ?",
                        ids.map(function (id) {
                            return [id];
                        })
                    );
                    state.settings.remedyRecord = {
                        ids: ids.slice(),
                        at: Date.now(),
                        startDate: startDate,
                        endDate: endDate,
                        scope: scopeLabel,
                    };
                    const saved = persistSettings();
                    return {
                        summary:
                            "Changed " +
                            ids.length +
                            " Hard review records to Again" +
                            (saved ? "" : " (note: the undo record could not be written to local storage; quota may be exceeded)"),
                        batches: 1,
                        noUndo: true,
                        note: "Directly modifies review history; not added to the undo stack; use \"Undo last Remedy\" to restore",
                    };
                },
            };
        });
    }

    async function previewClearCustomData() {
        if (state.busy || state.preview) return;
        await withBusy("Finding cards with custom data…", async function () {
            let ids = null;
            let approx = false;
            try {
                const rows = await dbQuery(
                    "SELECT id FROM cards WHERE data != '' AND json_extract(data, '$.cd') IS NOT NULL",
                    []
                );
                ids = [];
                for (let i = 0; i < rows.length; i++) {
                    const n = Number(rows[i][0]);
                    if (Number.isFinite(n)) ids.push(Math.trunc(n));
                }
            } catch (err) {
                ids = null;
            }
            if (ids === null) {
                approx = true;
                const cards = await loadCardsForSearch("is:review");
                ids = cards
                    .filter(function (c) {
                        return !!c.customData;
                    })
                    .map(function (c) {
                        return c.id;
                    });
            }
            if (ids.length === 0) {
                state.message = { tone: "info", text: "No cards with custom data found." };
                return;
            }
            state.preview = {
                kind: "clear-custom-data",
                title: "Clear custom data",
                summary:
                    "Will find " +
                    ids.length +
                    " cards with custom data across all decks and clear their custom_data (cd)." +
                    (approx ? " (database query unavailable; approximated by scanning review cards)" : ""),
                columns: [],
                rows: [],
                more: 0,
                busyText: "Clearing custom data…",
                execute: async function (onProgress) {
                    const cards = await fetchCardsByIds(ids);
                    const raws = [];
                    for (let i = 0; i < cards.length; i++) {
                        const raw = cloneRawCard(cards[i].raw);
                        raw.customData = "";
                        raws.push(raw);
                    }
                    const r = await applyRawUpdates(raws, onProgress);
                    return { summary: "Cleared custom data from " + r.changed + " cards", batches: r.batches };
                },
            };
        });
    }

    async function previewClearManualRescheduling() {
        if (state.busy || state.preview) return;
        await withBusy("Finding manual reschedule records…", async function () {
            const sql =
                "SELECT cur.id FROM revlog AS cur WHERE cur.type >= 4 AND cur.factor <> 0 AND (SELECT type FROM revlog WHERE id = (SELECT min(id) FROM revlog WHERE id > cur.id AND cid = cur.cid)) >= 4";
            updateBusyText("Querying manual reschedule records…");
            const rows = await dbQuery(sql, []);
            const ids = [];
            for (let i = 0; i < rows.length; i++) {
                const n = Number(rows[i][0]);
                if (Number.isFinite(n)) ids.push(Math.trunc(n));
            }
            if (ids.length === 0) {
                state.message = { tone: "info", text: "No manual reschedule records to clear." };
                return;
            }
            if (ids.length > 100000) {
                throw new Error("Too many matching records (" + ids.length + "); aborted.");
            }
            state.preview = {
                kind: "clear-manual-rescheduling",
                title: "Clear manual reschedule records (delete revlog)",
                summary:
                    "Matched " +
                    ids.length +
                    " consecutive manual/reschedule revlog records (original SQL condition); they will be deleted from revlog.",
                warning:
                    "Important: this directly deletes review history records, affecting stats and FSRS parameters, and does not enter the undo stack; the original warns that one-way sync is needed. Back up/export first and confirm with the checkbox before execution; failures attempt to roll back the transaction.",
                columns: ["revlog id sample"],
                rows: ids.slice(0, 10).map(function (id) {
                    return [String(id)];
                }),
                more: Math.max(0, ids.length - 10),
                danger: true,
                confirmLabel: "Confirm deleting " + ids.length + " records",
                ackText: "I understand this directly deletes these " + ids.length + " review history records with no undo, and I have backed up.",
                busyText: "Deleting revlog…",
                execute: async function () {
                    await dbExecuteMany(
                        "DELETE FROM revlog WHERE id = ?",
                        ids.map(function (id) {
                            return [id];
                        })
                    );
                    return {
                        summary: "Deleted " + ids.length + " manual reschedule revlog records",
                        batches: 1,
                        noUndo: true,
                        note: "Directly modifies review history; not added to the undo stack",
                    };
                },
            };
        });
    }

    async function applyPresetWeightsIfNeeded() {
        if (!state.settings.weightsFromPreset) return;
        if (state.settings.scope !== "current" || !state.scope.deckId) return;
        try {
            const cfg = await getDeckConfig(state.scope.deckId);
            if (!cfg || !Array.isArray(cfg.easyDaysPercentages) || cfg.easyDaysPercentages.length !== 7) return;
            const weights = cfg.easyDaysPercentages.map(function (v) {
                return clampInt(Math.round(Number(v) * 100), 0, 100, 100);
            });
            state.settings.weekdayWeights = weights;
            persistSettings();
        } catch (err) {
            /* keep current weights */
        }
    }

    async function fillWeightsFromPreset() {
        if (state.busy || state.preview) return;
        await withBusy("Reading deck preset…", async function () {
            await ensureScopeReady();
            if (state.settings.scope !== "current") {
                state.message = { tone: "info", text: "Switch the scope to \"Current deck\" first, then read that deck preset's Easy Days weights." };
                return;
            }
            if (!state.scope.deckId) throw new Error("Current deck not found; cannot read preset.");
            const cfg = await getDeckConfig(state.scope.deckId);
            if (!cfg) throw new Error("Failed to read the current deck preset.");
            if (!Array.isArray(cfg.easyDaysPercentages) || cfg.easyDaysPercentages.length !== 7) {
                state.message = { tone: "info", text: "The current deck preset has no 7-day Easy Days weights (easyDaysPercentages)." };
                return;
            }
            const weights = cfg.easyDaysPercentages.map(function (v) {
                return clampInt(Math.round(Number(v) * 100), 0, 100, 100);
            });
            state.settings.weekdayWeights = weights;
            state.settings.weightsFromPreset = false;
            persistSettings();
            state.message = { tone: "success", text: "Read Easy Days weights (0–100) from the current deck preset: " + weights.join(" / ") };
        });
    }

    async function loadStats() {
        if (state.busy) return;
        await withBusy("Reading future due distribution…", async function () {
            try {
                const timing = await ensureScopeReady();
                const search = state.settings.scope === "all" ? "" : currentSearch();
                const res = await rpc("StatsService", "Graphs", { search: search, days: 365 });
                const fd = res && res.futureDue ? res.futureDue : null;
                const rawMap = fd ? (fd.futureDue != null ? fd.futureDue : fd.future_due) : null;
                const map = {};
                if (rawMap && typeof rawMap === "object") {
                    const keys = Object.keys(rawMap);
                    for (let i = 0; i < keys.length; i++) {
                        const offset = Number(keys[i]);
                        const count = Number(rawMap[keys[i]]);
                        if (Number.isFinite(offset) && Number.isFinite(count)) map[offset] = count;
                    }
                }
                const horizon = clampInt(state.settings.horizonDays, 1, 365, 30);
                state.stats = {
                    map: map,
                    horizon: horizon,
                    haveBacklog: fd ? !!fd.haveBacklog : false,
                    dailyLoad: fd ? Number(fd.dailyLoad || 0) : 0,
                    today: timing.today,
                    baseDate: timing.baseDate,
                    fetchedAt: Date.now(),
                };
                state.statsError = null;
            } catch (err) {
                state.stats = null;
                state.statsError = errorText(err);
                state.message = { tone: "error", text: "Failed to load future due distribution: " + state.statsError };
            }
        });
    }

    async function confirmPreview() {
        if (state.busy || !state.preview) return;
        const preview = state.preview;
        if (preview.ackText && !state.previewAck) {
            state.message = { tone: "info", text: "Check the confirmation box above before executing." };
            render();
            return;
        }
        state.preview = null;
        state.previewAckFor = null;
        state.previewAck = false;
        state.busy = true;
        state.busyText = preview.busyText || "Executing…";
        state.message = null;
        render();
        let result = null;
        let failure = null;
        try {
            result = await preview.execute(function (done, total) {
                state.busyText = "Executing… " + done + " / " + total;
                if (!disposed && state.panelOpen) render();
            });
        } catch (err) {
            failure = err;
        }
        state.busy = false;
        state.busyText = "";
        if (failure) {
            const text = errorText(failure);
            state.message = { tone: "error", text: "Execution failed: " + text };
            try {
                if (api && typeof api.notify === "function") api.notify("FSRS Helper failed: " + text, "error");
            } catch (e) {
                /* ignore */
            }
        } else if (result) {
            const batchNote = result.noUndo
                ? " (" + (result.note || "This operation is not added to the undo stack; back up first") + ")"
                : result.batches > 1
                  ? " (" + result.batches + " batches updated; press Ctrl+Z " + result.batches + " times to undo)"
                  : " (Done; press Ctrl+Z in the main window to undo)";
            state.message = { tone: "success", text: result.summary + batchNote };
            try {
                if (api && typeof api.notify === "function") api.notify(result.summary, "success");
            } catch (e) {
                /* ignore */
            }
            try {
                if (api && typeof api.refresh === "function") api.refresh();
            } catch (e) {
                /* ignore */
            }
        }
        if (!disposed) render();
    }

    /* ======================================================================
     * Layer, keyboard handling, FAB and lifecycle
     * ====================================================================== */

    async function getFreshTiming() {
        const t = await getTiming();
        return { today: t.today, nextDayAt: t.nextDayAt, baseDate: computeBaseDate(t) };
    }

    async function autoRescheduleForIds(cids) {
        const fetched = await fetchCardsByIds(cids);
        let manualSet = null;
        if (state.settings.rescheduleSetDueDate !== true) manualSet = await loadManualDueSet();
        const cards = fetched
            .filter(function (c) {
                if (c.queue === -1 || c.queue === 0 || c.queue === 4) return false;
                if (manualSet && manualSet.has(c.id)) return false;
                return true;
            })
            .sort(function (a, b) {
                return a.interval - b.interval || a.id - b.id;
            });
        if (cards.length === 0) return { changed: 0, total: 0 };
        const states = await computeMemoryStates(cards, null);
        const configForCard = await buildConfigLookup(cards);
        const timing = await getFreshTiming();
        const updates = [];
        let changed = 0;
        for (let i = 0; i < cards.length; i++) {
            const card = cards[i];
            const st = states.get(card.id);
            if (!st) continue;
            const raw = cloneRawCard(card.raw);
            raw.memoryState = { stability: st.stability, difficulty: st.difficulty };
            if (st.decay) raw.decay = st.decay;
            if (card.ctype === 2) {
                const cfg = configForCard(card);
                const dr = getDrForCard(card, cfg);
                const decay = Number(st.decay || raw.decay || cardDecayValue(card)) || 0.5;
                raw.desiredRetention = dr;
                const baseIvl = nextInterval(st.stability, dr, -decay);
                let newIvl = Math.max(1, Math.round(baseIvl));
                if (baseIvl >= 2.5) {
                    try {
                        const fuzz = await rpc("SchedulerService", "FuzzDelta", {
                            cardId: card.id,
                            interval: Math.max(1, Math.round(baseIvl)),
                        });
                        const delta =
                            fuzz && fuzz.deltaDays != null
                                ? Number(fuzz.deltaDays)
                                : fuzz && fuzz.delta_days != null
                                  ? Number(fuzz.delta_days)
                                  : 0;
                        newIvl = Math.max(1, Math.round(baseIvl) + (Number.isFinite(delta) ? delta : 0));
                    } catch (err) {
                        newIvl = Math.max(1, Math.round(baseIvl));
                    }
                }
                const lastReview = lastReviewDayOf(card, timing);
                raw.interval = newIvl;
                const newDue = lastReview + newIvl;
                if (card.originalDeckId) raw.originalDue = newDue;
                else raw.due = newDue;
                raw.customData = withCustomTag(card.customData, "reschedule");
                changed++;
            }
            updates.push(raw);
        }
        if (updates.length === 0) return { changed: 0, total: 0 };
        const r = await applyRawUpdates(updates, null);
        return { changed: changed, total: updates.length, batches: r.batches };
    }

    async function snapshotRevlogIds() {
        try {
            const rows = await dbQuery("SELECT id FROM revlog", []);
            const set = new Set();
            for (let i = 0; i < rows.length; i++) {
                const n = Number(rows[i][0]);
                if (Number.isFinite(n)) set.add(n);
            }
            state.syncSnapshot = set;
        } catch (err) {
            state.syncSnapshot = null;
        }
    }

    async function collectNewRemoteCids() {
        if (!state.syncSnapshot) return [];
        const rows = await dbQuery("SELECT id FROM revlog", []);
        const nowSet = new Set();
        const newIds = [];
        for (let i = 0; i < rows.length; i++) {
            const n = Number(rows[i][0]);
            if (!Number.isFinite(n)) continue;
            nowSet.add(n);
            if (!state.syncSnapshot.has(n)) newIds.push(n);
        }
        state.syncSnapshot = nowSet;
        if (newIds.length === 0) return [];
        const cids = new Set();
        for (let i = 0; i < newIds.length; i += 400) {
            const chunk = newIds.slice(i, i + 400);
            const placeholders = chunk
                .map(function () {
                    return "?";
                })
                .join(",");
            const qrows = await dbQuery("SELECT DISTINCT cid FROM revlog WHERE id IN (" + placeholders + ")", chunk);
            for (let j = 0; j < qrows.length; j++) {
                const c = Number(qrows[j][0]);
                if (Number.isFinite(c)) cids.add(c);
            }
        }
        return Array.from(cids);
    }

    async function handleSyncEvent(payload) {
        if (!payload || typeof payload !== "object") return;
        const autoRes = state.settings.autoRescheduleAfterSync === true;
        const autoDisp = state.settings.autoDisperseAfterSync === true;
        if (!autoRes && !autoDisp) return;
        if (payload.type === "started") {
            if (state.busy || state.syncWork) return;
            state.syncSnapshotPromise = snapshotRevlogIds();
            await state.syncSnapshotPromise;
            state.syncSnapshotPromise = null;
            return;
        }
        if (payload.type !== "synced") return;
        if (state.busy || state.panelOpen || state.syncWork) return;
        if (state.syncSnapshotPromise) {
            try {
                await state.syncSnapshotPromise;
            } catch (e) {
                /* ignore */
            }
            state.syncSnapshotPromise = null;
        }
        if (!state.syncSnapshot) {
            if (state.settings.debugNotify) {
                try {
                    if (api && typeof api.notify === "function") {
                        api.notify("FSRS Helper: could not read revlog diff; skipping post-sync auto processing.", "info");
                    }
                } catch (e) {
                    /* ignore */
                }
            }
            return;
        }
        state.syncWork = true;
        try {
            const cids = await collectNewRemoteCids();
            if (cids.length === 0) return;
            if (autoRes) {
                const res = await autoRescheduleForIds(cids);
                if (state.settings.debugNotify && res.total > 0) {
                    try {
                        if (api && typeof api.notify === "function") {
                            api.notify("Auto-rescheduled after sync: " + res.total + " cards (adjusted " + res.changed + ")", "info");
                        }
                    } catch (e) {
                        /* ignore */
                    }
                }
                if (state.settings.autoDisperseAfterReschedule) {
                    const nids = await loadNoteIdsForCards(cids);
                    const d = await applyDisperseForNotes(nids, null);
                    if (d.changed > 0) {
                        try {
                            if (api && typeof api.notify === "function") {
                                api.notify("Auto-dispersed " + d.changed + " sibling cards after sync", "info");
                            }
                        } catch (e) {
                            /* ignore */
                        }
                    }
                }
            }
            if (autoDisp && !(autoRes && state.settings.autoDisperseAfterReschedule)) {
                const nids = await loadNoteIdsForCards(cids);
                const d = await applyDisperseForNotes(nids, null);
                if (d.changed > 0) {
                    try {
                        if (api && typeof api.notify === "function") {
                            api.notify("Auto-dispersed " + d.changed + " sibling cards after sync", "info");
                        }
                    } catch (e) {
                        /* ignore */
                    }
                }
            }
            try {
                if (api && typeof api.refresh === "function") api.refresh();
            } catch (e) {
                /* ignore */
            }
        } catch (err) {
            if (state.settings.debugNotify) {
                try {
                    if (api && typeof api.notify === "function") {
                        api.notify("Post-sync auto processing failed: " + errorText(err), "error");
                    }
                } catch (e) {
                    /* ignore */
                }
            }
        } finally {
            state.syncWork = false;
        }
    }

    async function autoDisperseForCard(cardId) {
        if (state.settings.autoDisperseWhenReview !== true) return;
        if (state.busy || state.syncWork || state.autoWork || state.panelOpen) return;
        state.autoWork = true;
        try {
            const cards = await fetchCardsByIds([cardId]);
            if (cards.length === 0) return;
            const noteId = cards[0].noteId;
            if (!noteId) return;
            const siblingIds = await fetchSearchIds("nid:" + noteId);
            if (siblingIds.length < 2) return;
            const sibCards = (await fetchCardsByIds(siblingIds)).filter(function (c) {
                return c.ctype === 2 && c.queue !== -1;
            });
            if (sibCards.length < 2) return;
            const configForCard = await buildConfigLookup(sibCards);
            const timing = await getFreshTiming();
            const plan = planDisperse(sibCards, timing, configForCard);
            if (plan.changes.length === 0) return;
            await applyCardUpdates(plan.changes, "disperse", null);
            try {
                if (api && typeof api.refresh === "function") api.refresh();
            } catch (e) {
                /* ignore */
            }
            if (state.settings.debugNotify) {
                try {
                    if (api && typeof api.notify === "function") {
                        api.notify("Auto-dispersed " + plan.changes.length + " sibling cards of note " + noteId, "info");
                    }
                } catch (e) {
                    /* ignore */
                }
            }
        } catch (err) {
            if (state.settings.debugNotify) {
                try {
                    if (api && typeof api.notify === "function") {
                        api.notify("Auto-disperse failed: " + errorText(err), "error");
                    }
                } catch (e) {
                    /* ignore */
                }
            }
        } finally {
            state.autoWork = false;
        }
    }

    function scheduleAutoDisperseForCard(cardId) {
        if (state.settings.autoDisperseWhenReview !== true) return;
        if (state.autoTimer) {
            clearTimeout(state.autoTimer);
            state.autoTimer = null;
        }
        state.autoTimer = setTimeout(function () {
            state.autoTimer = null;
            if (disposed) return;
            void autoDisperseForCard(cardId);
        }, 150);
    }

    function onDocumentClickCapture(e) {
        if (state.settings.autoDisperseWhenReview !== true) return;
        let btn = null;
        try {
            const tgt = e && e.target;
            if (tgt && typeof tgt.closest === "function") btn = tgt.closest('[data-testid^="review-rating-"]');
        } catch (err) {
            btn = null;
        }
        if (!btn) return;
        let cid = 0;
        try {
            const host = document.querySelector('[data-testid="review-card-content"]');
            cid = Number(host && host.getAttribute("data-card-id"));
        } catch (err) {
            cid = 0;
        }
        if (Number.isFinite(cid) && cid > 0) scheduleAutoDisperseForCard(cid);
    }

    function hideDsr() {
        if (state.dsrEl) {
            try {
                state.dsrEl.remove();
            } catch (e) {
                /* ignore */
            }
            state.dsrEl = null;
        }
        state.dsrCardId = 0;
        state.dsrToken++;
    }

    function ensureDsrEl() {
        if (state.dsrEl && state.dsrEl.parentNode) return state.dsrEl;
        const el = document.createElement("div");
        el.className = "awp-fsrs-helper-dsr";
        el.setAttribute("data-awp", "fsrs-helper");
        el.setAttribute("data-testid", "awp-fsrs-helper-dsr");
        el.hidden = true;
        if (document.body) document.body.appendChild(el);
        state.dsrEl = el;
        return el;
    }

    async function showDsrForCard(cardId) {
        if (state.settings.displayMemoryState !== true) {
            hideDsr();
            return;
        }
        const token = ++state.dsrToken;
        try {
            const timing = await getFreshTiming();
            const cardRes = await rpc("CardsService", "GetCard", { cid: cardId });
            if (disposed || token !== state.dsrToken || state.settings.displayMemoryState !== true) return;
            const card = normalizeCard(cardRes);
            const el = ensureDsrEl();
            let text;
            if (card.memoryState && card.stability > 0) {
                const difficulty = ((card.memoryState.difficulty - 1) / 9) * 100;
                const lrt = toNum(card.raw.lastReviewTimeSecs, 0);
                const elapsed =
                    lrt > 0 && timing.nextDayAt > 0 ? Math.max(0, Math.floor((timing.nextDayAt - lrt) / DAY_SECS)) : 0;
                const retrievability = powerForgettingCurve(elapsed, card.stability, -cardDecayValue(card));
                text =
                    "FSRS: enabled\nD: " +
                    difficulty.toFixed(0) +
                    "%\nS: " +
                    Math.round(card.stability * 100) / 100 +
                    " days\nR: " +
                    (retrievability * 100).toFixed(1) +
                    "%";
            } else {
                text = "FSRS: no memory state\nD: —\nS: —\nR: —";
            }
            el.textContent = text;
            el.hidden = false;
            state.dsrCardId = cardId;
        } catch (err) {
            /* ignore */
        }
    }

    function onReviewerShowAnswer(payload) {
        if (state.settings.displayMemoryState !== true) {
            hideDsr();
            return;
        }
        const cardId = Number(payload && payload.cardId);
        if (Number.isFinite(cardId) && cardId > 0) void showDsrForCard(cardId);
        else hideDsr();
    }

    function onReviewerShowQuestion() {
        hideDsr();
    }

    function getFocusable(root) {
        const selector =
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
        const list = root.querySelectorAll(selector);
        const out = [];
        for (let i = 0; i < list.length; i++) {
            if (list[i] !== root) out.push(list[i]);
        }
        return out;
    }

    function onLayerKeyDown(e) {
        // Stop app-level shortcut handlers while the panel owns the keyboard.
        e.stopPropagation();
        if (e.isComposing) return;
        if (e.key === "Escape") {
            e.preventDefault();
            if (!state.busy) closePanel();
            return;
        }
        if (e.key === "Tab" && state.layer) {
            const focusables = getFocusable(state.layer);
            if (focusables.length === 0) {
                e.preventDefault();
                return;
            }
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            const active = document.activeElement;
            const index = focusables.indexOf(active);
            if (e.shiftKey) {
                if (index <= 0) {
                    e.preventDefault();
                    last.focus();
                }
            } else if (index === -1 || index === focusables.length - 1) {
                e.preventDefault();
                first.focus();
            }
        }
    }

    function onWindowKeyDownCapture(e) {
        if (!state.panelOpen) return;
        if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            if (!state.busy) closePanel();
            return;
        }
        const layerEl = state.layer;
        if (!layerEl) return;
        let inside = false;
        try {
            const target = e.target;
            inside = !!(target && typeof target === "object" && layerEl.contains(target));
        } catch (err) {
            inside = false;
        }
        if (inside) return;
        // Focus escaped the panel: swallow app shortcuts and pull focus back.
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Tab") {
            const focusables = getFocusable(layerEl);
            if (focusables.length > 0) focusables[e.shiftKey ? focusables.length - 1 : 0].focus();
            else layerEl.focus();
        } else {
            const panel = layerEl.querySelector(".awp-fsrs-helper-panel");
            if (panel && typeof panel.focus === "function") panel.focus({ preventScroll: true });
        }
    }

    function buildLayer() {
        if (state.layer) return state.layer;
        const layerEl = document.createElement("div");
        layerEl.className = "awp-fsrs-helper-layer ui-dialog-layer";
        layerEl.setAttribute("data-awp", "fsrs-helper");
        layerEl.setAttribute("data-testid", "awp-fsrs-helper-layer");
        layerEl.tabIndex = -1;
        layerEl.addEventListener("keydown", onLayerKeyDown);
        layerEl.addEventListener("mousedown", function (e) {
            if (e.target === layerEl && !state.busy) closePanel();
        });
        document.body.appendChild(layerEl);
        state.layer = layerEl;
        return layerEl;
    }

    function render() {
        if (disposed) return;
        if (!state.panelOpen) {
            if (state.layer) {
                try {
                    state.layer.remove();
                } catch (e) {
                    /* ignore */
                }
                state.layer = null;
            }
            syncFab();
            return;
        }
        const layerEl = buildLayer();
        const panel = buildPanel();
        layerEl.replaceChildren(panel);
        syncFab();
        if (panel && typeof panel.focus === "function") {
            try {
                panel.focus({ preventScroll: true });
            } catch (e) {
                /* ignore */
            }
        }
    }

    function shouldShowFab() {
        if (state.panelOpen) return false;
        if (!document.querySelector('[data-testid="main-window"]')) return false;
        if (document.querySelector(".screen-layer")) return false;
        if (document.querySelector(".ui-dialog-layer:not(.awp-fsrs-helper-layer)")) return false;
        if (document.querySelector(".sync-status-layer.is-blocking")) return false;
        const root = document.querySelector(".app-root");
        const view = (root && root.getAttribute("data-view")) || "";
        if (view === "review") return false;
        return true;
    }

    function syncFab() {
        if (!fab) return;
        const show = shouldShowFab();
        if (fab.hidden === !show) return;
        fab.hidden = !show;
    }

    function attachObservers() {
        if (typeof MutationObserver === "undefined" || !document.body) return;
        if (!bodyObserver) {
            bodyObserver = new MutationObserver(scheduleChrome);
            bodyObserver.observe(document.body, { childList: true, subtree: true });
        }
        const root = document.querySelector(".app-root");
        if (root && root !== observedRoot) {
            if (rootObserver) rootObserver.disconnect();
            rootObserver = new MutationObserver(scheduleChrome);
            rootObserver.observe(root, { attributes: true, attributeFilter: ["data-view", "data-has-screen", "class"] });
            observedRoot = root;
        }
    }

    function scheduleChrome() {
        if (rafId || disposed) return;
        if (typeof requestAnimationFrame !== "function") {
            attachObservers();
            syncFab();
            const root0 = document.querySelector(".app-root");
            if ((!root0 || root0.getAttribute("data-view") !== "review") && state.dsrEl) hideDsr();
            scheduleStatsInjection();
            scheduleBrowserInject();
            return;
        }
        rafId = requestAnimationFrame(function () {
            rafId = 0;
            if (disposed) return;
            attachObservers();
            syncFab();
            const root = document.querySelector(".app-root");
            if ((!root || root.getAttribute("data-view") !== "review") && state.dsrEl) hideDsr();
            scheduleStatsInjection();
            scheduleBrowserInject();
        });
    }

    async function openPanel() {
        if (disposed || state.panelOpen) return;
        state.panelOpen = true;
        state.message = null;
        state.preview = null;
        state.stats = null;
        state.statsError = null;
        openReturnFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
        render();
        await refreshScopeInfo();
        if (disposed || !state.panelOpen) return;
        if (!state.scope.error) await applyPresetWeightsIfNeeded();
        if (disposed || !state.panelOpen) return;
        render();
        if (!state.scope.error && !state.busy) void loadStats();
    }

    function closePanel() {
        if (state.busy) return;
        if (!state.panelOpen) return;
        state.panelOpen = false;
        state.preview = null;
        state.message = null;
        render();
        try {
            if (openReturnFocus && openReturnFocus.isConnected && typeof openReturnFocus.focus === "function") {
                openReturnFocus.focus();
            } else if (fab && !fab.hidden && typeof fab.focus === "function") {
                fab.focus();
            }
        } catch (err) {
            /* ignore */
        }
        openReturnFocus = null;
    }

    /* ======================================================================
     * Round 3: template field filters fsrs-D / fsrs-S / fsrs-R
     * (mirrors the desktop field-filter helpers, without the desktop adapter)
     * ====================================================================== */

    function clearDsrCache() {
        dsrCache.clear();
        dsrTimingCache = { at: 0, today: 0, nextDayAt: 0 };
    }

    async function prepareDsrCard(cardId) {
        const cid = Number(cardId);
        if (!Number.isFinite(cid) || cid <= 0) return;
        const now = Date.now();
        try {
            const timingPromise =
                now - dsrTimingCache.at < 30000 && dsrTimingCache.nextDayAt > 0
                    ? Promise.resolve({ daysElapsed: dsrTimingCache.today, nextDayAt: dsrTimingCache.nextDayAt })
                    : rpc("SchedulerService", "SchedTimingToday", {});
            const results = await Promise.all([rpc("CardsService", "GetCard", { cid: cid }), timingPromise]);
            const timingRes = results[1] || {};
            const timing = {
                today: clampInt(
                    timingRes.daysElapsed != null ? timingRes.daysElapsed : timingRes.days_elapsed,
                    0,
                    100000000,
                    0
                ),
                nextDayAt: Number(
                    (timingRes.nextDayAt != null ? timingRes.nextDayAt : timingRes.next_day_at) || 0
                ),
            };
            if (timing.nextDayAt > 0) dsrTimingCache = { at: now, today: timing.today, nextDayAt: timing.nextDayAt };
            const card = normalizeCard(results[0]);
            dsrCache.set(cid, { at: now, card: card, timing: timing });
            if (dsrCache.size > 300) {
                const oldestKey = dsrCache.keys().next().value;
                if (oldestKey !== undefined) dsrCache.delete(oldestKey);
            }
        } catch (err) {
            /* leave uncached; filters return an empty string */
        }
    }

    function buildDsrValue(cardId, kind) {
        const cid = Number(cardId);
        if (!Number.isFinite(cid)) return "";
        const entry = dsrCache.get(cid);
        if (!entry || !entry.card) return "";
        const card = entry.card;
        if (!card.memoryState || !(card.stability > 0)) return "";
        if (kind === "s") {
            const rounded = Math.round(card.stability * 100) / 100;
            return String(rounded) + " days";
        }
        if (kind === "d") {
            const difficulty = ((card.memoryState.difficulty - 1) / 9) * 100;
            return Math.round(difficulty) + "%";
        }
        if (kind === "r") {
            const timing = entry.timing || dsrTimingCache;
            const lastReview = lastReviewDayOf(card, timing);
            const elapsed = Math.max(0, timing.today - lastReview);
            const retrievability = powerForgettingCurve(elapsed, card.stability, -cardDecayValue(card));
            return (retrievability * 100).toFixed(1) + "%";
        }
        return "";
    }

    function handleDsrFieldFilter(context) {
        const filter = String((context && context.filter) || "").toLowerCase();
        const kind = filter === "fsrs-d" ? "d" : filter === "fsrs-s" ? "s" : filter === "fsrs-r" ? "r" : "";
        if (!kind) return null;
        return buildDsrValue(context && context.cardId, kind);
    }

    function registerDsrFieldFilters() {
        if (!api) return;
        try {
            if (typeof api.registerFieldFilter === "function") {
                subscriptions.push(api.registerFieldFilter("fsrs-D", handleDsrFieldFilter));
                subscriptions.push(api.registerFieldFilter("fsrs-S", handleDsrFieldFilter));
                subscriptions.push(api.registerFieldFilter("fsrs-R", handleDsrFieldFilter));
            }
            if (typeof api.registerFieldFilterPreparer === "function") {
                subscriptions.push(
                    api.registerFieldFilterPreparer(async function (ctx) {
                        if (!ctx || ctx.cardId == null) return;
                        await prepareDsrCard(ctx.cardId);
                    })
                );
            }
        } catch (err) {
            /* older host without field filter API */
        }
    }

    /* ======================================================================
     * Round 3: Stats page injection (True Retention / FSRS Stats /
     * Retention Graph / Steps Stats) using read-only SQL + RPCs.
     * ====================================================================== */

    function statsPanelContext() {
        try {
            const panel = document.querySelector('[data-testid="stats-panel"]');
            if (!panel) return null;
            const scroll = panel.querySelector('[data-testid="stats-scroll"]') || panel.querySelector(".stats-scroll");
            if (!scroll) return null;
            let search = "deck:current";
            const coll = panel.querySelector('[data-testid="stats-scope-collection"]');
            const input = panel.querySelector('[data-testid="stats-search-input"]');
            if (coll && coll.checked) search = "";
            else if (input && typeof input.value === "string") {
                const v = input.value.trim();
                search = v || "deck:current";
            }
            const all = panel.querySelector('[data-testid="stats-range-all"]');
            const range = all && all.checked ? "all" : "year";
            const grid = scroll.querySelector('[data-testid="stats-grid"]') || scroll.querySelector(".stats-grid");
            let deckLabel = "";
            const deckSelect = panel.querySelector('[data-testid="stats-deck-select"]');
            if (deckSelect && typeof deckSelect.textContent === "string") deckLabel = deckSelect.textContent.trim();
            return { panel: panel, scroll: scroll, search: search, range: range, grid: grid, deckLabel: deckLabel };
        } catch (err) {
            return null;
        }
    }

    function makeDeckStatsScope(deckIds, label, rootId) {
        const ids = [];
        const seen = new Set();
        for (let i = 0; i < deckIds.length; i++) {
            const n = Number(deckIds[i]);
            if (Number.isFinite(n) && n > 0 && !seen.has(n)) {
                seen.add(n);
                ids.push(Math.trunc(n));
            }
        }
        const dids = ids.join(",");
        if (!dids) {
            return {
                mode: "collection",
                label: "Whole collection",
                rootId: 0,
                deckIds: [],
                revlogLim: "",
                cardsLim: "",
                stepsCardLim: "",
            };
        }
        return {
            mode: "deck",
            label: "Deck \"" + label + "\"",
            rootId: rootId || ids[0],
            deckIds: ids,
            revlogLim:
                " AND cid IN (SELECT id FROM cards WHERE did IN (" +
                dids +
                ") OR (odid != 0 AND odid IN (" +
                dids +
                ")))",
            cardsLim: " AND did IN (" + dids + ")",
            stepsCardLim: "cid in (select id from cards where did in (" + dids + "))",
        };
    }

    async function resolveStatsScope(search) {
        const meta = await loadDeckTreeMeta().catch(function () {
            return [];
        });
        if (!search) {
            return {
                mode: "collection",
                label: "Whole collection",
                rootId: 0,
                deckIds: [],
                revlogLim: "",
                cardsLim: "",
                stepsCardLim: "",
            };
        }
        if (search === "deck:current") {
            const deck = await getCurrentDeckSafe();
            const deckId = deck && deck.id ? deck.id : 0;
            if (deckId) {
                const ids = deckIdsUnder(meta, deckId);
                const node = meta.find(function (n) {
                    return n.id === deckId;
                });
                const label = (deck && deck.name) || (node && node.name) || "Deck #" + deckId;
                return makeDeckStatsScope(ids.length ? ids : [deckId], label, deckId);
            }
            return {
                mode: "collection",
                label: "Whole collection",
                rootId: 0,
                deckIds: [],
                revlogLim: "",
                cardsLim: "",
                stepsCardLim: "",
            };
        }
        const deckMatch = /^deck:"?(.*?)"?$/.exec(search.trim());
        if (deckMatch) {
            const wanted = deckMatch[1];
            const hit = meta.find(function (n) {
                return n.name === wanted;
            });
            if (hit) {
                return makeDeckStatsScope(deckIdsUnder(meta, hit.id), hit.name, hit.id);
            }
        }
        const ids = await fetchSearchIds(search);
        if (ids.length === 0) {
            return {
                mode: "empty",
                label: "Search \"" + search + "\"",
                rootId: 0,
                deckIds: [],
                revlogLim: " AND 1 = 0",
                cardsLim: " AND 1 = 0",
                stepsCardLim: "1 = 0",
            };
        }
        if (ids.length > 50000) {
            throw new Error("Search scope too large (" + ids.length + " cards); narrow the search before viewing stats extensions.");
        }
        const idList = ids
            .map(function (n) {
                return Math.trunc(n);
            })
            .join(",");
        return {
            mode: "search",
            label: "Search \"" + search + "\"",
            rootId: 0,
            deckIds: [],
            revlogLim: " AND cid IN (" + idList + ")",
            cardsLim: " AND id IN (" + idList + ")",
            stepsCardLim: "cid IN (" + idList + ")",
        };
    }

    function retentionAsString(n, d) {
        if (!(d > 0)) return "N/A";
        return ((n * 100) / d).toFixed(1) + "%";
    }

    async function statsListQuery(lim, span, matureIvl) {
        const m = clampInt(matureIvl, 1, 365, 21);
        const sql =
            "select " +
            "sum(case when lastIvl < " +
            m +
            " and ease = 1 and (type = 1 OR lastIvl <= -86400 OR lastIvl >= 1) then 1 else 0 end), " +
            "sum(case when lastIvl < " +
            m +
            " and ease > 1 and (type = 1 OR lastIvl <= -86400 OR lastIvl >= 1) then 1 else 0 end), " +
            "sum(case when lastIvl >= " +
            m +
            " and ease = 1 and (type = 1 OR lastIvl <= -86400 OR lastIvl >= 1) then 1 else 0 end), " +
            "sum(case when lastIvl >= " +
            m +
            " and ease > 1 and (type = 1 OR lastIvl <= -86400 OR lastIvl >= 1) then 1 else 0 end), " +
            "count(DISTINCT case when type = 0 and (ivl >= 1 OR ivl <= -86400) and cid NOT in ( SELECT id FROM cards WHERE type = 0) then cid else NULL end), " +
            "sum(case when type = 2 and (ivl >= 1 OR ivl <= -86400) and (lastIvl > -86400 and lastIvl <= 0) then 1 else 0 end) + sum(case when type = 0 and (lastIvl <= -86400 OR lastIvl >= 1) and ease = 1 then 1 else 0 end) " +
            "from revlog where id > ? and ease >= 1 and (type != 3 or factor != 0) " +
            (lim || "");
        const rows = await dbQuery(sql, [Math.round(span)]);
        const row = rows && rows[0] ? rows[0] : [];
        function numAt(i) {
            const v = Number(row[i]);
            return Number.isFinite(v) ? v : 0;
        }
        return {
            yflunked: numAt(0),
            ypassed: numAt(1),
            mflunked: numAt(2),
            mpassed: numAt(3),
            learned: numAt(4),
            relearned: numAt(5),
        };
    }

    async function computeTrueRetentionRows(lim, timing, range, matureIvl) {
        const cutoff = timing.nextDayAt;
        const day = await statsListQuery(lim, (cutoff - DAY_SECS) * 1000, matureIvl);
        const yRaw = await statsListQuery(lim, (cutoff - 2 * DAY_SECS) * 1000, matureIvl);
        const week = await statsListQuery(lim, (cutoff - 7 * DAY_SECS) * 1000, matureIvl);
        const periodDays = range === "all" ? 36500 : 365;
        const period = await statsListQuery(lim, (cutoff - periodDays * DAY_SECS) * 1000, matureIvl);
        const yesterday = {
            yflunked: yRaw.yflunked - day.yflunked,
            ypassed: yRaw.ypassed - day.ypassed,
            mflunked: yRaw.mflunked - day.mflunked,
            mpassed: yRaw.mpassed - day.mpassed,
            learned: yRaw.learned - day.learned,
            relearned: yRaw.relearned - day.relearned,
        };
        return {
            rows: [
                { label: "Today", data: day },
                { label: "Yesterday", data: yesterday },
                { label: "Last week", data: week },
                { label: range === "all" ? "All history" : "Last year", data: period },
            ],
        };
    }

    async function computeFsrsStatsData(scope, timing) {
        const today = timing.today;
        const sqlCards =
            "SELECT CASE WHEN odid==0 THEN " +
            today +
            " - (due - ivl) ELSE " +
            today +
            " - (odue - ivl) END, json_extract(data, '$.s'), COALESCE(json_extract(data, '$.decay'), 0.5) FROM cards c1 WHERE queue != 0 AND queue != -1 AND data != '' AND json_extract(data, '$.s') IS NOT NULL " +
            (scope.cardsLim || "");
        const rows = await dbQuery(sqlCards, []);
        let cardCnt = 0;
        let recallSum = 0;
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i] || [];
            const elapsed = Number(row[0]);
            const stability = Number(row[1]);
            const decayRaw = Number(row[2]);
            const decay = Number.isFinite(decayRaw) && decayRaw > 0 ? decayRaw : 0.5;
            if (Number.isFinite(stability) && stability > 0) {
                recallSum += powerForgettingCurve(Math.max(Number.isFinite(elapsed) ? elapsed : 0, 0), stability, -decay);
                cardCnt++;
            }
        }
        const timeRows = await dbQuery(
            "SELECT SUM(time)/1000 FROM revlog WHERE cid IN (SELECT id FROM cards WHERE queue != 0 AND queue != -1 AND data != '' AND json_extract(data, '$.s') IS NOT NULL " +
                (scope.cardsLim || "") +
                ")",
            []
        );
        let timeSum = timeRows && timeRows[0] ? Number(timeRows[0][0]) : 0;
        if (!Number.isFinite(timeSum)) timeSum = 0;
        const estimatedKnowledge = Math.round(recallSum);
        const cardsPerHour = timeSum > 0 ? Math.round((estimatedKnowledge / (timeSum / 3600)) * 10) / 10 : 0;
        return {
            cardCnt: cardCnt,
            estimatedKnowledge: estimatedKnowledge,
            timeSumSecs: timeSum,
            cardsPerHour: cardsPerHour,
        };
    }

    async function computeRetentionGraphData(scope, timing, range) {
        const m = clampInt(state.settings.matureIvl, 1, 365, 21);
        const cutoff = timing.nextDayAt;
        const isYear = range !== "all";
        const chunk = isYear ? 7 : 30;
        let lim = "";
        if (isYear) lim += " AND id > " + Math.round((cutoff - 365 * DAY_SECS) * 1000);
        lim += scope.revlogLim || "";
        const sql =
            "SELECT CAST((id/1000.0 - " +
            cutoff +
            ") / 86400.0 AS INT) / " +
            chunk +
            " AS day, " +
            "COUNT(CASE WHEN lastIvl < " +
            m +
            " AND lastIvl > " +
            m * -86400 +
            " THEN id ELSE NULL END), " +
            "COUNT(CASE WHEN lastIvl >= " +
            m +
            " OR lastIvl <= " +
            m * -86400 +
            " THEN id ELSE NULL END), " +
            "(COUNT(CASE WHEN ease > 1 AND lastIvl < " +
            m +
            " AND lastIvl > " +
            m * -86400 +
            " THEN id ELSE NULL END) + 0.0001) / (COUNT(CASE WHEN lastIvl < " +
            m +
            " AND lastIvl > " +
            m * -86400 +
            " THEN id ELSE NULL END) + 0.0001), " +
            "(COUNT(CASE WHEN ease > 1 AND (lastIvl >= " +
            m +
            " OR lastIvl <= " +
            m * -86400 +
            ") THEN id ELSE NULL END) + 0.0001) / (COUNT(CASE WHEN lastIvl >= " +
            m +
            " OR lastIvl <= " +
            m * -86400 +
            " THEN id ELSE NULL END) + 0.0001) " +
            "FROM revlog WHERE ease >= 1 AND (type != 3 OR factor != 0) AND (type = 1 OR lastIvl <= -86400 OR lastIvl >= 1) " +
            lim +
            " GROUP BY day";
        const rows = await dbQuery(sql, []);
        const bins = [];
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i] || [];
            const day = Number(row[0]);
            const youngCount = Number(row[1]) || 0;
            const matureCount = Number(row[2]) || 0;
            if (!Number.isFinite(day) || (youngCount === 0 && matureCount === 0)) continue;
            const youngRate = Number(row[3]);
            const matureRate = Number(row[4]);
            bins.push({
                day: day,
                youngCount: youngCount,
                matureCount: matureCount,
                youngRate: Number.isFinite(youngRate) ? youngRate : 0,
                matureRate: Number.isFinite(matureRate) ? matureRate : 0,
            });
        }
        bins.sort(function (a, b) {
            return a.day - b.day;
        });
        return { bins: bins, chunk: chunk };
    }

    function buildStepsSqlQueries(cardLim, periodLim) {
        const cardSql = cardLim ? "AND " + cardLim : "";
        const periodSql = periodLim ? " AND " + periodLim : "";
        const qLearning =
            "WITH first_review AS (SELECT cid, MIN(id) AS first_id, ease AS first_rating FROM revlog WHERE ease BETWEEN 1 AND 4 AND type = 0 " +
            cardSql +
            " GROUP BY cid" +
            (periodLim ? " HAVING " + periodLim : "") +
            "), second_review AS (SELECT r.cid, r.id AS second_id, CASE WHEN r.ease=1 THEN 0 ELSE 1 END AS recall, ROW_NUMBER() OVER (PARTITION BY r.cid ORDER BY r.id) AS review_order FROM revlog r JOIN first_review fr ON r.cid = fr.cid AND r.id > fr.first_id WHERE r.ease BETWEEN 1 AND 4), review_stats AS (SELECT fr.first_rating, (sr.second_id - fr.first_id) / 1000.0 AS delta_t, sr.recall FROM first_review fr JOIN second_review sr ON fr.cid = sr.cid WHERE sr.review_order = 1) SELECT first_rating, delta_t, recall FROM review_stats WHERE first_rating BETWEEN 1 AND 3 ORDER BY first_rating, delta_t";
        const makeThird = function (firstRating, secondRating) {
            return (
                "WITH first_review AS (SELECT cid, MIN(id) AS first_id, ease AS first_rating FROM revlog WHERE ease BETWEEN 1 AND 4 AND type = 0 " +
                cardSql +
                " GROUP BY cid HAVING first_rating = " +
                firstRating +
                (periodLim ? " AND " + periodLim : "") +
                "), second_review AS (SELECT r.cid, r.id AS second_id, r.ease AS second_rating, ROW_NUMBER() OVER (PARTITION BY r.cid ORDER BY r.id) AS review_order FROM revlog r JOIN first_review fr ON r.cid = fr.cid AND r.id > fr.first_id WHERE r.ease BETWEEN 1 AND 4), third_review AS (SELECT r.cid, r.id AS third_id, CASE WHEN r.ease=1 THEN 0 ELSE 1 END AS recall, ROW_NUMBER() OVER (PARTITION BY r.cid ORDER BY r.id) AS review_order FROM revlog r JOIN second_review sr ON r.cid = sr.cid AND r.id > sr.second_id WHERE r.ease BETWEEN 1 AND 4), review_stats AS (SELECT fr.first_rating, sr.second_rating, (tr.third_id - sr.second_id) / 1000.0 AS delta_t, tr.recall FROM first_review fr JOIN second_review sr ON fr.cid = sr.cid JOIN third_review tr ON sr.cid = tr.cid WHERE sr.review_order = 1 AND tr.review_order = 1) SELECT delta_t, recall FROM review_stats WHERE second_rating = " +
                secondRating +
                " ORDER BY delta_t"
            );
        };
        return {
            qLearning: qLearning,
            qAgainThenGood: makeThird(1, 3),
            qGoodThenAgain: makeThird(3, 1),
            qRelearning:
                "WITH first_fail AS (SELECT cid, id AS first_id FROM revlog WHERE type = 1 AND ease = 1 " +
                cardSql +
                periodSql +
                "), next_review AS (SELECT f.cid, f.first_id, MIN(r.id) AS next_id, CASE WHEN r.ease = 1 THEN 0 ELSE 1 END AS recall FROM first_fail f JOIN revlog r ON f.cid = r.cid AND r.id > f.first_id WHERE r.ease BETWEEN 1 AND 4 GROUP BY f.cid, f.first_id), review_stats AS (SELECT nr.cid, (nr.next_id - nr.first_id) / 1000.0 AS delta_t, nr.recall FROM next_review nr) SELECT delta_t, recall FROM review_stats ORDER BY delta_t",
        };
    }

    async function fetchStepsRowsForStats(cardLim, periodLim) {
        const qs = buildStepsSqlQueries(cardLim, periodLim);
        const learning = await dbQuery(qs.qLearning, []);
        const againThenGood = await dbQuery(qs.qAgainThenGood, []);
        const goodThenAgain = await dbQuery(qs.qGoodThenAgain, []);
        const relearning = await dbQuery(qs.qRelearning, []);
        return { learning: learning, againThenGood: againThenGood, goodThenAgain: goodThenAgain, relearning: relearning };
    }

    async function getStepsScopeForStats(scope) {
        if (scope.mode === "collection" || scope.mode === "empty") {
            return { cardLim: scope.stepsCardLim || "", label: scope.label };
        }
        if (scope.mode === "search") {
            return { cardLim: scope.stepsCardLim || "", label: scope.label };
        }
        if (scope.mode === "deck" && scope.rootId) {
            try {
                const cfg = await getDeckConfig(scope.rootId);
                if (cfg && cfg.configId) {
                    const meta = await loadDeckTreeMeta();
                    const ids = [];
                    const slice = meta.slice(0, 120);
                    for (let i = 0; i < slice.length; i += 5) {
                        const chunk = slice.slice(i, i + 5);
                        const results = await Promise.all(
                            chunk.map(async function (d) {
                                return [d.id, d.filtered, await getDeckConfig(d.id)];
                            })
                        );
                        for (let j = 0; j < results.length; j++) {
                            if (results[j][1]) continue;
                            if (results[j][2] && results[j][2].configId === cfg.configId) ids.push(results[j][0]);
                        }
                    }
                    if (ids.length > 0) {
                        return {
                            cardLim:
                                "cid in (select id from cards where did in (" +
                                ids
                                    .map(function (n) {
                                        return Math.trunc(n);
                                    })
                                    .join(",") +
                                "))",
                            label: "All decks in preset \"" + (cfg.name || String(cfg.configId)) + "\"",
                        };
                    }
                }
            } catch (err) {
                /* fall back to deck scope */
            }
        }
        return { cardLim: scope.stepsCardLim || "", label: scope.label };
    }

    function svgEl(tag, attrs, text) {
        const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
        if (attrs) {
            const keys = Object.keys(attrs);
            for (let i = 0; i < keys.length; i++) el.setAttribute(keys[i], String(attrs[keys[i]]));
        }
        if (text != null) el.textContent = String(text);
        return el;
    }

    function buildStatsCard(title, subtitle, children) {
        return h(
            "section",
            { class: "awp-fsrs-helper-statscard" },
            h("h2", { class: "awp-fsrs-helper-statscard-title", text: title }),
            subtitle ? h("div", { class: "awp-fsrs-helper-statscard-sub", text: subtitle }) : null,
            children
        );
    }

    function statsTable(headRows, bodyRows) {
        return h(
            "div",
            { class: "awp-fsrs-helper-statstable-wrap" },
            h(
                "table",
                { class: "awp-fsrs-helper-statstable" },
                h("thead", null, headRows),
                h("tbody", null, bodyRows)
            )
        );
    }

    function buildTrueRetentionCard(tr, matureIvl, range) {
        const hdr1 = h(
            "tr",
            null,
            h("th", { rowspan: "3", class: "awp-fsrs-helper-trl", text: "Past" }),
            h("th", { colspan: "9", class: "awp-fsrs-helper-trc", text: "Reviews on cards" }),
            h("th", { colspan: "2", class: "awp-fsrs-helper-trc", text: "Cards" })
        );
        const hdr2 = h(
            "tr",
            null,
            h("th", {
                colspan: "3",
                class: "awp-fsrs-helper-trc awp-fsrs-helper-tr-young",
                text: "Young (interval < " + matureIvl + " days)",
            }),
            h("th", {
                colspan: "3",
                class: "awp-fsrs-helper-trc awp-fsrs-helper-tr-mature",
                text: "Mature (interval ≥ " + matureIvl + " days)",
            }),
            h("th", { colspan: "3", class: "awp-fsrs-helper-trc awp-fsrs-helper-tr-total", text: "Total" }),
            h("th", { rowspan: "2", class: "awp-fsrs-helper-trc awp-fsrs-helper-tr-young", text: "Learned" }),
            h("th", { rowspan: "2", class: "awp-fsrs-helper-trc awp-fsrs-helper-tr-relearn", text: "Relearned" })
        );
        const subCols = [
            ["Pass", "young"],
            ["Fail", "young"],
            ["Retention", "young"],
            ["Pass", "mature"],
            ["Fail", "mature"],
            ["Retention", "mature"],
            ["Pass", "total"],
            ["Fail", "total"],
            ["Retention", "total"],
        ];
        const hdr3 = h(
            "tr",
            null,
            subCols.map(function (item) {
                return h("th", { class: "awp-fsrs-helper-trc awp-fsrs-helper-tr-" + item[1], text: item[0] });
            })
        );
        const body = tr.rows.map(function (row) {
            const d = row.data;
            const tPassed = d.ypassed + d.mpassed;
            const tFlunked = d.yflunked + d.mflunked;
            const cells = [
                h("td", { class: "awp-fsrs-helper-trl", text: row.label }),
                h("td", { class: "awp-fsrs-helper-trr awp-fsrs-helper-tr-young", text: String(d.ypassed) }),
                h("td", { class: "awp-fsrs-helper-trr awp-fsrs-helper-tr-young", text: String(d.yflunked) }),
                h("td", {
                    class: "awp-fsrs-helper-trr awp-fsrs-helper-tr-young",
                    text: retentionAsString(d.ypassed, d.ypassed + d.yflunked),
                }),
                h("td", { class: "awp-fsrs-helper-trr awp-fsrs-helper-tr-mature", text: String(d.mpassed) }),
                h("td", { class: "awp-fsrs-helper-trr awp-fsrs-helper-tr-mature", text: String(d.mflunked) }),
                h("td", {
                    class: "awp-fsrs-helper-trr awp-fsrs-helper-tr-mature",
                    text: retentionAsString(d.mpassed, d.mpassed + d.mflunked),
                }),
                h("td", { class: "awp-fsrs-helper-trr awp-fsrs-helper-tr-total", text: String(tPassed) }),
                h("td", { class: "awp-fsrs-helper-trr awp-fsrs-helper-tr-total", text: String(tFlunked) }),
                h("td", {
                    class: "awp-fsrs-helper-trr awp-fsrs-helper-tr-total",
                    text: retentionAsString(tPassed, tPassed + tFlunked),
                }),
                h("td", { class: "awp-fsrs-helper-trr awp-fsrs-helper-tr-young", text: String(d.learned) }),
                h("td", { class: "awp-fsrs-helper-trr awp-fsrs-helper-tr-relearn", text: String(d.relearned) }),
            ];
            return h("tr", null, cells);
        });
        return buildStatsCard(
            "True Retention",
            "Pass rate for cards with interval ≥ 1 day only (original True Retention semantics).",
            [
                statsTable([hdr1, hdr2, hdr3], body),
                h("div", {
                    class: "awp-fsrs-helper-statscard-note",
                    text:
                        "Mature threshold mature_ivl = " +
                        matureIvl +
                        " days; adjust it in the panel's \"Original settings and automation\" or the Tools menu. Time range uses \"" +
                        (range === "all" ? "All history" : "Last year") +
                        "\" to compute period rows.",
                }),
            ]
        );
    }

    function buildFsrsStatsCard(stats, scopeLabel) {
        const rows = [
            h("tr", null, h("td", { class: "awp-fsrs-helper-trl", text: "Learned cards" }), h("td", { class: "awp-fsrs-helper-trr", text: stats.cardCnt + " cards" })),
            h(
                "tr",
                null,
                h("td", { class: "awp-fsrs-helper-trl", text: "Total review time" }),
                h("td", { class: "awp-fsrs-helper-trr", text: (stats.timeSumSecs / 3600).toFixed(1) + " hours" })
            ),
        ];
        if (stats.timeSumSecs > 0) {
            rows.push(
                h(
                    "tr",
                    null,
                    h("td", { class: "awp-fsrs-helper-trl", text: "Knowledge acquisition rate" }),
                    h("td", { class: "awp-fsrs-helper-trr", text: stats.cardsPerHour.toFixed(1) + " cards/hour" })
                )
            );
        }
        const children = [
            statsTable(
                [h("tr", null, h("th", { text: "Metric" }), h("th", { text: "Value (estimated)" }))],
                rows
            ),
        ];
        if (stats.cardCnt === 0) {
            children.push(
                h("div", {
                    class: "awp-fsrs-helper-statscard-note",
                    text: "No FSRS memory state detected; confirm FSRS is enabled, or there are no learned cards in this scope.",
                })
            );
        }
        children.push(
            h("div", {
                class: "awp-fsrs-helper-statscard-note",
                text: "Learned cards: cards with FSRS memory state that are not suspended; total review time: total time recorded in revlog for these cards; knowledge acquisition rate: estimated total knowledge / total review hours.",
            })
        );
        return buildStatsCard("FSRS Stats", "Scope: " + scopeLabel, children);
    }

    function buildRetentionGraphCard(graph, range, timing) {
        const title = "Retention Graph";
        const subtitle =
            "Grouped by " +
            (graph.chunk === 7 ? "7 days" : "30 days") +
            " (original Retention Graph semantics; scope: " +
            (range === "all" ? "All history" : "Last year") +
            ")";
        if (!graph.bins || graph.bins.length === 0) {
            return buildStatsCard(title, subtitle, h("div", { class: "awp-fsrs-helper-statscard-note", text: "No review records in the selected scope." }));
        }
        const W = 900;
        const H = 200;
        const padL = 40;
        const padR = 46;
        const padT = 10;
        const padB = 26;
        const innerW = W - padL - padR;
        const innerH = H - padT - padB;
        const baseY = padT + innerH;
        let maxCount = 1;
        for (let i = 0; i < graph.bins.length; i++) {
            const total = graph.bins[i].youngCount + graph.bins[i].matureCount;
            if (total > maxCount) maxCount = total;
        }
        const step = innerW / graph.bins.length;
        const barW = Math.max(1, Math.min(18, step * 0.62));
        const svg = svgEl("svg", {
            viewBox: "0 0 " + W + " " + H,
            class: "awp-fsrs-helper-retention-svg",
            role: "img",
            "aria-label": "Retention graph",
        });
        for (let g = 0; g <= 2; g++) {
            const y = padT + (innerH * g) / 2;
            svg.appendChild(
                svgEl("line", {
                    x1: padL,
                    y1: y,
                    x2: W - padR,
                    y2: y,
                    stroke: "rgba(128,128,128,0.35)",
                    "stroke-width": "1",
                })
            );
            svg.appendChild(
                svgEl(
                    "text",
                    {
                        x: padL - 4,
                        y: y + 3,
                        "text-anchor": "end",
                        "font-size": "9",
                        fill: "#8a8a8a",
                    },
                    String(Math.round(maxCount * (1 - g / 2)))
                )
            );
            svg.appendChild(
                svgEl(
                    "text",
                    {
                        x: W - padR + 4,
                        y: y + 3,
                        "text-anchor": "start",
                        "font-size": "9",
                        fill: "#8a8a8a",
                    },
                    Math.round((1 - g / 2) * 100) + "%"
                )
            );
        }
        for (let i = 0; i < graph.bins.length; i++) {
            const b = graph.bins[i];
            const x = padL + i * step + (step - barW) / 2;
            const total = b.youngCount + b.matureCount;
            const yH = (b.youngCount / maxCount) * innerH;
            const mH = (b.matureCount / maxCount) * innerH;
            const g = svgEl("g", {});
            const binDate = dateForDue(timing.baseDate, timing.today, timing.today + b.day * graph.chunk);
            g.appendChild(
                svgEl(
                    "title",
                    {},
                    formatDate(binDate) +
                        " nearby: reviews " +
                        total +
                        " (young " +
                        b.youngCount +
                        ", mature " +
                        b.matureCount +
                        "); retention young " +
                        (b.youngRate * 100).toFixed(1) +
                        "%, mature " +
                        (b.matureRate * 100).toFixed(1) +
                        "%"
                )
            );
            if (yH > 0) {
                g.appendChild(
                    svgEl("rect", {
                        x: x,
                        y: baseY - yH,
                        width: barW,
                        height: Math.max(0.5, yH),
                        fill: "#8fb3ff",
                        opacity: "0.75",
                    })
                );
            }
            if (mH > 0) {
                g.appendChild(
                    svgEl("rect", {
                        x: x,
                        y: baseY - yH - mH,
                        width: barW,
                        height: Math.max(0.5, mH),
                        fill: "#4c7cf0",
                        opacity: "0.85",
                    })
                );
            }
            svg.appendChild(g);
        }
        function retentionShape(key, color) {
            const pts = [];
            for (let i = 0; i < graph.bins.length; i++) {
                const b = graph.bins[i];
                const x = padL + i * step + step / 2;
                const rate = Math.max(0, Math.min(1, Number(b[key]) || 0));
                const y = baseY - rate * innerH;
                pts.push(x.toFixed(1) + "," + y.toFixed(1));
            }
            if (pts.length === 1) {
                const parts = pts[0].split(",");
                return svgEl("circle", { cx: parts[0], cy: parts[1], r: "2", fill: color });
            }
            return svgEl("polyline", {
                points: pts.join(" "),
                fill: "none",
                stroke: color,
                "stroke-width": "1.6",
                "stroke-linejoin": "round",
                "stroke-linecap": "round",
            });
        }
        svg.appendChild(retentionShape("youngRate", "#2f9e44"));
        svg.appendChild(retentionShape("matureRate", "#166534"));
        const labelIdx = [0, Math.floor((graph.bins.length - 1) / 2), graph.bins.length - 1].filter(function (v, i, arr) {
            return arr.indexOf(v) === i;
        });
        for (let li = 0; li < labelIdx.length; li++) {
            const idx = labelIdx[li];
            const b = graph.bins[idx];
            const x = padL + idx * step + step / 2;
            const binDate = dateForDue(timing.baseDate, timing.today, timing.today + b.day * graph.chunk);
            svg.appendChild(
                svgEl(
                    "text",
                    {
                        x: x,
                        y: H - 6,
                        "text-anchor": idx === 0 ? "start" : idx === graph.bins.length - 1 ? "end" : "middle",
                        "font-size": "9",
                        fill: "#8a8a8a",
                    },
                    formatDate(binDate)
                )
            );
        }
        const legend = h(
            "div",
            { class: "awp-fsrs-helper-legend" },
            h(
                "span",
                { class: "awp-fsrs-helper-legend-item" },
                h("span", { class: "awp-fsrs-helper-legend-swatch", style: { background: "#8fb3ff" } }),
                "Reviews (young)"
            ),
            h(
                "span",
                { class: "awp-fsrs-helper-legend-item" },
                h("span", { class: "awp-fsrs-helper-legend-swatch", style: { background: "#4c7cf0" } }),
                "Reviews (mature)"
            ),
            h(
                "span",
                { class: "awp-fsrs-helper-legend-item" },
                h("span", { class: "awp-fsrs-helper-legend-line", style: { background: "#2f9e44" } }),
                "Retention (young)"
            ),
            h(
                "span",
                { class: "awp-fsrs-helper-legend-item" },
                h("span", { class: "awp-fsrs-helper-legend-line", style: { background: "#166534" } }),
                "Retention (mature)"
            )
        );
        return buildStatsCard(title, subtitle, [legend, svg]);
    }

    function buildStatsStepsCard(result, subtitle) {
        const labels = {
            0: "Relearn (Lapse)",
            1: "First Again",
            2: "First Hard",
            3: "First Good",
            4: "Again → Good",
            5: "Good → Again",
        };
        const order = [1, 2, 3, 4, 5, 0];
        const headCols = ["Rating scenario", "Samples", "Q1 delay", "Q2 delay", "Q3 delay", "R1", "R2", "R3", "R4", "Total retention", "Fitted stability"];
        const head = h(
            "tr",
            null,
            headCols.map(function (c) {
                return h("th", { text: c });
            })
        );
        const rows = [];
        for (let oi = 0; oi < order.length; oi++) {
            const rating = order[oi];
            const st = result.stats[rating];
            if (!st) continue;
            const stability = result.stability[rating];
            const vals = [
                labels[rating],
                String(st.count),
                formatStepTime(st.delayQ1),
                formatStepTime(st.delayQ2),
                formatStepTime(st.delayQ3),
                formatPercentCell(st.r1),
                formatPercentCell(st.r2),
                formatPercentCell(st.r3),
                formatPercentCell(st.r4),
                formatPercentCell(st.retention),
                Number.isFinite(stability) ? formatStepTime(stability) + " (" + stability + "s)" : "—",
            ];
            rows.push(
                h(
                    "tr",
                    null,
                    vals.map(function (v, idx) {
                        return h("td", { class: idx === 0 ? "awp-fsrs-helper-trl" : "awp-fsrs-helper-trr", text: v });
                    })
                )
            );
        }
        const rec = computeStepsRecommendation(result.stats, result.stability, state.settings.stepsDesiredRetention);
        const drInput = h("input", {
            class: "awp-fsrs-helper-input",
            type: "number",
            min: "0.7",
            max: "0.98",
            step: "0.01",
            value: String(state.settings.stepsDesiredRetention),
            "aria-label": "Desired retention",
        });
        const learningText = h("span", { class: "awp-fsrs-helper-steps-rec", text: rec.learningText });
        const relearnText = h("span", { class: "awp-fsrs-helper-steps-rec", text: rec.relearningText });
        function updateRec() {
            const next = computeStepsRecommendation(
                result.stats,
                result.stability,
                Number(drInput.value) || state.settings.stepsDesiredRetention
            );
            learningText.textContent = next.learningText;
            relearnText.textContent = next.relearningText;
        }
        drInput.addEventListener("input", updateRec);
        drInput.addEventListener("change", function () {
            const v = normalizeFloat(drInput.value, 0.7, 0.98, state.settings.stepsDesiredRetention);
            state.settings.stepsDesiredRetention = v;
            drInput.value = String(v);
            persistSettings();
            updateRec();
        });
        const children = [];
        if (rows.length > 0) children.push(statsTable([head], rows));
        else children.push(h("div", { class: "awp-fsrs-helper-statscard-note", text: "Not enough review history data." }));
        children.push(
            h(
                "div",
                { class: "awp-fsrs-helper-steps-rec-row" },
                h("label", { class: "awp-fsrs-helper-radio-label" }, "Desired retention: ", drInput)
            )
        );
        children.push(
            h(
                "div",
                { class: "awp-fsrs-helper-steps-rec-row" },
                h("strong", { text: "Recommended learning steps: " }),
                learningText
            )
        );
        children.push(
            h(
                "div",
                { class: "awp-fsrs-helper-steps-rec-row" },
                h("strong", { text: "Recommended relearning steps: " }),
                relearnText
            )
        );
        children.push(
            h("div", {
                class: "awp-fsrs-helper-statscard-note",
                text: "Original thresholds: at least 100 samples per scenario to participate in recommendations; fitting uses decay -0.2, and recommendation conversion uses -0.5.",
            })
        );
        return buildStatsCard("Steps Stats", subtitle, children);
    }

    async function refreshStatsInjection(ctx, key) {
        const token = ++statsInjectToken;
        try {
            const timing = await getFreshTiming();
            let scope;
            try {
                scope = await resolveStatsScope(ctx.search);
            } catch (err) {
                scope = {
                    mode: "collection",
                    label: "Whole collection",
                    rootId: 0,
                    deckIds: [],
                    revlogLim: "",
                    cardsLim: "",
                    stepsCardLim: "",
                };
                throw err;
            }
            if (disposed || token !== statsInjectToken) return;
            const s = state.settings;
            const nodes = [];
            const errors = [];
            const matureIvl = clampInt(s.matureIvl, 1, 365, 21);
            if (s.showTrueRetention !== false) {
                try {
                    const tr = await computeTrueRetentionRows(scope.revlogLim || "", timing, ctx.range, matureIvl);
                    if (disposed || token !== statsInjectToken) return;
                    nodes.push(buildTrueRetentionCard(tr, matureIvl, ctx.range));
                } catch (err) {
                    errors.push("True Retention: " + errorText(err));
                }
            }
            if (s.fsrsStats !== false) {
                try {
                    const fsrs = await computeFsrsStatsData(scope, timing);
                    if (disposed || token !== statsInjectToken) return;
                    nodes.push(buildFsrsStatsCard(fsrs, scope.label));
                } catch (err) {
                    errors.push("FSRS Stats: " + errorText(err));
                }
                try {
                    const graph = await computeRetentionGraphData(scope, timing, ctx.range);
                    if (disposed || token !== statsInjectToken) return;
                    nodes.push(buildRetentionGraphCard(graph, ctx.range, timing));
                } catch (err) {
                    errors.push("Retention graph: " + errorText(err));
                }
            }
            if (s.showStepsStats === true) {
                try {
                    const stepsScope = await getStepsScopeForStats(scope);
                    const periodLim =
                        ctx.range === "year"
                            ? "first_id > " + Math.round((timing.nextDayAt - 365 * DAY_SECS) * 1000)
                            : "";
                    const rowsByKind = await fetchStepsRowsForStats(stepsScope.cardLim || "", periodLim);
                    if (disposed || token !== statsInjectToken) return;
                    const result = computeStepsStatsResults(rowsByKind);
                    const periodLabel = ctx.range === "year" ? "Last year" : "All time";
                    nodes.push(
                        buildStatsStepsCard(
                            result,
                            "Scope: " + stepsScope.label + " · Time: " + periodLabel + " · Read-only SQL stats"
                        )
                    );
                } catch (err) {
                    errors.push("Steps Stats: " + errorText(err));
                }
            } else {
                nodes.push(
                    buildStatsCard(
                        "Steps Stats",
                        null,
                        h("div", {
                            class: "awp-fsrs-helper-statscard-note",
                            text: "show_steps_stats is not enabled; enable it in Tools menu → FSRS Helper or the panel's \"Original settings and automation\" to show it on the stats page.",
                        })
                    )
                );
            }
            if (disposed || token !== statsInjectToken) return;
            if (errors.length > 0) {
                const msg = errors.join("; ");
                if (msg.indexOf("does not support the database query interface") >= 0) {
                    nodes.length = 0;
                    nodes.push(
                        buildStatsCard(
                            "FSRS Helper stats extension unavailable",
                            null,
                            h("div", {
                                class: "awp-fsrs-helper-statscard-note",
                                text:
                                    msg +
                                    ". Confirm the core supports AnkidroidService.RunDbCommand; manual features in the plugin panel remain usable.",
                            })
                        )
                    );
                } else {
                    nodes.push(
                        buildStatsCard(
                            "FSRS Helper stats extension error",
                            null,
                            h("div", { class: "awp-fsrs-helper-statscard-note", text: msg })
                        )
                    );
                }
            }
            if (disposed || token !== statsInjectToken || !statsInjectRoot) return;
            statsInjectRoot.replaceChildren.apply(statsInjectRoot, nodes);
            statsInjectRoot.setAttribute("data-awp-filled", "1");
            statsInjectRoot.setAttribute("data-key", key || "");
        } catch (err) {
            if (disposed || token !== statsInjectToken || !statsInjectRoot) return;
            statsInjectRoot.replaceChildren(
                buildStatsCard(
                    "FSRS Helper stats extension unavailable",
                    null,
                    h("div", {
                        class: "awp-fsrs-helper-statscard-note",
                        text: "Stats extension failed: " + errorText(err) + ". Manual features in the plugin panel remain usable.",
                    })
                )
            );
            statsInjectRoot.setAttribute("data-awp-filled", "1");
        }
    }

    function reconcileStatsInjection() {
        if (disposed) return;
        const ctx = statsPanelContext();
        if (!ctx) {
            if (statsInjectRoot) {
                if (statsInjectRoot.parentNode) statsInjectRoot.parentNode.removeChild(statsInjectRoot);
                statsInjectRoot = null;
            }
            statsInjectKey = "";
            return;
        }
        let root = statsInjectRoot;
        if (!root) {
            root = document.createElement("div");
            root.id = "awp-fsrs-helper-stats";
            root.className = "awp-fsrs-helper-stats-root";
            root.setAttribute("data-awp", "fsrs-helper");
            root.setAttribute("data-testid", "awp-fsrs-helper-stats");
            statsInjectRoot = root;
        }
        if (root.parentNode !== ctx.scroll) {
            try {
                if (ctx.grid && ctx.grid.parentNode === ctx.scroll) ctx.scroll.insertBefore(root, ctx.grid);
                else ctx.scroll.insertBefore(root, ctx.scroll.firstChild || null);
            } catch (err) {
                /* ignore */
            }
        }
        const s = state.settings;
        const key = [
            ctx.search,
            ctx.range,
            ctx.deckLabel || "",
            s.showTrueRetention !== false ? "1" : "0",
            s.fsrsStats !== false ? "1" : "0",
            s.showStepsStats === true ? "1" : "0",
            clampInt(s.matureIvl, 1, 365, 21),
            state.scope.deckId || 0,
        ].join("|");
        if (state.statsInjectDirty) {
            state.statsInjectDirty = false;
            statsInjectKey = "";
        }
        if (statsInjectKey === key && root.getAttribute("data-awp-filled") !== null) return;
        statsInjectKey = key;
        root.setAttribute("data-awp-filled", "0");
        void refreshStatsInjection(ctx, key);
    }

    function scheduleStatsInjection() {
        if (disposed || statsInjectScheduled) return;
        statsInjectScheduled = true;
        if (statsInjectTimer) {
            try {
                clearTimeout(statsInjectTimer);
            } catch (err) {
                /* ignore */
            }
        }
        statsInjectTimer = setTimeout(function () {
            statsInjectTimer = null;
            statsInjectScheduled = false;
            if (disposed) return;
            try {
                reconcileStatsInjection();
            } catch (err) {
                /* ignore */
            }
        }, 140);
    }

    /* ======================================================================
     * Round 3: Browser "Target R" column injection
     * ====================================================================== */

    function browserTargetRRatio(card) {
        try {
            const norm = normalizeCard(card);
            if (!norm.memoryState || !(norm.stability > 0) || !(norm.interval >= 1)) return -1;
            const decay = norm.decay && norm.decay > 0 ? norm.decay : 0.5;
            const cacheKey = norm.id + "|" + norm.interval + "|" + norm.stability + "|" + decay;
            if (browserSortCache.has(cacheKey)) return browserSortCache.get(cacheKey);
            const r = powerForgettingCurve(norm.interval, norm.stability, -decay);
            const value = Number.isFinite(r) ? r : -1;
            browserSortCache.set(cacheKey, value);
            if (browserSortCache.size > 4000) {
                const keys = Array.from(browserSortCache.keys());
                for (let i = 0; i < keys.length - 2000; i++) browserSortCache.delete(keys[i]);
            }
            return value;
        } catch (err) {
            return -1;
        }
    }

    function browserTargetRText(card) {
        const norm = normalizeCard(card);
        if (!norm.memoryState || !(norm.stability > 0) || !(norm.interval >= 1)) return "N/A";
        const r = browserTargetRRatio(norm);
        if (!Number.isFinite(r) || r < 0) return "N/A";
        return (r * 100).toFixed(2) + "%";
    }

    function browserTargetRSortHandler(context) {
        try {
            if (!context || !context.row) return -1;
            const row = context.row;
            const mode = context.mode === "notes" ? "notes" : "cards";
            if (mode === "cards") {
                const card = row.card || (Array.isArray(row.cards) && row.cards.length > 0 ? row.cards[0] : null);
                return card ? browserTargetRRatio(card) : -1;
            }
            const cards = Array.isArray(row.cards) ? row.cards : [];
            for (let i = 0; i < cards.length; i++) {
                const r = browserTargetRRatio(cards[i]);
                if (r >= 0) return r;
            }
            if (row.card) return browserTargetRRatio(row.card);
            return -1;
        } catch (err) {
            return -1;
        }
    }

    function registerBrowserSortIntegrations() {
        if (!api) return;
        try {
            if (typeof api.registerBrowserSortValue === "function") {
                subscriptions.push(api.registerBrowserSortValue("targetRetrievability", browserTargetRSortHandler));
            }
        } catch (err) {
            /* older host without browser sort hook */
        }
    }

    function paintTargetRHeader(th, dir) {
        if (!th) return;
        let ind = null;
        try {
            ind = th.querySelector('[data-awp-fsrs-sort-indicator="1"]');
        } catch (err) {
            ind = null;
        }
        if (!ind) {
            ind = document.createElement("span");
            ind.setAttribute("data-awp-fsrs-sort-indicator", "1");
            ind.className = "awp-fsrs-helper-targetr-ind";
            ind.setAttribute("aria-hidden", "true");
            th.appendChild(ind);
        }
        if (dir === "asc" || dir === "desc") {
            th.setAttribute("data-awp-fsrs-sorted", dir);
            th.setAttribute("aria-sort", dir === "asc" ? "ascending" : "descending");
            ind.textContent = dir === "asc" ? " ▲" : " ▼";
            th.setAttribute(
                "title",
                "Target R (unofficial web port of FSRS Helper; click to toggle asc/desc; current: " + (dir === "asc" ? "ascending" : "descending") + ")"
            );
        } else {
            if (typeof th.removeAttribute === "function") {
                th.removeAttribute("data-awp-fsrs-sorted");
                th.removeAttribute("aria-sort");
            }
            ind.textContent = "";
            th.setAttribute("title", "Target R (unofficial web port of FSRS Helper; click to sort by Target R)");
        }
    }

    function updateTargetRSortIndicator(dir) {
        try {
            const targets = [];
            const info = browserTableInfo();
            if (info && info.theadRow) {
                const el = info.theadRow.querySelector('[data-awp-fsrs-col="th"]');
                if (el) targets.push(el);
            }
            if (targets.length === 0) {
                const all = document.querySelectorAll('[data-awp-fsrs-col="th"]');
                for (let i = 0; i < all.length; i++) targets.push(all[i]);
            }
            for (let i = 0; i < targets.length; i++) paintTargetRHeader(targets[i], dir);
        } catch (err) {
            /* ignore */
        }
    }

    function dispatchBrowseSortRequest(key, dir, mode) {
        try {
            if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
            const detail = { key: key, dir: dir, mode: mode };
            let ev = null;
            if (typeof CustomEvent === "function") {
                ev = new CustomEvent("ankiweb-ng:browse-sort", { detail: detail });
            } else if (typeof document !== "undefined" && typeof document.createEvent === "function") {
                ev = document.createEvent("CustomEvent");
                if (ev && typeof ev.initCustomEvent === "function") ev.initCustomEvent("ankiweb-ng:browse-sort", false, false, detail);
                else if (ev) ev.detail = detail;
            }
            if (!ev) return;
            if (ev.detail == null) ev.detail = detail;
            window.dispatchEvent(ev);
        } catch (err) {
            /* ignore */
        }
    }

    function onTargetRHeaderClick(ev) {
        try {
            if (disposed) return;
            if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
            const info = browserTableInfo();
            const mode = info && info.notesMode ? "notes" : "cards";
            let dir = "desc";
            const cur = browserSortState;
            if (cur && cur.key === "targetRetrievability" && cur.dir === "desc") dir = "asc";
            else if (cur && cur.key === "targetRetrievability" && cur.dir === "asc") dir = "desc";
            browserSortState = { key: "targetRetrievability", dir: dir, mode: mode };
            updateTargetRSortIndicator(dir);
            dispatchBrowseSortRequest("targetRetrievability", dir, mode);
            scheduleBrowserInject();
        } catch (err) {
            /* ignore */
        }
    }

    function onTargetRHeaderKeyDown(ev) {
        try {
            if (!ev) return;
            if (ev.key === "Enter" || ev.key === " " || ev.key === "Spacebar") {
                if (typeof ev.preventDefault === "function") ev.preventDefault();
                onTargetRHeaderClick(ev);
            }
        } catch (err) {
            /* ignore */
        }
    }

    function onBrowseSortChanged(ev) {
        try {
            const detail = ev && ev.detail ? ev.detail : null;
            const sort = detail && detail.sort ? detail.sort : null;
            const key = sort && typeof sort.key === "string" ? sort.key : "";
            const dir = sort && (sort.dir === "asc" || sort.dir === "desc") ? sort.dir : "";
            const mode = detail && (detail.mode === "cards" || detail.mode === "notes") ? detail.mode : "";
            browserSortState = { key: key, dir: dir, mode: mode };
            updateTargetRSortIndicator(key === "targetRetrievability" ? dir : "");
            scheduleBrowserInject();
        } catch (err) {
            /* ignore */
        }
    }

    function browserTableInfo() {
        try {
            const panel = document.querySelector('[data-testid="browse-panel"]');
            if (!panel) return null;
            const scroll =
                panel.querySelector('[data-testid="browse-table-scroll"]') || panel.querySelector(".bp-table__scroll");
            if (!scroll) return null;
            const table =
                scroll.querySelector("table.bp-table__grid") ||
                scroll.querySelector(".bp-table__grid") ||
                scroll.querySelector("table");
            if (!table) return null;
            const thead = table.querySelector("thead");
            const theadRow = thead ? thead.querySelector("tr") : null;
            if (!theadRow) return null;
            const sw = panel.querySelector('[data-testid="browse-mode-switch"]');
            let notesMode = false;
            if (sw) {
                notesMode =
                    sw.getAttribute("aria-checked") === "true" ||
                    String(sw.className || "").indexOf("is-notes") >= 0;
            }
            const tbody = table.querySelector("tbody");
            return {
                panel: panel,
                scroll: scroll,
                table: table,
                theadRow: theadRow,
                tbody: tbody,
                notesMode: notesMode,
            };
        } catch (err) {
            return null;
        }
    }

    function ensureBrowserColumnDom(info) {
        let th = info.theadRow.querySelector('[data-awp-fsrs-col="th"]');
        if (!th) {
            th = document.createElement("th");
            th.setAttribute("data-awp-fsrs-col", "th");
            th.setAttribute("scope", "col");
            th.setAttribute("role", "columnheader");
            th.setAttribute("tabindex", "0");
            th.className = "is-center awp-fsrs-helper-targetr-th";
            const label = document.createElement("span");
            label.className = "bp-table__th-label";
            label.textContent = "Target R";
            th.appendChild(label);
            info.theadRow.appendChild(th);
        }
        if (!th.__awpFsrsSortBound) {
            th.__awpFsrsSortBound = true;
            try {
                th.addEventListener("click", onTargetRHeaderClick);
                th.addEventListener("keydown", onTargetRHeaderKeyDown);
            } catch (err) {
                /* ignore */
            }
        }
        const curDir =
            browserSortState && browserSortState.key === "targetRetrievability" && browserSortState.dir
                ? browserSortState.dir
                : "";
        paintTargetRHeader(th, curDir);
        const colgroup = info.table.querySelector("colgroup");
        if (colgroup && !colgroup.querySelector('[data-awp-fsrs-col="col"]')) {
            const col = document.createElement("col");
            col.setAttribute("data-awp-fsrs-col", "col");
            col.style.width = "86px";
            colgroup.appendChild(col);
        }
        try {
            const rawWidth = parseFloat(info.table.style.width || "");
            if (Number.isFinite(rawWidth) && rawWidth > 0) {
                if (!browserBaseWidth || Math.abs(rawWidth - (browserBaseWidth + 86)) > 0.5) {
                    browserBaseWidth = rawWidth;
                }
                info.table.style.width = browserBaseWidth + 86 + "px";
            }
        } catch (err) {
            /* ignore */
        }
    }

    async function fetchBrowserTargetR(notesMode, cardKeys, noteKeys) {
        const now = Date.now();
        if (!notesMode) {
            const ids = [];
            for (let i = 0; i < cardKeys.length; i++) {
                const n = Number(cardKeys[i]);
                if (Number.isFinite(n) && n > 0) ids.push(n);
            }
            if (ids.length === 0) return;
            try {
                const cards = await fetchCardsByIds(ids);
                const byId = new Map();
                for (let i = 0; i < cards.length; i++) byId.set(cards[i].id, cards[i]);
                for (let i = 0; i < ids.length; i++) {
                    const cid = ids[i];
                    const card = byId.get(cid);
                    browserCellCache.set("c:" + cid, {
                        at: now,
                        value: card ? browserTargetRText(card) : "N/A",
                        title: "Target R: predicted retrievability from current interval and FSRS stability (unofficial web port)",
                    });
                }
            } catch (err) {
                for (let i = 0; i < ids.length; i++) {
                    browserCellCache.set("c:" + ids[i], { at: now, value: "N/A", title: "Target R fetch failed" });
                }
            }
        } else {
            const ids = [];
            for (let i = 0; i < noteKeys.length; i++) {
                const n = Number(noteKeys[i]);
                if (Number.isFinite(n) && n > 0) ids.push(n);
            }
            if (ids.length === 0) return;
            const cardsByNote = new Map();
            for (let start = 0; start < ids.length; start += 100) {
                const chunk = ids.slice(start, start + 100);
                try {
                    const res = await rpc("NotesService", "GetNotesAndCards", { nids: chunk, cids: [] });
                    const rawCards = res && Array.isArray(res.cards) ? res.cards : [];
                    for (let i = 0; i < rawCards.length; i++) {
                        const raw = rawCards[i];
                        if (!raw || raw.noteId == null) continue;
                        const nid = Number(raw.noteId);
                        if (!cardsByNote.has(nid)) cardsByNote.set(nid, []);
                        cardsByNote.get(nid).push(raw);
                    }
                } catch (err) {
                    /* leave notes unresolved -> N/A */
                }
            }
            for (let i = 0; i < ids.length; i++) {
                const nid = ids[i];
                const list = cardsByNote.get(nid) || [];
                let raw = null;
                for (let j = 0; j < list.length; j++) {
                    const norm = normalizeCard(list[j]);
                    if (norm.memoryState && norm.stability > 0 && norm.interval >= 1) {
                        raw = list[j];
                        break;
                    }
                }
                if (!raw && list.length > 0) raw = list[0];
                const value = raw ? browserTargetRText(normalizeCard(raw)) : "N/A";
                browserCellCache.set("n:" + nid, {
                    at: now,
                    value: value,
                    title: "Target R: notes mode shows the predicted value of the note's first card with FSRS state (unofficial web port)",
                });
            }
        }
        if (browserCellCache.size > 2500) {
            const keys = Array.from(browserCellCache.keys());
            for (let i = 0; i < keys.length - 1500; i++) browserCellCache.delete(keys[i]);
        }
    }

    function reconcileBrowserColumns() {
        if (disposed) return;
        const info = browserTableInfo();
        if (!info) {
            if (browserCellCache.size > 0) browserCellCache.clear();
            if (browserSortCache.size > 0) browserSortCache.clear();
            browserBaseWidth = 0;
            return;
        }
        ensureBrowserColumnDom(info);
        const rows = info.tbody ? info.tbody.querySelectorAll("tr") : [];
        const visible = [];
        const missingCardKeys = [];
        const missingNoteKeys = [];
        const missingCardSeen = new Set();
        const missingNoteSeen = new Set();
        const now = Date.now();
        const TTL = 12000;
        for (let i = 0; i < rows.length; i++) {
            const tr = rows[i];
            const key = tr.getAttribute("data-row-key");
            if (!key) continue;
            let td = tr.querySelector('[data-awp-fsrs-col="td"]');
            if (!td) {
                td = document.createElement("td");
                td.setAttribute("data-awp-fsrs-col", "td");
                td.className = "is-center awp-fsrs-helper-targetr-td";
                td.textContent = "…";
                tr.appendChild(td);
            }
            const cacheKey = (info.notesMode ? "n:" : "c:") + key;
            visible.push({ tr: tr, td: td, key: key, cacheKey: cacheKey });
            const cached = browserCellCache.get(cacheKey);
            if (!cached || now - cached.at > TTL) {
                if (info.notesMode) {
                    if (!missingNoteSeen.has(key)) {
                        missingNoteSeen.add(key);
                        missingNoteKeys.push(key);
                    }
                } else if (!missingCardSeen.has(key)) {
                    missingCardSeen.add(key);
                    missingCardKeys.push(key);
                }
            }
        }
        for (let i = 0; i < visible.length; i++) {
            const item = visible[i];
            const cached = browserCellCache.get(item.cacheKey);
            if (cached) {
                if (item.td.textContent !== cached.value) item.td.textContent = cached.value;
                if (cached.title) item.td.setAttribute("title", cached.title);
            }
        }
        if (!browserInjectInFlight && (missingCardKeys.length > 0 || missingNoteKeys.length > 0)) {
            browserInjectInFlight = true;
            const maxFetch = 200;
            const cardSlice = missingCardKeys.slice(0, maxFetch);
            const noteSlice = missingNoteKeys.slice(0, maxFetch);
            void fetchBrowserTargetR(info.notesMode, cardSlice, noteSlice)
                .then(function () {
                    browserInjectInFlight = false;
                    if (!disposed) scheduleBrowserInject();
                })
                .catch(function () {
                    browserInjectInFlight = false;
                    if (!disposed) scheduleBrowserInject();
                });
        }
    }

    function scheduleBrowserInject() {
        if (disposed || browserInjectTimer) return;
        browserInjectTimer = setTimeout(function () {
            browserInjectTimer = null;
            if (disposed) return;
            try {
                reconcileBrowserColumns();
            } catch (err) {
                /* ignore */
            }
        }, 100);
    }

    /* ======================================================================
     * Round 3: Tools menu, external links, visualizer, dataset export
     * ====================================================================== */

    let menuBuilding = false;
    let lastMenuSignature = "";

    function openExternalUrl(url, markRated) {
        try {
            if (markRated) {
                state.settings.hasRated = true;
                persistSettings();
            }
            if (typeof window !== "undefined" && typeof window.open === "function") {
                window.open(url, "_blank", "noopener,noreferrer");
            }
        } catch (err) {
            /* ignore */
        }
    }

    async function openVisualizer() {
        let url = "https://open-spaced-repetition.github.io/anki_fsrs_visualizer";
        try {
            const deck = await getCurrentDeckSafe();
            if (deck && deck.id) {
                const cfg = await getDeckConfig(deck.id);
                if (cfg) {
                    const dr =
                        cfg.desiredRetentionOverride != null && cfg.desiredRetentionOverride > 0
                            ? cfg.desiredRetentionOverride > 1
                                ? cfg.desiredRetentionOverride / 100
                                : cfg.desiredRetentionOverride
                            : cfg.desiredRetention || 0.9;
                    const params = Array.isArray(cfg.fsrsParams) ? cfg.fsrsParams : [];
                    const parts = [];
                    if (params.length > 0) {
                        parts.push(
                            "w=" +
                                params
                                    .map(function (x) {
                                        return Number(x).toFixed(4);
                                    })
                                    .join(",")
                        );
                    }
                    parts.push("m=" + dr);
                    url += "/?" + parts.join("&");
                }
            }
        } catch (err) {
            /* fall back to base URL */
        }
        openExternalUrl(url, false);
    }

    function triggerDownload(data, filename, mime) {
        try {
            const blob = new Blob([data], { type: mime || "application/octet-stream" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = filename;
            a.style.display = "none";
            if (document.body) document.body.appendChild(a);
            try {
                a.click();
            } catch (err) {
                /* ignore */
            }
            setTimeout(function () {
                try {
                    if (a.parentNode) a.parentNode.removeChild(a);
                } catch (err) {
                    /* ignore */
                }
                try {
                    URL.revokeObjectURL(url);
                } catch (err) {
                    /* ignore */
                }
            }, 1500);
        } catch (err) {
            /* download unavailable */
        }
    }

    async function exportDataset() {
        if (state.busy) return;
        await withBusy("Exporting review dataset…", async function () {
            let nativeErr = null;
            let exported = false;
            try {
                const path = "/anki/exports/fsrs_helper_dataset_" + Date.now() + ".revlog";
                const anki = api && api.anki ? api.anki : null;
                if (anki && typeof anki.makeDir === "function") {
                    try {
                        await anki.makeDir("/anki/exports");
                    } catch (err) {
                        /* directory may already exist */
                    }
                }
                await rpc("SchedulerService", "ExportDataset", { minEntries: 0, targetPath: path });
                if (!anki || typeof anki.readFile !== "function") {
                    throw new Error("Current host does not expose a virtual file read API");
                }
                const bytes = await anki.readFile(path);
                const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
                if (!u8 || u8.length === 0) throw new Error("Exported dataset is empty");
                const profile = (api && typeof api.getProfileId === "function" && api.getProfileId()) || "profile";
                triggerDownload(u8, "fsrs_dataset_" + profile + ".revlog", "application/octet-stream");
                try {
                    if (typeof anki.removeFile === "function") await anki.removeFile(path);
                } catch (err) {
                    /* ignore cleanup failure */
                }
                exported = true;
                state.message = {
                    tone: "success",
                    text:
                        "Generated and downloaded dataset via SchedulerService.ExportDataset (" +
                        u8.length +
                        " bytes, core binary Dataset format, same as the original export file; saved to the browser download folder).",
                };
            } catch (err) {
                nativeErr = err;
            }
            if (!exported) {
                try {
                    const rows = await dbQuery(
                        "SELECT id, cid, usn, ease, ivl, lastIvl, factor, time, type FROM revlog ORDER BY id",
                        []
                    );
                    const lines = ["id,cid,usn,ease,ivl,lastIvl,factor,time,type"];
                    for (let i = 0; i < rows.length; i++) {
                        const row = rows[i] || [];
                        const cells = [];
                        for (let j = 0; j < row.length; j++) {
                            let s = row[j] == null ? "" : String(row[j]);
                            if (/[",\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
                            cells.push(s);
                        }
                        lines.push(cells.join(","));
                    }
                    const csv = "\ufeff" + lines.join("\n") + "\n";
                    triggerDownload(csv, "fsrs_helper_revlog_" + Date.now() + ".csv", "text/csv;charset=utf-8");
                    state.message = {
                        tone: "success",
                        text:
                            "Core ExportDataset unavailable (" +
                            errorText(nativeErr) +
                            "), fell back to read-only SQL exporting an equivalent revlog CSV (" +
                            rows.length +
                            " records; CSV differs from the original binary Dataset format and can be used for research/review).",
                    };
                } catch (err2) {
                    throw new Error("Export failed: " + errorText(nativeErr) + "; SQL fallback also failed: " + errorText(err2));
                }
            }
        });
    }

    function removeInjectedFsrsMenuItems() {
        try {
            const rows = document.querySelectorAll(".awp-fsrs-helper-menu-row");
            for (let i = 0; i < rows.length; i++) {
                if (rows[i].parentNode) rows[i].parentNode.removeChild(rows[i]);
            }
        } catch (err) {
            /* ignore */
        }
    }

    function closeToolsMenuHost() {
        try {
            const btn = document.querySelector('[data-testid="menubar-tools"]');
            if (btn && typeof btn.click === "function") btn.click();
        } catch (err) {
            /* ignore */
        }
    }

    function appendMenuRow(menu, label, opts) {
        opts = opts || {};
        const row = document.createElement("div");
        row.className = "ui-menu__row awp-fsrs-helper-menu-row";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ui-menu__item awp-fsrs-helper-menu-item" + (opts.disabled ? " is-disabled" : "");
        btn.setAttribute("role", opts.checked !== undefined ? "menuitemcheckbox" : "menuitem");
        if (opts.checked !== undefined) btn.setAttribute("aria-checked", opts.checked ? "true" : "false");
        if (opts.disabled) btn.disabled = true;
        btn.setAttribute("tabindex", "-1");
        if (opts.testId) btn.setAttribute("data-testid", opts.testId);
        if (opts.title) btn.setAttribute("title", opts.title);
        const check = document.createElement("span");
        check.className = "ui-menu__check";
        check.setAttribute("aria-hidden", "true");
        check.textContent = opts.checked ? "✓" : "";
        btn.appendChild(check);
        const lbl = document.createElement("span");
        lbl.className = "ui-menu__label";
        lbl.textContent = label;
        btn.appendChild(lbl);
        if (!opts.disabled) {
            btn.addEventListener("click", function (ev) {
                if (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                }
                closeToolsMenuHost();
                setTimeout(function () {
                    if (disposed) return;
                    try {
                        opts.onClick();
                    } catch (err) {
                        /* ignore */
                    }
                }, 0);
            });
        }
        row.appendChild(btn);
        menu.appendChild(row);
        return row;
    }

    function appendMenuSeparator(menu) {
        const sep = document.createElement("div");
        sep.className = "ui-menu__separator awp-fsrs-helper-menu-row";
        sep.setAttribute("role", "separator");
        menu.appendChild(sep);
    }

    function toggleMenuSetting(key) {
        state.settings[key] = state.settings[key] !== true;
        persistSettings();
        if (key === "displayMemoryState" && !state.settings[key]) hideDsr();
        if (key === "showTrueRetention" || key === "fsrsStats" || key === "showStepsStats") {
            state.statsInjectDirty = true;
            scheduleStatsInjection();
        }
    }

    function scrollPanelToSection(section) {
        if (!section) return;
        try {
            const root = state.layer;
            if (!root) return;
            const target = root.querySelector('[data-section="' + section + '"]');
            if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start" });
        } catch (err) {
            /* ignore */
        }
    }

    async function openPanelWithAction(section, action) {
        await openPanel();
        const started = Date.now();
        while (state.busy && Date.now() - started < 4000) {
            await new Promise(function (resolve) {
                setTimeout(resolve, 30);
            });
        }
        if (disposed || !state.panelOpen) return;
        scrollPanelToSection(section);
        if (typeof action === "function") {
            try {
                await action();
            } catch (err) {
                /* action handles its own messaging */
            }
            if (!disposed && state.panelOpen) scrollPanelToSection(section);
        }
    }

    function ensureFsrsToolsMenuItems() {
        if (disposed || menuBuilding) return;
        let menu = null;
        try {
            menu = document.querySelector('[data-testid="menubar-tools-menu"]');
        } catch (err) {
            return;
        }
        if (!menu) return;
        const s = state.settings;
        const sig = [
            s.daysToReschedule,
            s.autoRescheduleAfterSync === true ? 1 : 0,
            s.autoDisperseAfterSync === true ? 1 : 0,
            s.rescheduleSetDueDate === true ? 1 : 0,
            s.autoDisperseWhenReview === true ? 1 : 0,
            s.displayMemoryState === true ? 1 : 0,
            s.showStepsStats === true ? 1 : 0,
            s.showTrueRetention !== false ? 1 : 0,
            s.autoDisperseAfterReschedule === true ? 1 : 0,
            s.fsrsStats !== false ? 1 : 0,
            s.remedyRecord && s.remedyRecord.ids && s.remedyRecord.ids.length ? 1 : 0,
        ].join("|");
        if (menu.querySelector(".awp-fsrs-helper-menu-item") && lastMenuSignature === sig) return;
        menuBuilding = true;
        try {
            removeInjectedFsrsMenuItems();
            appendMenuSeparator(menu);
            appendMenuRow(menu, "FSRS Helper panel…", {
                testId: "menu-fsrs-panel",
                onClick: function () {
                    void openPanel();
                },
            });
            appendMenuRow(menu, "Reschedule all cards…", {
                testId: "menu-fsrs-reschedule-all",
                onClick: function () {
                    void openPanelWithAction("reschedule", function () {
                        return previewReschedule("all");
                    });
                },
            });
            appendMenuRow(menu, "Reschedule cards reviewed in the last " + clampInt(s.daysToReschedule, 1, 365, 7) + " days…", {
                onClick: function () {
                    void openPanelWithAction("reschedule", function () {
                        return previewReschedule("recent");
                    });
                },
            });
            appendMenuRow(menu, "Schedule Break…", {
                onClick: function () {
                    void openPanelWithAction("schedule-break", function () {
                        return previewScheduleBreak();
                    });
                },
            });
            appendMenuRow(menu, "Postpone cards…", {
                onClick: function () {
                    void openPanelWithAction("postpone", function () {
                        return previewPostpone();
                    });
                },
            });
            appendMenuRow(menu, "Advance cards…", {
                onClick: function () {
                    void openPanelWithAction("advance", function () {
                        return previewAdvance();
                    });
                },
            });
            appendMenuRow(menu, "Flatten future due cards…", {
                onClick: function () {
                    void openPanelWithAction("flatten", function () {
                        return previewFlatten();
                    });
                },
            });
            appendMenuRow(menu, "Disperse Siblings…", {
                onClick: function () {
                    void openPanelWithAction("disperse", function () {
                        return previewDisperse();
                    });
                },
            });
            appendMenuSeparator(menu);
            appendMenuRow(menu, "Apply Easy Days now (reschedule intervals)…", {
                onClick: function () {
                    void openPanelWithAction("easy-days", function () {
                        return previewEasyDaysOriginal();
                    });
                },
            });
            appendMenuRow(menu, "Apply Easy Days for specific dates…", {
                onClick: function () {
                    void openPanelWithAction("easy-days", function () {
                        return previewEasySpecificDates();
                    });
                },
            });
            appendMenuSeparator(menu);
            appendMenuRow(menu, "Steps Stats…", {
                testId: "menu-fsrs-steps",
                onClick: function () {
                    void openPanelWithAction("steps-stats", function () {
                        return computeStepsStats();
                    });
                },
            });
            appendMenuSeparator(menu);
            appendMenuRow(menu, "Clear custom data from all cards…", {
                onClick: function () {
                    void openPanelWithAction("reset", function () {
                        return previewClearCustomData();
                    });
                },
            });
            appendMenuRow(menu, "Delete redundant manual review records…", {
                onClick: function () {
                    void openPanelWithAction("reset", function () {
                        return previewClearManualRescheduling();
                    });
                },
            });
            appendMenuRow(menu, "Remedy Hard Misuse…", {
                onClick: function () {
                    void openPanelWithAction("remedy", function () {
                        return previewRemedy(false);
                    });
                },
            });
            appendMenuRow(menu, "Undo last Remedy…", {
                disabled: !(s.remedyRecord && s.remedyRecord.ids && s.remedyRecord.ids.length),
                onClick: function () {
                    void openPanelWithAction("remedy", function () {
                        return previewRemedy(true);
                    });
                },
            });
            appendMenuSeparator(menu);
            const toggles = [
                ["autoRescheduleAfterSync", "Auto-reschedule cards reviewed on other devices after sync"],
                ["autoDisperseAfterSync", "Auto-disperse siblings of cards reviewed on other devices after sync"],
                ["rescheduleSetDueDate", "Overwrite manually set due dates when rescheduling"],
                ["autoDisperseWhenReview", "Auto-disperse siblings when reviewing"],
                ["displayMemoryState", "Show memory state D/S/R after answering"],
                ["showStepsStats", "Show Steps Stats on the stats page"],
                ["showTrueRetention", "Show True Retention on the stats page"],
                ["autoDisperseAfterReschedule", "Auto-disperse siblings after rescheduling"],
                ["fsrsStats", "Show FSRS Stats and retention graph on the stats page"],
            ];
            for (let ti = 0; ti < toggles.length; ti++) {
                (function (item) {
                    appendMenuRow(menu, item[1], {
                        checked: state.settings[item[0]] === true,
                        onClick: function () {
                            toggleMenuSetting(item[0]);
                        },
                    });
                })(toggles[ti]);
            }
            appendMenuSeparator(menu);
            appendMenuRow(menu, "Contact author on GitHub (open link)", {
                onClick: function () {
                    openExternalUrl("https://github.com/open-spaced-repetition/fsrs4anki-helper", false);
                },
            });
            appendMenuRow(menu, "Rate this plugin on AnkiWeb (open link)", {
                onClick: function () {
                    openExternalUrl("https://ankiweb.net/shared/review/759844606", true);
                },
            });
            appendMenuRow(menu, "Visualize your FSRS schedule (open link)", {
                onClick: function () {
                    void openVisualizer();
                },
            });
            appendMenuRow(menu, "Export review history to disk (download)…", {
                testId: "menu-fsrs-export",
                onClick: function () {
                    void exportDataset();
                },
            });
            appendMenuSeparator(menu);
            appendMenuRow(menu, "Recommended plugin: Pass/Fail", {
                onClick: function () {
                    openExternalUrl("https://ankiweb.net/shared/info/876946123", false);
                },
            });
            appendMenuRow(menu, "Recommended plugin: AJT Card Management", {
                onClick: function () {
                    openExternalUrl("https://ankiweb.net/shared/info/1021636467", false);
                },
            });
            appendMenuRow(menu, "Recommended plugin: Search Stats Extended", {
                onClick: function () {
                    openExternalUrl("https://ankiweb.net/shared/info/1613056169", false);
                },
            });
            lastMenuSignature = sig;
        } finally {
            menuBuilding = false;
        }
    }

    function onFsrsMenuDocumentClickCapture(ev) {
        try {
            const target = ev && ev.target;
            if (!target || typeof target.closest !== "function") return;
            if (target.closest('[data-testid="menubar-tools"]')) {
                setTimeout(ensureFsrsToolsMenuItems, 0);
                setTimeout(ensureFsrsToolsMenuItems, 70);
            }
        } catch (err) {
            /* ignore */
        }
    }

    function installToolsMenuIntegration() {
        try {
            document.addEventListener("click", onFsrsMenuDocumentClickCapture, true);
        } catch (err) {
            /* ignore */
        }
        try {
            if (typeof MutationObserver !== "undefined" && document.body) {
                statsMenuObserver = new MutationObserver(function () {
                    if (disposed || menuBuilding) return;
                    const menu = document.querySelector('[data-testid="menubar-tools-menu"]');
                    if (menu && !menu.querySelector(".awp-fsrs-helper-menu-item")) ensureFsrsToolsMenuItems();
                });
                statsMenuObserver.observe(document.body, { childList: true });
            }
        } catch (err) {
            statsMenuObserver = null;
        }
    }

    function onStatsPanelInteraction(ev) {
        try {
            const t = ev && ev.target;
            if (t && typeof t.closest === "function" && t.closest('[data-testid="stats-panel"]')) {
                state.statsInjectDirty = true;
                scheduleStatsInjection();
            }
        } catch (err) {
            /* ignore */
        }
    }

    function removeBrowserColumnDom() {
        try {
            const nodes = document.querySelectorAll("[data-awp-fsrs-col]");
            for (let i = nodes.length - 1; i >= 0; i--) {
                const node = nodes[i];
                const parent = node.parentNode;
                const tag = String(node.tagName || "").toLowerCase();
                if (typeof node.remove === "function") node.remove();
                else if (parent && typeof parent.removeChild === "function") parent.removeChild(node);
                if (tag === "col" && parent && parent.parentNode) {
                    const table = parent.parentNode;
                    if (browserBaseWidth > 0 && table && table.style) {
                        const cur = parseFloat(table.style.width || "");
                        if (Number.isFinite(cur) && Math.abs(cur - (browserBaseWidth + 86)) <= 0.5) {
                            table.style.width = browserBaseWidth + "px";
                        }
                    }
                }
            }
        } catch (err) {
            /* ignore */
        }
        browserBaseWidth = 0;
        browserInjectInFlight = false;
    }

    const CSS_TEXT = [
        ".awp-fsrs-helper-fab { position: fixed; right: 16px; bottom: 38px; z-index: 900; display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; font: 600 11px/1.2 var(--font-ui, sans-serif); color: var(--fg, #222); background: var(--canvas-elevated, #fff); border: 1px solid var(--border, #c4c4c4); border-radius: 999px; box-shadow: var(--elevation-1, 0 1px 3px rgba(0,0,0,0.15)); opacity: 0.72; cursor: pointer; transition: opacity 150ms ease; }",
        ".awp-fsrs-helper-fab:hover { opacity: 1; }",
        ".awp-fsrs-helper-fab[hidden] { display: none !important; }",
        ".awp-fsrs-helper-layer.ui-dialog-layer { position: fixed; inset: 0; z-index: 1500; display: flex; align-items: center; justify-content: center; padding: 12px; background: var(--overlay-bg, rgba(20,20,20,0.25)); overflow: auto; outline: none; }",
        ".awp-fsrs-helper-panel { display: flex; flex-direction: column; width: min(820px, 100%); max-height: calc(100vh - 24px); background: var(--dialog-bg, #f0f0f0); color: var(--fg, #111); border: 1px solid var(--dialog-border, #9d9d9d); border-radius: 10px; box-shadow: var(--dialog-shadow, 0 10px 32px rgba(0,0,0,0.3)); font: 12px/1.55 var(--font-ui, sans-serif); overflow: hidden; text-align: left; outline: none; }",
        ".awp-fsrs-helper-panel *, .awp-fsrs-helper-panel *::before, .awp-fsrs-helper-panel *::after { box-sizing: border-box; }",
        ".awp-fsrs-helper-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 12px 16px 8px; border-bottom: 1px solid var(--border-subtle, #e4e4e4); }",
        ".awp-fsrs-helper-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }",
        ".awp-fsrs-helper-title { margin: 0; font-size: 16px; font-weight: 700; color: var(--fg, #111); }",
        ".awp-fsrs-helper-subtitle { font-size: 11px; color: var(--fg-subtle, #737373); }",
        ".awp-fsrs-helper-badge { display: inline-block; padding: 1px 7px; border-radius: 999px; font-size: 10px; line-height: 1.5; color: var(--fg-subtle, #555); background: var(--canvas-dim, rgba(0,0,0,0.05)); border: 1px solid var(--border-subtle, #ddd); white-space: nowrap; }",
        ".awp-fsrs-helper-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 10px 16px 12px; background: var(--canvas-overlay, #fcfcfc); }",
        ".awp-fsrs-helper-scope-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 4px; }",
        ".awp-fsrs-helper-scope-label { font-weight: 600; }",
        ".awp-fsrs-helper-scope-summary { font-size: 11px; color: var(--fg-subtle, #737373); margin-bottom: 6px; }",
        ".awp-fsrs-helper-select { height: 26px; padding: 2px 6px; border: 1px solid var(--border, #c4c4c4); border-radius: 4px; background: var(--canvas-elevated, #fff); color: var(--fg, #111); font: inherit; }",
        ".awp-fsrs-helper-message { margin: 6px 0; padding: 7px 10px; border-radius: 5px; border: 1px solid var(--border-subtle, #ddd); background: var(--groupbox-bg, #f7f7f7); color: var(--fg, #111); white-space: pre-wrap; word-break: break-word; }",
        ".awp-fsrs-helper-message[data-tone='success'] { border-color: rgba(22, 163, 74, 0.45); background: rgba(22, 163, 74, 0.12); }",
        ".awp-fsrs-helper-message[data-tone='error'] { border-color: rgba(239, 68, 68, 0.5); background: rgba(239, 68, 68, 0.12); }",
        ".awp-fsrs-helper-message[data-tone='info'] { border-color: var(--accent, #2f73e5); background: var(--accent-softer, rgba(37,99,235,0.07)); }",
        ".awp-fsrs-helper-busy { margin: 6px 0; padding: 6px 10px; border-radius: 5px; background: var(--accent-soft, rgba(37,99,235,0.12)); color: var(--fg, #111); }",
        ".awp-fsrs-helper-preview { margin: 8px 0 10px; padding: 10px 12px; border: 1px solid var(--accent, #2f73e5); border-radius: 7px; background: var(--accent-softer, rgba(37,99,235,0.07)); }",
        ".awp-fsrs-helper-preview-title { font-weight: 700; font-size: 13px; margin-bottom: 4px; }",
        ".awp-fsrs-helper-preview-summary { margin-bottom: 6px; }",
        ".awp-fsrs-helper-warning { margin-bottom: 6px; font-size: 11px; color: var(--fg-subtle, #555); }",
        ".awp-fsrs-helper-section { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--border-subtle, #e4e4e4); }",
        ".awp-fsrs-helper-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }",
        ".awp-fsrs-helper-h3 { margin: 0 0 6px; font-size: 13px; font-weight: 700; color: var(--fg, #111); }",
        ".awp-fsrs-helper-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin: 4px 0; }",
        ".awp-fsrs-helper-radio-label { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; cursor: pointer; }",
        ".awp-fsrs-helper-radio-label input { margin: 0; }",
        ".awp-fsrs-helper-unit { white-space: nowrap; }",
        ".awp-fsrs-helper-input { width: 66px; height: 26px; padding: 2px 6px; border: 1px solid var(--border, #c4c4c4); border-radius: 4px; background: var(--canvas-elevated, #fff); color: var(--fg, #111); font: inherit; }",
        ".awp-fsrs-helper-input:focus { outline: none; border-color: var(--border-focus, #3b82f6); box-shadow: var(--focus-ring, 0 0 0 2px rgba(59,130,246,0.3)); }",
        ".awp-fsrs-helper-weekdays { display: flex; flex-wrap: wrap; gap: 6px 10px; margin: 6px 0; }",
        ".awp-fsrs-helper-weekday { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: var(--fg-subtle, #555); }",
        ".awp-fsrs-helper-weight-input { width: 54px; }",
        ".awp-fsrs-helper-hint { margin: 4px 0 0; font-size: 11px; line-height: 1.5; color: var(--fg-subtle, #737373); }",
        ".awp-fsrs-helper-btn { display: inline-flex; align-items: center; justify-content: center; min-height: 26px; padding: 3px 10px; border: 1px solid var(--border, #c4c4c4); border-radius: 5px; background: var(--button-bg, #fcfcfc); color: var(--fg, #111); font: inherit; cursor: pointer; white-space: nowrap; }",
        ".awp-fsrs-helper-btn:hover:not([disabled]) { border-color: var(--accent, #2f73e5); }",
        ".awp-fsrs-helper-btn[disabled] { opacity: 0.5; cursor: default; }",
        ".awp-fsrs-helper-btn.is-primary { border-color: var(--accent, #2f73e5); background: var(--accent, #2f73e5); color: var(--fg-on-accent, #fff); }",
        ".awp-fsrs-helper-btn.is-primary:hover:not([disabled]) { background: var(--accent-hover, #2563eb); }",
        ".awp-fsrs-helper-close { min-width: 28px; padding: 1px 8px; font-size: 16px; line-height: 1.2; }",
        ".awp-fsrs-helper-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }",
        ".awp-fsrs-helper-table-wrap { margin-top: 8px; max-height: 230px; overflow: auto; border: 1px solid var(--border-subtle, #e4e4e4); border-radius: 5px; background: var(--canvas-inset, #fff); }",
        ".awp-fsrs-helper-table { width: 100%; border-collapse: collapse; font-size: 11px; }",
        ".awp-fsrs-helper-table th, .awp-fsrs-helper-table td { padding: 3px 7px; border-bottom: 1px solid var(--border-subtle, #eee); text-align: left; white-space: nowrap; }",
        ".awp-fsrs-helper-table th { position: sticky; top: 0; background: var(--groupbox-bg, #f7f7f7); font-weight: 600; z-index: 1; }",
        ".awp-fsrs-helper-table tr:last-child td { border-bottom: none; }",
        ".awp-fsrs-helper-table tr.is-easy td { background: var(--accent-softer, rgba(37,99,235,0.07)); }",
        ".awp-fsrs-helper-more { padding: 4px 8px; font-size: 11px; color: var(--fg-subtle, #737373); }",
        ".awp-fsrs-helper-stats { margin-top: 6px; }",
        ".awp-fsrs-helper-stats-summary { font-size: 11px; color: var(--fg-subtle, #555); margin-bottom: 4px; }",
        ".awp-fsrs-helper-stats-wrap { max-height: 260px; }",
        ".awp-fsrs-helper-bar-wrap { width: 150px; height: 9px; border-radius: 3px; background: var(--canvas-dim, rgba(0,0,0,0.06)); overflow: hidden; }",
        ".awp-fsrs-helper-bar { height: 100%; min-width: 0; border-radius: 3px; background: var(--accent, #2f73e5); }",
        ".awp-fsrs-helper-tag { display: inline-block; padding: 0 5px; border-radius: 999px; font-size: 10px; color: var(--fg-subtle, #555); background: var(--canvas-dim, rgba(0,0,0,0.06)); border: 1px solid var(--border-subtle, #ddd); }",
        ".awp-fsrs-helper-notes { font-size: 11px; color: var(--fg-subtle, #555); }",
        ".awp-fsrs-helper-list { margin: 4px 0 0; padding-left: 18px; }",
        ".awp-fsrs-helper-list li { margin: 2px 0; }",
        ".awp-fsrs-helper-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; padding: 8px 16px; border-top: 1px solid var(--border-subtle, #e4e4e4); background: var(--dialog-content-bg, #f0f0f0); font-size: 11px; color: var(--fg-subtle, #737373); }",
        ".awp-fsrs-helper-disclaimer { font-weight: 600; color: var(--fg-subtle, #555); }",
        ".awp-fsrs-helper-footer-hint { font-size: 10px; }",
        ".awp-fsrs-helper-check-label { display: flex; align-items: flex-start; gap: 6px; margin: 2px 0; cursor: pointer; }",
        ".awp-fsrs-helper-checks { display: flex; flex-direction: column; gap: 2px; margin: 6px 0; }",
        ".awp-fsrs-helper-ack { display: flex; align-items: flex-start; gap: 6px; margin: 8px 0 4px; padding: 6px 8px; border: 1px solid rgba(239, 68, 68, 0.35); border-radius: 5px; background: rgba(239, 68, 68, 0.08); font-size: 11px; cursor: pointer; }",
        ".awp-fsrs-helper-btn.is-danger { border-color: #dc2626; background: #dc2626; color: #fff; }",
        ".awp-fsrs-helper-btn.is-danger:hover:not([disabled]) { background: #b91c1c; }",
        ".awp-fsrs-helper-date-input { width: 132px; }",
        ".awp-fsrs-helper-chips { display: inline-flex; flex-wrap: wrap; gap: 4px; }",
        ".awp-fsrs-helper-chip { display: inline-flex; align-items: center; gap: 2px; padding: 1px 4px 1px 7px; border: 1px solid var(--border-subtle, #ddd); border-radius: 999px; background: var(--canvas-dim, rgba(0,0,0,0.05)); font-size: 11px; }",
        ".awp-fsrs-helper-chip-x { border: none; background: transparent; color: var(--fg-subtle, #666); cursor: pointer; padding: 0 3px; font-size: 12px; line-height: 1; }",
        ".awp-fsrs-helper-steps-summary { font-size: 11px; color: var(--fg-subtle, #555); margin-bottom: 4px; }",
        ".awp-fsrs-helper-steps-rec-row { margin: 4px 0; font-size: 12px; }",
        ".awp-fsrs-helper-steps-rec { font-family: var(--font-mono, monospace); font-weight: 600; }",
        ".awp-fsrs-helper-dsr { position: fixed; right: 16px; bottom: 92px; z-index: 850; padding: 6px 9px; border-radius: 6px; background: var(--canvas-elevated, #fff); color: var(--fg, #222); border: 1px solid var(--border-subtle, #e4e4e4); box-shadow: var(--elevation-1, 0 1px 3px rgba(0,0,0,0.15)); font: 11px/1.4 var(--font-mono, monospace); white-space: pre; opacity: 0.85; pointer-events: none; max-width: 240px; }",
        ".awp-fsrs-helper-dsr[hidden] { display: none !important; }",
        "@media (max-width: 640px) { .awp-fsrs-helper-panel { max-height: calc(100vh - 16px); } .awp-fsrs-helper-body { padding: 8px 10px 10px; } .awp-fsrs-helper-header, .awp-fsrs-helper-footer { padding-left: 10px; padding-right: 10px; } }",
        ".awp-fsrs-helper-stats-root { display: flex; flex-direction: column; gap: 1em; width: calc(100% - 3em); margin: 0 1em 1em; }",
        "@container stats (max-width: 600px) { .awp-fsrs-helper-stats-root { width: calc(100% - 1rem); margin: 0 0.5rem 1em; } }",
        ".awp-fsrs-helper-statscard { background: var(--canvas-elevated); border: 1px solid var(--border-subtle); border-radius: 10px; padding: 14px 20px 10px; color: var(--fg); box-shadow: 0 3px 3px -2px rgba(20,20,20,0.2), 0 3px 4px 0 rgba(20,20,20,0.14), 0 1px 8px 0 rgba(20,20,20,0.12); page-break-inside: avoid; break-inside: avoid; }",
        ":root[data-theme='dark'] .awp-fsrs-helper-statscard { box-shadow: 0 2px 4px -1px rgba(2,2,2,0.4), 0 4px 5px 0 rgba(2,2,2,0.3), 0 1px 10px 0 rgba(2,2,2,0.24); }",
        ".awp-fsrs-helper-statscard-title { margin: 0 0 4px; padding-bottom: 4px; font-size: 18px; font-weight: 600; border-bottom: 1px solid var(--border); color: inherit; }",
        ".awp-fsrs-helper-statscard-sub { font-size: 12px; color: var(--fg-subtle); margin-bottom: 6px; }",
        ".awp-fsrs-helper-statscard-note { font-size: 11px; color: var(--fg-subtle); margin-top: 6px; line-height: 1.5; }",
        ".awp-fsrs-helper-statstable-wrap { overflow-x: auto; margin-top: 6px; }",
        ".awp-fsrs-helper-statstable { border-collapse: collapse; font-size: 12px; min-width: 320px; }",
        ".awp-fsrs-helper-statstable th, .awp-fsrs-helper-statstable td { border: 1px solid var(--border-subtle); padding: 4px 8px; text-align: center; white-space: nowrap; }",
        ".awp-fsrs-helper-statstable th { background: var(--groupbox-bg, #f7f7f7); font-weight: 600; }",
        ".awp-fsrs-helper-trl { text-align: left !important; }",
        ".awp-fsrs-helper-trr { text-align: right !important; }",
        ".awp-fsrs-helper-trc { text-align: center !important; }",
        ".awp-fsrs-helper-tr-young { color: #3a9e3a; }",
        ".awp-fsrs-helper-tr-mature { color: #157a15; }",
        ".awp-fsrs-helper-tr-total { color: #2f7d2f; font-weight: 600; }",
        ".awp-fsrs-helper-tr-relearn { color: #c35617; }",
        ".awp-fsrs-helper-legend { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 11px; color: var(--fg-subtle); margin: 4px 0 2px; }",
        ".awp-fsrs-helper-legend-item { display: inline-flex; align-items: center; gap: 5px; }",
        ".awp-fsrs-helper-legend-swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; }",
        ".awp-fsrs-helper-legend-line { display: inline-block; width: 16px; height: 3px; border-radius: 2px; }",
        ".awp-fsrs-helper-retention-svg { width: 100%; height: auto; max-height: 220px; display: block; }",
        ".awp-fsrs-helper-targetr-th, .awp-fsrs-helper-targetr-td { text-align: center; white-space: nowrap; }",
        ".awp-fsrs-helper-targetr-th { cursor: pointer; user-select: none; }",
        ".awp-fsrs-helper-targetr-th:focus-visible { outline: 2px solid var(--accent, #2f6fd0); outline-offset: -2px; }",
        ".awp-fsrs-helper-targetr-ind { font-size: 10px; opacity: 0.9; }",
        ".awp-fsrs-helper-dsr { white-space: pre; }",
    ].join("\n");

    function dispose() {
        if (disposed) return;
        disposed = true;
        if (rafId) {
            try {
                cancelAnimationFrame(rafId);
            } catch (e) {
                /* ignore */
            }
            rafId = 0;
        }
        try {
            window.removeEventListener("keydown", onWindowKeyDownCapture, true);
        } catch (e) {
            /* ignore */
        }
        try {
            window.removeEventListener("ankiweb-ng:browse-sort-changed", onBrowseSortChanged);
        } catch (e) {
            /* ignore */
        }
        try {
            document.removeEventListener("click", onDocumentClickCapture, true);
        } catch (e) {
            /* ignore */
        }
        try {
            document.removeEventListener("change", onStatsPanelInteraction, true);
        } catch (e) {
            /* ignore */
        }
        try {
            document.removeEventListener("click", onFsrsMenuDocumentClickCapture, true);
        } catch (e) {
            /* ignore */
        }
        if (state.autoTimer) {
            try {
                clearTimeout(state.autoTimer);
            } catch (e) {
                /* ignore */
            }
            state.autoTimer = null;
        }
        hideDsr();
        clearDsrCache();
        browserCellCache.clear();
        browserSortCache.clear();
        browserSortState = { key: "", dir: "", mode: "" };
        if (statsInjectTimer) {
            try {
                clearTimeout(statsInjectTimer);
            } catch (e) {
                /* ignore */
            }
            statsInjectTimer = null;
        }
        statsInjectScheduled = false;
        statsInjectToken++;
        if (statsInjectRoot) {
            try {
                statsInjectRoot.remove();
            } catch (e) {
                /* ignore */
            }
            statsInjectRoot = null;
        }
        if (browserInjectTimer) {
            try {
                clearTimeout(browserInjectTimer);
            } catch (e) {
                /* ignore */
            }
            browserInjectTimer = null;
        }
        removeBrowserColumnDom();
        if (statsMenuObserver) {
            try {
                statsMenuObserver.disconnect();
            } catch (e) {
                /* ignore */
            }
            statsMenuObserver = null;
        }
        removeInjectedFsrsMenuItems();
        lastMenuSignature = "";
        if (bodyObserver) {
            try {
                bodyObserver.disconnect();
            } catch (e) {
                /* ignore */
            }
            bodyObserver = null;
        }
        if (rootObserver) {
            try {
                rootObserver.disconnect();
            } catch (e) {
                /* ignore */
            }
            rootObserver = null;
        }
        observedRoot = null;
        for (let i = 0; i < subscriptions.length; i++) {
            try {
                if (typeof subscriptions[i] === "function") subscriptions[i]();
            } catch (e) {
                /* ignore */
            }
        }
        subscriptions.length = 0;
        if (state.layer) {
            try {
                state.layer.remove();
            } catch (e) {
                /* ignore */
            }
            state.layer = null;
        }
        if (fab) {
            try {
                fab.remove();
            } catch (e) {
                /* ignore */
            }
            fab = null;
        }
        state.panelOpen = false;
        state.preview = null;
        state.busy = false;
    }

    /* ======================================================================
     * Initialization
     * ====================================================================== */

    try {
        if (api && typeof api.addGlobalStyle === "function") api.addGlobalStyle(CSS_TEXT);
    } catch (err) {
        /* styles unavailable: panel remains usable with fallback layout */
    }

    fab = document.createElement("button");
    fab.type = "button";
    fab.className = "awp-fsrs-helper-fab";
    fab.setAttribute("data-awp", "fsrs-helper");
    fab.setAttribute("data-testid", "awp-fsrs-helper-fab");
    fab.title = "FSRS Helper (unofficial web port · not affiliated with Anki)";
    fab.setAttribute("aria-label", "Open FSRS Helper panel (unofficial web port)");
    fab.textContent = "FSRS Helper";
    fab.addEventListener("click", function () {
        void openPanel();
    });
    if (document.body) {
        document.body.appendChild(fab);
    } else {
        document.addEventListener("DOMContentLoaded", function () {
            if (!disposed && fab && fab.parentNode == null && document.body) document.body.appendChild(fab);
            scheduleChrome();
        });
    }

    window.addEventListener("keydown", onWindowKeyDownCapture, true);
    try {
        window.addEventListener("ankiweb-ng:browse-sort-changed", onBrowseSortChanged);
    } catch (err) {
        /* ignore */
    }
    document.addEventListener("click", onDocumentClickCapture, true);
    document.addEventListener("change", onStatsPanelInteraction, true);
    registerDsrFieldFilters();
    registerBrowserSortIntegrations();
    installToolsMenuIntegration();
    if (api && typeof api.registerSettingsOpener === "function") {
        try {
            api.registerSettingsOpener(() => { void openPanel(); });
        } catch (err) {
            /* older host without settings opener API */
        }
    }

    if (api && typeof api.on === "function") {
        try {
            subscriptions.push(
                api.on("main:ready", function () {
                    state.coreUnavailable = false;
                    state.statsInjectDirty = true;
                    scheduleChrome();
                })
            );
            subscriptions.push(
                api.on("screen:opened", function (payload) {
                    if (payload && payload.screen === "stats") state.statsInjectDirty = true;
                    scheduleChrome();
                })
            );
            subscriptions.push(
                api.on("sync:finished", function (payload) {
                    void handleSyncEvent(payload);
                    if (payload && payload.type === "synced") {
                        state.statsInjectDirty = true;
                        scheduleStatsInjection();
                    }
                })
            );
            subscriptions.push(
                api.on("reviewer:show-answer", function (payload) {
                    onReviewerShowAnswer(payload);
                })
            );
            subscriptions.push(
                api.on("reviewer:show-question", function () {
                    onReviewerShowQuestion();
                })
            );
            subscriptions.push(
                api.on("profile:changed", function () {
                    state.coreUnavailable = false;
                    state.configCache.clear();
                    state.scope.loaded = false;
                    state.scope.error = "";
                    state.stats = null;
                    state.statsError = null;
                    clearDsrCache();
                    browserCellCache.clear();
                    browserSortCache.clear();
                    browserSortState = { key: "", dir: "", mode: "" };
                    state.statsInjectDirty = true;
                    statsInjectKey = "";
                    scheduleChrome();
                    scheduleStatsInjection();
                    if (state.panelOpen && !state.busy) {
                        void refreshScopeInfo(true).then(async function () {
                            if (disposed || !state.panelOpen || state.busy) return;
                            if (!state.scope.error) {
                                await applyPresetWeightsIfNeeded();
                                if (!disposed && state.panelOpen) render();
                                void loadStats();
                            }
                        });
                    }
                })
            );
        } catch (err) {
            /* event subscription unavailable */
        }
    }

    attachObservers();
    syncFab();

    return dispose;
}
