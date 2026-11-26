import { expandScore, resolveLoopRange, stepIndex } from '../score/expand';
import { parseScoreText } from '../score/parse';
import type { LoopMarks, PerfEvent, Score } from '../score/types';

export const STORAGE_KEY = 'jianpu-turner-state-v1';

/** 一轮排练的标识：每次成功应用 JSON 换谱都会开启新一轮（轮次 id 全局递增）。 */
export interface PracticeRound {
  /** 本轮 id，单调递增；旧版本记录没有该字段时按 0 处理 */
  roundId: number;
}

export interface TurnerState extends PracticeRound {
  /** 当前生效的、合法的 JSON 原文 */
  source: string;
  score: Score;
  events: PerfEvent[];
  index: number;
  marks: LoopMarks;
  /** 循环回绕次数（仅作可见反馈） */
  laps: number;
}

export type TurnerAction =
  | { type: 'NEXT' }
  | { type: 'PREV' }
  | { type: 'GOTO'; index: number }
  | { type: 'MARK_START' }
  | { type: 'MARK_END' }
  | { type: 'CLEAR_LOOP' }
  | {
      type: 'LOAD';
      source: string;
      score: Score;
      events: PerfEvent[];
      /** 新一轮排练 id；应用成功时从续练记录里读出后 +1 */
      roundId: number;
      index?: number;
      marks?: LoopMarks;
    }
  | { type: 'RESET_POSITION' };

export function createInitialState(source: string, roundId = 0): TurnerState {
  const score = parseScoreText(source);
  const events = expandScore(score);
  return {
    roundId,
    source,
    score,
    events,
    index: 0,
    marks: { startOccId: null, endOccId: null },
    laps: 0,
  };
}

export function turnerReducer(state: TurnerState, action: TurnerAction): TurnerState {
  switch (action.type) {
    case 'NEXT':
    case 'PREV': {
      const range = resolveLoopRange(state.marks, state.events);
      const dir = action.type === 'NEXT' ? 1 : -1;
      const result = stepIndex(state.index, state.events.length, range, dir);
      return {
        ...state,
        index: result.index,
        laps: state.laps + (result.wrapped ? 1 : 0),
      };
    }

    case 'GOTO': {
      const index = Math.max(0, Math.min(action.index, state.events.length - 1));
      return { ...state, index };
    }

    case 'MARK_START': {
      const occId = state.events[state.index]?.occId ?? null;
      return { ...state, marks: { ...state.marks, startOccId: occId }, laps: 0 };
    }

    case 'MARK_END': {
      const occId = state.events[state.index]?.occId ?? null;
      return { ...state, marks: { ...state.marks, endOccId: occId }, laps: 0 };
    }

    case 'CLEAR_LOOP':
      // 只解除循环，index 原样保留 —— 随后即可从所在位置按整首谱继续翻
      return { ...state, marks: { startOccId: null, endOccId: null }, laps: 0 };

    case 'RESET_POSITION':
      return { ...state, index: 0, marks: { startOccId: null, endOccId: null }, laps: 0 };

    case 'LOAD':
      return {
        roundId: action.roundId,
        source: action.source,
        score: action.score,
        events: action.events,
        index: action.index ?? 0,
        marks: action.marks ?? { startOccId: null, endOccId: null },
        laps: 0,
      };

    default:
      return state;
  }
}

interface PersistedState {
  source: string;
  index: number;
  marks: LoopMarks;
  roundId: number;
}

/**
 * 读出最近一轮续练记录。
 * 兼容升级前的旧记录（没有 roundId 字段）：旧记录视为第 0 轮，后续操作照常保存。
 */
export function loadPersisted(): PersistedState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    if (typeof parsed.source !== 'string') return null;
    return {
      source: parsed.source,
      index: typeof parsed.index === 'number' ? parsed.index : 0,
      marks:
        parsed.marks && typeof parsed.marks === 'object'
          ? {
              startOccId: parsed.marks.startOccId ?? null,
              endOccId: parsed.marks.endOccId ?? null,
            }
          : { startOccId: null, endOccId: null },
      roundId: typeof parsed.roundId === 'number' && parsed.roundId > 0 ? parsed.roundId : 0,
    };
  } catch {
    return null;
  }
}

export function savePersisted(
  state: Pick<TurnerState, 'source' | 'index' | 'marks' | 'roundId'>,
): void {
  try {
    const payload: PersistedState = {
      source: state.source,
      index: state.index,
      marks: state.marks,
      roundId: state.roundId,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // 隐私模式 / 存储满时忽略，不影响使用
  }
}

export const STORAGE_EVENT = 'jianpu-turner-storage';

export interface StorageMessage {
  /** 写出该记录的一轮排练 id */
  roundId: number;
  /** 写出方的标签页标识，用于忽略本页自己发出的广播 */
  senderId?: string;
}

function isStorageMessage(value: unknown): value is StorageMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as StorageMessage).roundId === 'number'
  );
}

/**
 * 监听其它标签页写出的续练记录。
 * - 原生 'storage' 事件：同源 localStorage 被其它标签页写入时触发（本页不触发）。
 * - 自定义广播：兜底同源同文档场景，并带写出页当前轮次。
 */
export function subscribeRemoteSessions(
  localSessionId: string,
  onRemote: (message: StorageMessage) => void,
): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    try {
      const parsed = JSON.parse(e.newValue) as unknown;
      if (isStorageMessage(parsed)) onRemote({ roundId: parsed.roundId });
    } catch {
      // 写坏的记录直接忽略，本页状态不受影响
    }
  };
  const onBroadcast = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    // 忽略本页自己发出的广播
    if (isStorageMessage(detail) && detail.senderId !== localSessionId) {
      onRemote({ roundId: detail.roundId });
    }
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(STORAGE_EVENT, onBroadcast);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(STORAGE_EVENT, onBroadcast);
  };
}

/** 写出续练记录，并向同浏览器的其它标签页广播（含 storage 事件覆盖不到的场景）。 */
export function writeSession(
  state: Pick<TurnerState, 'source' | 'index' | 'marks' | 'roundId'>,
  sessionId: string,
): void {
  savePersisted(state);
  try {
    window.dispatchEvent(
      new CustomEvent<StorageMessage>(STORAGE_EVENT, {
        detail: { roundId: state.roundId, senderId: sessionId },
      }),
    );
  } catch {
    // CustomEvent 不可用时 storage 事件仍能覆盖跨标签页场景
  }
}
