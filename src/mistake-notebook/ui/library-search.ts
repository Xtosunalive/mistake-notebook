export function bindLibrarySearch(bar: HTMLElement, change: (value: string) => void): (value: string) => void {
  const input = bar.querySelector<HTMLInputElement>("[data-lib-query]")!;
  const toggle = bar.querySelector<HTMLButtonElement>("[data-search-toggle]")!;
  const clear = bar.querySelector<HTMLButtonElement>("[data-search-clear]")!;
  const setOpen = (open: boolean) => {
    bar.classList.toggle("search-open", open);
    toggle.setAttribute("aria-expanded", String(open));
  };
  toggle.onclick = () => {
    setOpen(true);
    input.focus();
  };
  clear.onclick = () => {
    change("");
    setOpen(false);
    toggle.focus();
  };
  input.oninput = event => {
    if (!(event as InputEvent).isComposing) change(input.value);
  };
  input.addEventListener("compositionend", () => change(input.value));
  input.onkeydown = event => {
    if (event.isComposing || (event.key !== "Escape" && event.key !== "Enter")) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") clear.click();
    else input.blur();
  };
  input.onblur = event => {
    if (!input.value && event.relatedTarget !== clear) setOpen(false);
  };
  clear.onblur = event => {
    if (!input.value && event.relatedTarget !== input) setOpen(false);
  };
  return value => {
    if (input.value !== value) input.value = value;
    setOpen(Boolean(value) || input === input.ownerDocument.activeElement);
  };
}
