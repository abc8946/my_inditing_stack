import { chromium } from "playwright-core";

const base = process.env.INPUT_STACK_DEV_URL ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const context = await browser.newContext({
  viewport: { width: 1400, height: 500 },
  permissions: ["clipboard-read", "clipboard-write"],
});
const page = await context.newPage();

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const state = () =>
  page.evaluate(() => {
    const r = window.__stateFormalDev.runtime;
    return {
      text: r.text,
      cursor: r.cursor,
      anchor: r.selectionAnchor,
      mode: r.mode,
      error: r.settings.errorMode,
      editMode: r.settings.editMode,
      deletion: r.settings.backspaceSuite,
      follows: r.settings.deletionFollowsMovement,
      protect: r.settings.protectCount,
      fence: r.activeFence?.lifecycle ?? null,
      overwrite: r.getWindowInfo()?.overwriteStarted ?? null,
      oldDraft: r.getWindowInfo()?.oldDraftRanges ?? null,
      lastError: window.__stateFormalDev.lastError,
    };
  });
const fresh = async () => {
  await page.goto(`${base}/formal.html?ui=v12`, { waitUntil: "networkidle" });
  await page.locator(".editor-content").click();
};
const press = async (key) => {
  await page.keyboard.press(key);
  await page.waitForTimeout(80);
};
const type = async (text) => {
  await page.keyboard.type(text);
  await page.waitForTimeout(120);
};
const expect = async (check, message) => assert(check(await state()), message);

try {
  // Defaults: protection off, deletion linked to movement, no legacy invert button.
  await fresh();
  let s = await state();
  assert(s.protect === 0 && s.follows && s.editMode === "character" && s.deletion === "character", "linked character defaults");
  assert((await page.locator('[data-action="toggle-backspace-inverted"]').count()) === 0, "legacy invert button must be gone");
  assert((await page.locator('[data-action="cycle-backspace"]').innerText()).includes("跟随·字符"), "default link label");

  // Ctrl is momentary inverse; F2 moves both units while linked.
  await type("hello world");
  await press("Control+Backspace");
  await expect((x) => x.text === "hello ", "Ctrl+Backspace inverses char base to token");
  await press("F2");
  s = await state();
  assert(s.editMode === "token" && s.deletion === "token-boundary" && s.follows, "F2 mirrors deletion");
  await expect((x) => x.text === "hello ", "F2 must not alter text");
  await press("F2");
  await type("world");
  // Pinning deletion char while moving token is independent.
  await page.evaluate(() => window.__stateFormalDev.client.send({ type: "set-backspace-suite", suite: "character" }));
  await page.waitForTimeout(100);
  s = await state();
  assert(s.editMode === "character" && s.deletion === "character" && !s.follows, "manual pin");
  await press("F2");
  s = await state();
  assert(s.editMode === "token" && s.deletion === "character" && !s.follows, "pinned deletion survives F2");
  await press("Control+Backspace");
  await expect((x) => x.text === "hello ", "Ctrl+Backspace inverses pinned char to token");

  // H3 right overflow wraps for both ordinary and Ctrl-modified movement.
  await fresh();
  await type("alpha ");
  await press("F3");
  await type("beta");
  await expect((x) => x.fence === "open" && x.cursor === 10, "H2 opened at tail");
  await press("ArrowRight");
  await expect((x) => x.cursor === 10, "H2 right edge does not wrap");
  await press("Space");
  s = await state();
  assert(s.fence === "window" && s.cursor === 10, "H3 entry");
  await press("ArrowRight");
  await expect((x) => x.cursor === 6 && x.fence === "window", "H3 plain Right wraps to window start");
  await press("F2");
  await press("ArrowRight");
  await expect((x) => x.cursor === 10 && x.mode === "T", "token Right moves to the window end");
  await press("Control+ArrowRight");
  await expect((x) => x.cursor === 6 && x.fence === "window", "H3 Ctrl+Right at end also wraps");
  await press("ArrowRight");
  await expect((x) => x.cursor === 10 && x.fence === "window", "inside window token Right moves normally");

  // H3 Ctrl deletion and Alt neighbor deletion are inherited, not overwrite.
  await fresh();
  await type("hello world");
  await press("F3");
  await type("abc");
  await press("Space");
  await press("Control+Backspace");
  s = await state();
  assert(s.fence === "window" && s.overwrite === false, "Ctrl+Backspace in H3 is not overwrite");
  assert(s.text === "hello " && s.cursor === 6, "H3 inverse token deletion");
  await press("Alt+Backspace");
  await expect((x) => x.text === "hell ", "Alt+Backspace neighbor deletion inherits H3");

  // Shift+Backspace overwrite only H3 collapsed; replacement settles with Space.
  await fresh();
  await type("hello");
  await press("F3");
  await type("world");
  await press("Space");
  await press("Shift+Backspace");
  s = await state();
  assert(s.text === "helloworld" && s.cursor === 5 && s.overwrite === true, "Shift+Backspace marks left old draft");
  assert(s.oldDraft.length === 1 && s.oldDraft[0].start === 5 && s.oldDraft[0].end === 10, "left old draft range");
  await type("WORLD");
  await press("Space");
  await expect((x) => x.text === "helloWORLD" && x.fence === null && x.overwrite === null, "left overwrite settles");

  // Shift+Delete right overwrite from wrapped window start.
  await fresh();
  await type("hello");
  await press("F3");
  await type("xyz");
  await press("Space");
  await press("ArrowRight");
  await press("Shift+Delete");
  s = await state();
  assert(s.cursor === 5 && s.overwrite === true && s.oldDraft[0].start === 5 && s.oldDraft[0].end === 8, "Shift+Delete marks right old draft");
  await type("Q");
  await press("Space");
  await expect((x) => x.text === "helloQ", "right overwrite settles and drops unconsumed old draft");

  // Outside H3, collapsed Shift+Backspace is native alias of Delete Left; Shift+Delete is a no-op.
  await fresh();
  await type("abc");
  await press("Shift+Backspace");
  await expect((x) => x.text === "ab" && x.fence === null, "normal collapsed Shift+Backspace inherits deleteLeft");
  await press("Shift+Delete");
  await expect((x) => x.text === "ab", "normal collapsed Shift+Delete no-op");
  await press("F3");
  await type("xy");
  await press("Shift+Delete");
  await expect((x) => x.text === "abxy" && x.fence === "open", "H2 collapsed Shift+Delete no-op");
  await press("Shift+Backspace");
  await expect((x) => x.text === "abx" && x.fence === "open", "H2 collapsed Shift+Backspace ordinary delete");

  // A nonempty selection always inherits native delete/cut, including H3.
  await fresh();
  await type("hello world");
  for (let i = 0; i < 5; i += 1) await press("Shift+ArrowLeft");
  await press("Shift+Delete");
  s = await state();
  assert(s.text === "hello" && s.cursor === 5 && s.anchor === null, "Shift+Delete selection natively cuts");
  assert((await page.evaluate(() => navigator.clipboard.readText())) === "world", "native cut copied the selection");
  await fresh();
  await type("ab");
  await press("F3");
  await type("cdef");
  await press("Space");
  for (let i = 0; i < 2; i += 1) await press("Shift+ArrowLeft");
  await press("Shift+Backspace");
  s = await state();
  assert(s.text === "abcd" && s.overwrite === false && s.fence === "window", "H3 selection Shift+Backspace deletes selection, does not overwrite");
  for (let i = 0; i < 2; i += 1) await press("Shift+ArrowLeft");
  await press("Shift+Delete");
  s = await state();
  assert(s.text === "ab" && s.overwrite === false, "H3 selection Shift+Delete cuts selection, does not overwrite");
  assert((await page.evaluate(() => navigator.clipboard.readText())) === "cd", "H3 native cut copied selection");

  // Grab is inherited in H2/H3; H2 empties silently; H3 stays.
  await fresh();
  await type("hello ");
  await press("F3");
  await type("ab");
  await press("ArrowLeft");
  await press("Control+Shift+ArrowLeft");
  s = await state();
  assert(s.text === "helloab " && s.fence === "open" && s.cursor === 6, "H2 grab/swap with preserved fence");
  await press("Control+Z");
  await expect((x) => x.text === "hello ab" && x.cursor === 7 && x.fence === "open", "grab undo restores H2");
  await press("Space");
  await press("Control+Shift+ArrowLeft");
  s = await state();
  assert(s.text === "helloab " && s.fence === "window" && s.cursor === 6, "H3 grab/swap with preserved window");
  await press("Control+Z");
  await expect((x) => x.text === "hello ab" && x.fence === "window", "undo restores H3 after grab");

  await fresh();
  await type("hello");
  await press("F3");
  await type("ab");
  await press("Backspace");
  await press("Backspace");
  s = await state();
  assert(s.text === "hello" && s.fence === null && s.error === "high", "emptying H2 returns to high standby");
  assert(s.overwrite === null && s.lastError === null, "no stale old-draft state or page command error");
  await fresh();
  await type("hello");
  await press("F3");
  await type("xy");
  await press("Space");
  await press("Backspace");
  await press("Backspace");
  s = await state();
  assert(s.text === "hello" && s.fence === "window" && s.error === "high", "emptying H3 does not auto-close");

  console.log("V12 keymap E2E passed: linked deletion, Ctrl inversion, H2/H3 inheritance, Shift overwrite/cut, grab, wrap");
} finally {
  await browser.close();
}
