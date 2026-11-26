import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import App from '../App';
import { examples } from '../score/examples';
import { STORAGE_KEY } from './turner';

const nested = examples[0]; // 嵌套反复示例曲，16 个位置
const twinkle = examples[1]; // 小星星，9 个位置

function readPersisted(): { source: string; index: number; roundId: number; marks: unknown } {
  return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null');
}

/** 在指定容器内按 testid 找元素 */
function inEl(el: HTMLElement, testId: string): HTMLElement {
  return within(el).getByTestId(testId);
}

function posOf(el: HTMLElement): string {
  return (inEl(el, 'position-label').textContent ?? '').replace(/\s+/g, ' ');
}

function titleOf(el: HTMLElement): string {
  return inEl(el, 'score-title').textContent ?? '';
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  // 等待可能残留的提示定时器退出，避免泄漏到下一个用例
  vi.useRealTimers();
});

describe('续练记录：换谱开新轮、旧轮次不得覆盖、刷新恢复', () => {
  it('任一标签页成功应用 JSON：从新谱第一页开始、清空循环、轮次 +1 并写出新记录', () => {
    render(<App />);
    expect(readPersisted().roundId).toBe(0);

    // 先在旧谱上翻页并设循环
    fireEvent.click(screen.getByTestId('btn-next'));
    fireEvent.click(screen.getByTestId('btn-next'));
    fireEvent.click(screen.getByTestId('btn-mark-start'));
    fireEvent.click(screen.getByTestId('btn-mark-end'));
    expect(screen.getByTestId('loop-range')).toBeInTheDocument();

    // 换成小星星
    fireEvent.click(screen.getByTestId('btn-open-json'));
    fireEvent.change(screen.getByTestId('json-editor'), { target: { value: twinkle.json } });
    fireEvent.click(screen.getByTestId('json-apply'));

    expect(screen.queryByTestId('json-dialog')).toBeNull();
    expect(screen.getByTestId('score-title')).toHaveTextContent('小星星');
    expect(screen.getByTestId('position-label')).toHaveTextContent(/1\s*\/\s*9/);
    expect(screen.queryByTestId('loop-range')).toBeNull();

    const saved = readPersisted();
    expect(saved.roundId).toBe(1);
    expect(saved.index).toBe(0);
    expect(saved.marks).toEqual({ startOccId: null, endOccId: null });
    expect(saved.source).toBe(twinkle.json);
  });

  it('旧轮次页面的翻页/设循环只在本页生效，不能覆盖新一轮续练记录', () => {
    // 甲页：旧谱
    const first = render(<App />);
    // 乙页：同一浏览器、同一份 localStorage
    const second = render(<App />);
    const tabA = first.container;
    const tabB = second.container;

    // 甲页换谱 -> 新一轮（轮次 1）
    fireEvent.click(inEl(tabA, 'btn-open-json'));
    fireEvent.change(inEl(tabA, 'json-editor'), { target: { value: twinkle.json } });
    fireEvent.click(inEl(tabA, 'json-apply'));
    expect(readPersisted().roundId).toBe(1);
    expect(readPersisted().source).toBe(twinkle.json);

    // 乙页仍显示旧谱（视图不被强制切换）
    expect(titleOf(tabB)).toContain('嵌套反复示例曲');
    expect(titleOf(tabA)).toContain('小星星');

    // 乙页在旧谱上翻页、设循环：本地生效
    fireEvent.click(inEl(tabB, 'btn-next'));
    fireEvent.click(inEl(tabB, 'btn-next'));
    fireEvent.click(inEl(tabB, 'btn-mark-start'));
    fireEvent.click(inEl(tabB, 'btn-mark-end'));
    expect(posOf(tabB)).toMatch(/3 \/ 16/);
    expect(inEl(tabB, 'loop-range')).toBeInTheDocument();

    // 续练记录仍是甲页那一轮：谱与轮次都没被旧页覆盖
    const saved = readPersisted();
    expect(saved.roundId).toBe(1);
    expect(saved.source).toBe(twinkle.json);
    expect(saved.index).toBe(0);
  });

  it('即使贴回完全相同的 JSON 也开新轮：先前那轮的页面同样不能覆盖续练记录', () => {
    const first = render(<App />);
    const second = render(<App />);
    const tabA = first.container;
    const tabB = second.container;

    // 甲页把同一份 JSON 再应用一次
    fireEvent.click(inEl(tabA, 'btn-open-json'));
    fireEvent.change(inEl(tabA, 'json-editor'), { target: { value: nested.json } });
    fireEvent.click(inEl(tabA, 'json-apply'));

    expect(readPersisted().roundId).toBe(1);
    expect(posOf(tabA)).toMatch(/1 \/ 16/);

    // 乙页停在旧的第 0 轮，翻页不应写出覆盖
    fireEvent.click(inEl(tabB, 'btn-next'));
    expect(posOf(tabB)).toMatch(/2 \/ 16/);
    const saved = readPersisted();
    expect(saved.roundId).toBe(1);
    expect(saved.index).toBe(0);
  });

  it('刷新 / 新开标签页：恢复最近一轮的谱、位置与循环，之后的操作可继续保存', () => {
    const view = render(<App />);
    // 换小星星，翻到第 3 页，设 #2..#3 循环
    fireEvent.click(screen.getByTestId('btn-open-json'));
    fireEvent.change(screen.getByTestId('json-editor'), { target: { value: twinkle.json } });
    fireEvent.click(screen.getByTestId('json-apply'));

    fireEvent.click(screen.getByTestId('btn-next'));
    fireEvent.click(screen.getByTestId('btn-mark-start')); // #2 首
    fireEvent.click(screen.getByTestId('btn-next'));
    fireEvent.click(screen.getByTestId('btn-mark-end')); // #3 尾
    expect(screen.getByTestId('position-label')).toHaveTextContent(/3\s*\/\s*9/);
    const before = readPersisted();
    expect(before.roundId).toBe(1);

    // 模拟刷新：卸载后重新挂载（localStorage 保持）
    view.unmount();
    render(<App />);
    expect(screen.getByTestId('score-title')).toHaveTextContent('小星星');
    expect(screen.getByTestId('position-label')).toHaveTextContent(/3\s*\/\s*9/);
    expect(screen.getByTestId('loop-range')).toBeInTheDocument();

    // 恢复后再翻页，续练记录继续更新；循环 #2..#3 在尾处下一页回绕到 #2（index 1）
    fireEvent.click(screen.getByTestId('btn-next'));
    const after = readPersisted();
    expect(after.roundId).toBe(1);
    expect(after.index).toBe(1);
    expect(after.marks).toEqual(before.marks);
  });

  it('换谱校验失败：提示错误，本页谱/位置/循环保留，续练记录也保留', () => {
    render(<App />);
    // 建立循环并翻到 #3
    fireEvent.click(screen.getByTestId('btn-mark-start'));
    fireEvent.click(screen.getByTestId('btn-next'));
    fireEvent.click(screen.getByTestId('btn-next'));
    fireEvent.click(screen.getByTestId('btn-mark-end'));
    const before = readPersisted();

    fireEvent.click(screen.getByTestId('btn-open-json'));
    fireEvent.change(screen.getByTestId('json-editor'), {
      target: { value: '{ 不是合法 JSON' },
    });
    fireEvent.click(screen.getByTestId('json-apply'));

    expect(screen.getByTestId('json-error')).toBeInTheDocument();
    expect(screen.getByTestId('score-title')).toHaveTextContent('嵌套反复示例曲');
    expect(screen.getByTestId('position-label')).toHaveTextContent(/3\s*\/\s*16/);
    expect(screen.getByTestId('loop-range')).toBeInTheDocument();
    expect(readPersisted()).toEqual(before);
  });

  it('升级兼容：旧版本（无 roundId）浏览器记录可直接续练，后续操作正常保存', () => {
    // 写入升级前格式的记录
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        source: twinkle.json,
        index: 2,
        marks: { startOccId: null, endOccId: null },
      }),
    );

    render(<App />);
    expect(screen.getByTestId('score-title')).toHaveTextContent('小星星');
    expect(screen.getByTestId('position-label')).toHaveTextContent(/3\s*\/\s*9/);

    // 旧记录按第 0 轮处理；翻页后以新格式（含 roundId）继续保存
    fireEvent.click(screen.getByTestId('btn-next'));
    const saved = readPersisted();
    expect(saved.roundId).toBe(0);
    expect(saved.index).toBe(3);
    expect(saved.source).toBe(twinkle.json);

    // 之后换谱仍能正常开启第 1 轮
    fireEvent.click(screen.getByTestId('btn-open-json'));
    fireEvent.change(screen.getByTestId('json-editor'), { target: { value: nested.json } });
    fireEvent.click(screen.getByTestId('json-apply'));
    expect(readPersisted().roundId).toBe(1);
  });
});
