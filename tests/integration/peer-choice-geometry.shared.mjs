import assert from "node:assert/strict";

export async function assertPeerChoices(group, count) {
  const geometry = await group.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    return {
      available: Math.round(bounds.width),
      buttons: Array.from(el.querySelectorAll(":scope > button"), button => {
        const { width, height, top, left, right } = button.getBoundingClientRect();
        return { width, height, top, fits: button.scrollWidth <= button.clientWidth + 1
          && button.scrollHeight <= button.clientHeight + 1 && left >= bounds.left - 1 && right <= bounds.right + 1 };
      }),
    };
  });
  const { buttons } = geometry;
  assert.equal(buttons.length, count);
  const rows = new Map();
  for (const b of buttons) {
    assert.ok(b.fits && b.width > 0 && b.height >= 30, JSON.stringify(geometry));
    assert.ok(Math.abs(b.width - buttons[0].width) <= 1 && Math.abs(b.height - buttons[0].height) <= 1,
      `unequal peer controls: ${JSON.stringify(geometry)}`);
    const row = Math.round(b.top);
    rows.set(row, (rows.get(row) ?? 0) + 1);
  }
  assert.equal(new Set(rows.values()).size, 1, `unbalanced rows: ${[...rows.values()]}`);
  return [...rows.values()];
}
