import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard';

function installClipboard(writeText: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
}

function Harness() {
  const { copied, copy, reset } = useCopyToClipboard();
  const [result, setResult] = useState<'idle' | 'success' | 'failure'>('idle');

  return (
    <div>
      <span>{copied ? '已复制' : '未复制'}</span>
      <span>{result === 'idle' ? '未调用' : result === 'success' ? '成功' : '失败'}</span>
      <button type="button" onClick={() => void copy('hello').then((ok) => setResult(ok ? 'success' : 'failure'))}>
        复制
      </button>
      <button type="button" onClick={reset}>
        重置
      </button>
    </div>
  );
}

describe('useCopyToClipboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns true and marks copied after a successful write', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    installClipboard(writeText);

    render(<Harness />);
    await user.click(screen.getByRole('button', { name: '复制' }));

    expect(await screen.findByText('成功')).toBeInTheDocument();
    expect(screen.getByText('已复制')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith('hello');
  });

  it('returns false and stays uncopied when the write rejects', async () => {
    const user = userEvent.setup();
    installClipboard(vi.fn().mockRejectedValue(new Error('denied')));

    render(<Harness />);
    await user.click(screen.getByRole('button', { name: '复制' }));

    expect(await screen.findByText('失败')).toBeInTheDocument();
    expect(screen.getByText('未复制')).toBeInTheDocument();
  });

  it('returns false when the clipboard API is unavailable', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });

    render(<Harness />);
    await user.click(screen.getByRole('button', { name: '复制' }));

    expect(await screen.findByText('失败')).toBeInTheDocument();
    expect(screen.getByText('未复制')).toBeInTheDocument();
  });

  it('clears the copied flag on reset', async () => {
    const user = userEvent.setup();
    installClipboard(vi.fn().mockResolvedValue(undefined));

    render(<Harness />);
    await user.click(screen.getByRole('button', { name: '复制' }));
    expect(await screen.findByText('已复制')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '重置' }));
    expect(screen.getByText('未复制')).toBeInTheDocument();
  });
});
