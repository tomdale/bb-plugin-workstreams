// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn() }),
);
vi.mock("sonner", () => ({ toast }));

import {
  cancelSubmitHold,
  setSubmitHoldUndoHandler,
  startSubmitHold,
} from "../../../src/app/kits/cards/index.ts";
import { clearAllSubmitHolds } from "../../../src/app/kits/cards/submitHold.ts";

type ToastOptions = {
  id: string;
  duration: number;
  description?: string;
  action: { label: string; onClick: () => void };
  onDismiss?: () => void;
};

afterEach(() => {
  clearAllSubmitHolds();
  toast.mockClear();
  toast.dismiss.mockClear();
  toast.error.mockClear();
  vi.useRealTimers();
});

describe("submitHold", () => {
  it("counts down in one toast and commits when the timer reaches zero", () => {
    vi.useFakeTimers();
    const commit = vi.fn();

    startSubmitHold({
      key: "pr-review:s1",
      seconds: 3,
      formatMessage: (s) => `Submitting review in ${s}s`,
      description: "Post 1 comment on acme/app#7",
      commit,
    });

    expect(toast).toHaveBeenCalledTimes(1);
    const [firstMessage, firstOpts] = toast.mock.calls[0] as [
      string,
      ToastOptions,
    ];
    expect(firstMessage).toBe("Submitting review in 3s");
    expect(firstOpts.id).toBe("ws-submit-hold:pr-review:s1");
    expect(firstOpts.duration).toBe(Infinity);
    expect(firstOpts.description).toBe("Post 1 comment on acme/app#7");
    expect(firstOpts.action.label).toBe("Undo");

    vi.advanceTimersByTime(1000);
    expect(toast).toHaveBeenCalledTimes(2);
    expect(toast.mock.calls[1]![0]).toBe("Submitting review in 2s");
    expect((toast.mock.calls[1]![1] as ToastOptions).id).toBe(firstOpts.id);
    expect(commit).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(toast).toHaveBeenCalledTimes(3);
    expect(toast.mock.calls[2]![0]).toBe("Submitting review in 1s");
    expect(commit).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(toast.dismiss).toHaveBeenCalledWith("ws-submit-hold:pr-review:s1");
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("cancels commit and invokes the mounted undo handler when Undo is clicked in the toast", () => {
    vi.useFakeTimers();
    const commit = vi.fn();
    const reopen = vi.fn();
    setSubmitHoldUndoHandler("pr-review:s1", reopen);

    startSubmitHold({
      key: "pr-review:s1",
      seconds: 5,
      formatMessage: (s) => `Submitting review in ${s}s`,
      cancelledMessage: "Review submission cancelled",
      commit,
    });

    const [, opts] = toast.mock.calls[0] as [string, ToastOptions];
    opts.action.onClick();

    expect(reopen).toHaveBeenCalledTimes(1);
    expect(toast.dismiss).toHaveBeenCalledWith("ws-submit-hold:pr-review:s1");
    expect(toast).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(6000);
    expect(commit).not.toHaveBeenCalled();
  });

  it("shows the cancelled toast when Undo is clicked after the form has unmounted", () => {
    vi.useFakeTimers();
    const commit = vi.fn();
    setSubmitHoldUndoHandler("pr-review:s1", vi.fn());

    startSubmitHold({
      key: "pr-review:s1",
      seconds: 5,
      formatMessage: (s) => `Submitting review in ${s}s`,
      cancelledMessage: "Review submission cancelled",
      commit,
    });

    // Simulate switching away from the thread so the form unmounts.
    setSubmitHoldUndoHandler("pr-review:s1", null);

    const [, opts] = toast.mock.calls[0] as [string, ToastOptions];
    opts.action.onClick();

    expect(toast.dismiss).toHaveBeenCalledWith("ws-submit-hold:pr-review:s1");
    expect(toast).toHaveBeenLastCalledWith("Review submission cancelled");

    vi.advanceTimersByTime(6000);
    expect(commit).not.toHaveBeenCalled();
  });

  it("does not re-show the toast on later ticks after manual dismissal, and still commits", () => {
    vi.useFakeTimers();
    const commit = vi.fn();

    startSubmitHold({
      key: "pr-review:s1",
      seconds: 3,
      formatMessage: (s) => `Submitting review in ${s}s`,
      commit,
    });

    const [, opts] = toast.mock.calls[0] as [string, ToastOptions];
    opts.onDismiss?.();

    vi.advanceTimersByTime(2000);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(commit).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("cancelSubmitHold stops the timer and dismisses the toast without reopening", () => {
    vi.useFakeTimers();
    const commit = vi.fn();
    const reopen = vi.fn();
    setSubmitHoldUndoHandler("pr-review:s1", reopen);

    startSubmitHold({
      key: "pr-review:s1",
      seconds: 5,
      formatMessage: (s) => `Submitting review in ${s}s`,
      commit,
    });

    expect(cancelSubmitHold("pr-review:s1")).toBe(true);
    expect(toast.dismiss).toHaveBeenCalledWith("ws-submit-hold:pr-review:s1");
    expect(reopen).not.toHaveBeenCalled();

    vi.advanceTimersByTime(6000);
    expect(commit).not.toHaveBeenCalled();
  });
});
