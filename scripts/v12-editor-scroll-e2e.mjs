import { chromium } from "playwright-core";

const base = process.env.INPUT_STACK_DEV_URL ?? "http://127.0.0.1:5173";
const edgePath = process.env.EDGE_PATH;
const browser = await chromium.launch(
  edgePath ? { executablePath: edgePath, headless: true } : { channel: "msedge", headless: true },
);
const page = await browser.newPage({ viewport: { width: 1400, height: 360 }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

const metrics = () =>
  page.evaluate(() => {
    const runtime = window.__stateFormalDev?.runtime;
    const viewport = document.querySelector(".editor-viewport");
    const stage = document.querySelector(".editor-stage");
    const content = document.querySelector(".editor-content");
    const selection = document.getSelection();
    const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    const caret = range?.getBoundingClientRect();
    const viewportRect = viewport?.getBoundingClientRect();
    const contentRect = content?.getBoundingClientRect();
    if (!runtime || !viewport || !stage || !content || !caret || !viewportRect || !contentRect) {
      return null;
    }
    const scale = viewportRect.width / viewport.clientWidth;
    const caretRight = (caret.right - viewportRect.left) / scale;
    return {
      textLength: runtime.text.length,
      cursor: runtime.cursor,
      selectionAnchor: runtime.selectionAnchor,
      scrollLeft: viewport.scrollLeft,
      scrollWidth: viewport.scrollWidth,
      clientWidth: viewport.clientWidth,
      viewportWidth: viewportRect.width / scale,
      stageInlineWidth: Number.parseFloat(stage.style.width) || 0,
      stageWidth: stage.getBoundingClientRect().width / scale,
      contentRight: (contentRect.right - viewportRect.left) / scale,
      caretRight,
      rightGap: (viewportRect.right - caret.right) / scale,
      leftPadding: Number.parseFloat(getComputedStyle(content).paddingLeft),
      overflowX: getComputedStyle(viewport).overflowX,
    };
  });

async function send(command) {
  await page.evaluate((value) => window.__stateFormalDev?.client.send(value), command);
}

async function waitForTextLength(length, label) {
  await page.waitForFunction(
    (expected) => window.__stateFormalDev?.runtime.text.length === expected,
    length,
    { timeout: 4000 },
  ).catch(() => {
    throw new Error(`${label}: expected text length ${length}`);
  });
  await page.waitForTimeout(90);
}

function near(actual, expected, tolerance, label) {
  assert(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected}, got ${actual} (tolerance ${tolerance})`,
  );
}

try {
  await page.goto(`${base}/formal.html?ui=v12`, { waitUntil: "networkidle" });
  await page.locator(".editor-content").click();
  await send({ type: "insert-text", text: "汉" });
  await waitForTextLength(1, "measure glyph");
  const first = await metrics();
  assert(first, "editor metrics unavailable after first glyph");
  assert(first.scrollLeft === 0, `short text must not scroll: ${JSON.stringify(first)}`);
  const firstGlyphWidth = first.caretRight - first.leftPadding;
  const glyphIncrement = firstGlyphWidth;
  assert(firstGlyphWidth > 10 && firstGlyphWidth < 40, `unexpected glyph width ${firstGlyphWidth}`);

  // Just below the 95% threshold: no scrolling, and naturally more than 5% free.
  const belowCount = Math.max(
    2,
    Math.floor(1 + (first.viewportWidth * 0.9 - first.caretRight) / glyphIncrement),
  );
  await send({ type: "clear-frame" });
  await waitForTextLength(0, "clear measured glyph");
  await send({ type: "insert-text", text: "汉".repeat(belowCount) });
  await waitForTextLength(belowCount, "text below threshold");
  const below = await metrics();
  assert(below && below.scrollLeft === 0, `below 95% must not scroll: ${JSON.stringify(below)}`);
  assert(
    below.caretRight < below.viewportWidth * 0.95,
    `below-threshold caret ${below.caretRight} should be left of ${below.viewportWidth * 0.95}`,
  );
  assert(
    below.rightGap > below.viewportWidth * 0.05 + 2,
    `below-threshold text should have more than 5% right space: ${JSON.stringify(below)}`,
  );
  near(below.stageInlineWidth, below.clientWidth, 1, "stage width when content fits");

  // Cross 95%: scrolling starts and the caret is pinned at 95%, leaving 5% to its right.
  const measuredIncrement = (below.caretRight - first.caretRight) / (belowCount - 1);
  const aboveCount =
    belowCount +
    Math.max(1, Math.ceil((below.viewportWidth * 0.966 - below.caretRight) / measuredIncrement));
  await send({ type: "insert-text", text: "汉".repeat(aboveCount - belowCount) });
  await waitForTextLength(aboveCount, "text above threshold");
  const above = await metrics();
  assert(above && above.scrollLeft > 0, `above 95% should scroll: ${JSON.stringify(above)}`);
  near(above.caretRight, above.viewportWidth * 0.95, 1.5, "caret boundary after crossing 95%");
  assert(
    above.rightGap >= above.viewportWidth * 0.05 - 1.5,
    `right gutter must be at least 5%: ${JSON.stringify(above)}`,
  );
  near(
    above.scrollLeft,
    above.scrollWidth - above.clientWidth,
    1.5,
    "tail should be at maximum scroll with its trailing gutter",
  );

  // Continue typing: scroll advances instead of clipping the caret at the edge.
  const scrollBeforeTyping = above.scrollLeft;
  await send({ type: "insert-text", text: "汉".repeat(6) });
  await waitForTextLength(aboveCount + 6, "text after more typing");
  const grown = await metrics();
  assert(grown && grown.scrollLeft > scrollBeforeTyping, "typing at the tail should advance scrollLeft");
  near(grown.caretRight, grown.viewportWidth * 0.95, 1.5, "caret stays at 95% while typing");
  assert(grown.rightGap >= grown.viewportWidth * 0.05 - 1.5, "5% gutter is preserved while typing");

  // Backspace at the tail: scroll retreats with the content and still keeps the gutter.
  await send({ type: "clear-frame" });
  await waitForTextLength(0, "clear before backspace test");
  await send({ type: "insert-text", text: "汉".repeat(aboveCount + 6) });
  await waitForTextLength(aboveCount + 6, "long text before backspace");
  const beforeDelete = await metrics();
  for (let index = 0; index < 6; index += 1) {
    await send({ type: "delete-backward" });
  }
  await waitForTextLength(aboveCount, "text after deleting tail");
  const shrunk = await metrics();
  assert(shrunk && shrunk.scrollLeft < beforeDelete.scrollLeft, "backspace at tail should reduce scrollLeft");
  assert(shrunk.scrollLeft > 0, "still-long text remains scrolled");
  near(shrunk.caretRight, shrunk.viewportWidth * 0.95, 1.5, "caret remains at 95% after backspace");
  assert(shrunk.rightGap >= shrunk.viewportWidth * 0.05 - 1.5, "5% gutter is preserved after backspace");

  // Move left inside the long text: do not yank the viewport; the caret stays visible.
  for (let index = 0; index < 8; index += 1) {
    await send({ type: "move", direction: -1, extend: false });
  }
  await page.waitForTimeout(160);
  const movedLeft = await metrics();
  assert(movedLeft.cursor < shrunk.cursor, "ArrowLeft should move the caret left");
  near(movedLeft.scrollLeft, shrunk.scrollLeft, 1.5, "moving left keeps scroll until the left boundary");
  assert(
    movedLeft.caretRight < shrunk.caretRight - 1 &&
      movedLeft.caretRight > movedLeft.leftPadding,
    `moved caret should be visible inside the viewport: ${JSON.stringify({ movedLeft, shrunk })}`,
  );
  assert(movedLeft.rightGap > movedLeft.viewportWidth * 0.05, "caret moved left has at least 5% right space");

  // Move to the beginning: scroll retreats until the start is fully visible again.
  for (let index = 0; index < aboveCount + 6; index += 1) {
    await send({ type: "move", direction: -1, extend: false });
  }
  await page.waitForTimeout(200);
  const atStart = await metrics();
  assert(atStart.cursor === 0, `caret should reach offset 0, got ${atStart.cursor}`);
  near(atStart.scrollLeft, 0, 1, "scrollLeft returns to zero at document start");
  near(atStart.caretRight, atStart.leftPadding, 1.5, "start caret sits at the left padding");

  // Resize while at the scrolled tail: 5% is recalculated from the new capacity.
  await send({ type: "clear-frame" });
  await waitForTextLength(0, "clear before resize test");
  await send({ type: "insert-text", text: "汉".repeat(aboveCount + 20) });
  await waitForTextLength(aboveCount + 20, "long tail before resize");
  const beforeResize = await metrics();
  near(beforeResize.caretRight, beforeResize.viewportWidth * 0.95, 1.5, "tail before resize");
  await page.setViewportSize({ width: 1160, height: 360 });
  await page.waitForTimeout(350);
  const resized = await metrics();
  assert(resized && resized.viewportWidth < beforeResize.viewportWidth, "viewport should shrink");
  near(resized.caretRight, resized.viewportWidth * 0.95, 1.5, "caret boundary after resize");
  assert(resized.rightGap >= resized.viewportWidth * 0.05 - 1.5, "5% gutter after resize");

  // The floating inline hint is positioned relative to the visible viewport,
  // not to the unscrolled document, so it still points at its scrolled match.
  await send({ type: "insert-text", text: "张三他" });
  await page.waitForTimeout(350);
  const hintGeometry = await page.evaluate(() => {
    const hint = document.querySelector(".v12-inline-hint-float");
    const viewport = document.querySelector(".editor-viewport");
    if (!hint || hint.hidden || !viewport) return null;
    const hintRect = hint.getBoundingClientRect();
    const viewportRect = viewport.getBoundingClientRect();
    return {
      scrollLeft: viewport.scrollLeft,
      hintLeft: hintRect.left,
      hintRight: hintRect.right,
      hintCenter: hintRect.left + hintRect.width / 2,
      viewportLeft: viewportRect.left,
      viewportRight: viewportRect.right,
      viewportWidth: viewportRect.width,
    };
  });
  assert(hintGeometry, "floating inline hint should be visible for the scrolled anchor");
  assert(hintGeometry.scrollLeft > 0, "inline hint check should happen in horizontally scrolled state");
  assert(
    hintGeometry.hintLeft >= hintGeometry.viewportLeft - 1 &&
      hintGeometry.hintRight <= hintGeometry.viewportRight + 1,
    `inline hint should stay inside the viewport: ${JSON.stringify(hintGeometry)}`,
  );
  assert(
    hintGeometry.hintCenter > hintGeometry.viewportLeft + hintGeometry.viewportWidth * 0.75,
    `inline hint should remain near its right-side match after scrolling: ${JSON.stringify(hintGeometry)}`,
  );
  assert(errors.length === 0, `page errors: ${errors.join(" | ")}`);
  console.log(
    "V12 editor scroll passed:",
    JSON.stringify({
      below: { scrollLeft: below.scrollLeft, caretRight: below.caretRight, gap: below.rightGap },
      above: { scrollLeft: above.scrollLeft, caretRight: above.caretRight, gap: above.rightGap },
      shrunk: { scrollLeft: shrunk.scrollLeft, caretRight: shrunk.caretRight, gap: shrunk.rightGap },
      movedLeft: { scrollLeft: movedLeft.scrollLeft, caretRight: movedLeft.caretRight },
      resized: { viewportWidth: resized.viewportWidth, caretRight: resized.caretRight, gap: resized.rightGap },
      hint: hintGeometry,
    }),
  );
} finally {
  await browser.close();
}
