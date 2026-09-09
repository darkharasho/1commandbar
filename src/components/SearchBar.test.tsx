import { render, screen, act, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import SearchBar from "./SearchBar";

describe("SearchBar", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it("debounces onQueryChange", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onChange = vi.fn();
    render(<SearchBar onQueryChange={onChange} onOpenSettings={() => {}} />);
    const input = screen.getByPlaceholderText("Search 1Password…");
    await user.type(input, "git");
    expect(onChange).not.toHaveBeenCalledWith("git");
    act(() => { vi.advanceTimersByTime(35); });
    expect(onChange).toHaveBeenLastCalledWith("git");
  });

  describe("type-to-focus", () => {
    // After 1Password steals focus, the window can come back with the input
    // unfocused. Typing any printable character should recover focus and not
    // drop the keystroke.
    function renderAndBlur(props: Partial<ComponentProps<typeof SearchBar>> = {}) {
      render(<SearchBar onQueryChange={() => {}} onOpenSettings={() => {}} {...props} />);
      const input = screen.getByPlaceholderText("Search 1Password…") as HTMLInputElement;
      act(() => { input.blur(); });
      expect(document.activeElement).not.toBe(input);
      return input;
    }

    it("focuses the input and keeps the character when a printable key is typed", () => {
      const input = renderAndBlur();
      act(() => { fireEvent.keyDown(document.body, { key: "g" }); });
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("g");
    });

    it("focuses the input and deletes a character on Backspace", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<SearchBar onQueryChange={() => {}} onOpenSettings={() => {}} />);
      const input = screen.getByPlaceholderText("Search 1Password…") as HTMLInputElement;
      await user.type(input, "git");
      act(() => { input.blur(); });
      act(() => { fireEvent.keyDown(document.body, { key: "Backspace" }); });
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("gi");
    });

    it("ignores modifier combos so app shortcuts still work", () => {
      const input = renderAndBlur();
      act(() => { fireEvent.keyDown(document.body, { key: "t", ctrlKey: true }); });
      expect(document.activeElement).not.toBe(input);
      expect(input.value).toBe("");
    });

    it("ignores non-printable keys like ArrowDown and Escape", () => {
      const input = renderAndBlur();
      act(() => { fireEvent.keyDown(document.body, { key: "ArrowDown" }); });
      act(() => { fireEvent.keyDown(document.body, { key: "Escape" }); });
      expect(document.activeElement).not.toBe(input);
      expect(input.value).toBe("");
    });

    it("does nothing when captureTyping is false (detail view is open)", () => {
      const input = renderAndBlur({ captureTyping: false });
      act(() => { fireEvent.keyDown(document.body, { key: "g" }); });
      expect(document.activeElement).not.toBe(input);
      expect(input.value).toBe("");
    });

    it("does not double-insert when the input already has focus", async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<SearchBar onQueryChange={() => {}} onOpenSettings={() => {}} />);
      const input = screen.getByPlaceholderText("Search 1Password…") as HTMLInputElement;
      act(() => { input.focus(); });
      await user.type(input, "a");
      expect(input.value).toBe("a");
    });
  });
});
