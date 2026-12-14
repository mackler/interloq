# Review of the web page (plan step 4.7, 26 Sep 2026)

The page (`web/src/`) checked against Jakob Nielsen's ten usability heuristics and against Material Design 3,
as CLAUDE.md's section "User interface" requires. "Changed" names what this review changed; each change has a test.

## Nielsen's heuristics

| Heuristic | Where the page satisfies it | Changed in this review |
|---|---|---|
| 1. Visibility of system status | Timeline rail with the whole run as far as it is known (issue #6): every phase done, active, stopped, ahead or not reached, a step its phase ended without as not needed, the rounds per review loop, and the plan's stages and steps under the Implementation that carries it out, with the step being worked on marked only while an execution call runs; an indeterminate progress indicator while an agent works, with the measured time of the current call beside it (issue #42); the dashboard's status line (issue #22) with what is happening now: the current agent call and its last tool use, or Interloq's latest line; the connection chip in the app bar ("connected", "reconnecting…"); a notice when a queued action was discarded. Issue #50: the indicator is on the step that runs, its mark replaced by an indeterminate circular indicator with the current call's time beside the step, and the phase carries the linear indicator only while none of its steps runs; each phase shows how long it took, or has run. Issue #53: at most one plan step is current, the one the latest report started; a step left open reads as unfinished. Issue #54: an ended Implementation keeps the steps it acted on. Issue #51: the clarification and its follow-ups are one step | — |
| 2. Match between the system and the real world | Two chat panels like a messaging app, with the authors named (Interloq, You, Codex, Claude Code); the agents' Markdown rendered | Prompts were shown with the terminal's key conventions ("Enter = none, q = quit >"), which do not exist in the page; they are now stated in the page's words (`pagePromptText` in `src/prompts.ts`), and the buttons carry the choices. That removal was incomplete (finding 8 of `docs/gui-review.md`): the interview's opening still taught the terminal's `"""` convention, which the page does not implement. The opening is now the event `ClarificationOpened`, which the terminal renders with `"""` and the page with Shift+Enter (`clarificationHelp` in `src/prompts.ts`) |
| 3. User control and freedom | Stop task at any time (like Ctrl+C); Quit at every prompt, as in the terminal; the chat does not scroll away from a user who has scrolled up (a "new messages" chip instead); New task after the end | — |
| 4. Consistency and standards | Every button sends exactly the text the terminal would receive; one top app bar; M3 components and colour roles throughout | — |
| 5. Error prevention | Start is disabled until the directory and the task are filled and no run is active; the path is checked by the server before a run starts (a worktree's top-level directory); an unsent draft belongs to its prompt, and an answer from another tab withdraws it with a notice that quotes it, instead of leaving it under the next prompt; Enter while an input method is composing does not send; a failure to remember the directory never blocks Start; Stop is outlined, labelled "Stop task", placed in the app bar away from the prompt, and disabled without a run (no confirmation dialog, which behaviour 1 excludes) | — |
| 6. Recognition rather than recall | The directory browser; the last project path remembered; the fixed choices of a prompt as buttons; the interview's numbered answers and the options of a relayed question as cards that show the whole option (issue #12) | — |
| 7. Flexibility and efficiency of use | Buttons for the fixed choices and typing where free text is meaningful; Enter sends (Shift+Enter for a new line in a message), and a visible Send button does the same for touch and discovery | Findings 5 and 6 of `docs/gui-review.md`: a draft stayed attached to the next prompt after another tab answered, and Enter answered while an input method was composing. Both are fixed and tested (the draft over a live answer and over a replay; composition on both fields) |
| 8. Aesthetic and minimalist design | Only the newest run is shown; the agents' exchange is in its own panel; blank terminal lines and the interview's duplicated lines are not shown | Found in the end-to-end check (stage 5): an agent's message repeated its author as a "### Codex" heading, a review without issues showed only that heading, and the timeline repeated "Planning phase 1" under "Planning 1". The heading is dropped, an empty review reads "No issue: the review has converged.", and a phase names its review loops only when it has more than one |
| 9. Help users recognize, diagnose, and recover from errors | The server's refusal (a missing path, not a git repository, a run in progress) is the field's error text; halts and interruptions appear as the program's messages with the terminal's text, naming where the state is kept; answers made for an ended run are reported as not sent | — |
| 10. Help and documentation | The form's supporting texts; the answer fields' persistent labels ("Your answer", "Your message") and the hint under them; the interview's opening help in the page's own terms | The form did not say what happens after Start; it now explains the procedure in two sentences, where the records are kept, and what Stop task does |

## Material Design 3

- **Components** (m3-svelte 7.2.1): `Button` (filled for the primary action, tonal for other choices, outlined for Stop, Quit and Browse, text for Cancel), `Card` (outlined, one per option an agent proposes; issue #12), `TextFieldOutlined`, `TextFieldOutlinedMultiline`, `Dialog` (the directory browser), `Chip` (assist, elevated: "new messages"), `ConnectedButtons` (issue #142: the Refinement tab's choice of how the agreed questions' terms are explained, one choice among three, each a tonal `Button` with `label` around a radio input, which m3-svelte shows as a toggle). Written by hand after the M3 guidelines, because m3-svelte has no such component: the rich tooltip of a plan step (issue #6), the indeterminate circular progress indicator (`CircularIndeterminate.svelte`, issue #50), and the disclosures of the progress rail (issue #63; since issue #110 each row's mark is its control). The indeterminate linear progress indicator written by hand for issue #42 was removed by issue #63.
- **Colour roles** from the vibrant 2025 scheme of m3-svelte's live theme (since issue #256, 14 Dec 2026; the tonal-spot 2025 scheme before it) (`--m3v-source`), light and dark through `color-scheme` / `light-dark()`: surface and surface containers for the panels, secondary container for the active phase, primary container for the user's messages, tertiary and secondary containers for Codex and Claude Code, error container for the reconnecting chip and the notices.
- **Typography**: the M3 type scale classes (`m3-font-title-large` for the app bar, `title-small` for panel headings, `body-*` for messages, `label-*` for authors and the chip).
- **Elevation**: the app bar at level 2; the dialog at m3-svelte's dialog elevation; the "new messages" chip elevated.
- **States**: disabled, hover, focus and pressed states come from m3-svelte's buttons; the hand-styled directory rows and answer fields have hover and focus-visible states in the scheme's colours.
- **Motion**: the indeterminate progress indicator's travelling segment (`web/src/theme.css`), replaced by a slow pulse in place when the user prefers reduced motion. The circular indicator's arc turned while it grew and shrank (issue #50); since issue #89 it turns at a fixed length, the rotation alone; with reduced motion the step's static glyph shows in its place.
- **Deviations**, each with what the substitute asserts, as CLAUDE.md's substitution rule requires (issue #43):
  - *The busy indicator.* Until 28 Sep 2026 `LinearProgressEstimate` of m3-svelte stood in for M3's indeterminate linear progress indicator, which m3-svelte lacks. It was not a substitute but a different statement: it filled the track over time toward completion, so it asserted an estimate of how much of the work was done and a coming end, which the program does not know (issue #42). It is replaced by the indeterminate indicator written by hand after M3 (`web/src/theme.css`, `TimelineRail.svelte`): a segment that travels along the track without end, `role="progressbar"` without `aria-valuenow`. It asserts that an agent is working, and nothing about how much remains, as the specified component does. Issue #63 (7 Oct 2026) removed it: a linear bar has the shape of a progress bar and says nothing about progress. A busy phase with no running step now carries the circular indicator on its mark, M3's component for a busy state of unknown length.
  - *The dashboard's status line* (issue #22, the developer's decision of 11 Oct 2026). The "You and Interloq" panel is a dashboard, and its status line is the activity line moved from under "Claude and Codex": one line, replaced by each change, holding an agent's call and its last tool use, a reconnection, a retry, a usage-limit wait, a decision analysis's progress, or Interloq's latest line. It asserts what is happening now and not how long it will take. Only the two waits with a known end, the wait before a retry and the usage-limit wait, carry a determinate countdown beside it (the two entries below); nothing else on it estimates a duration. The status surfaces are divided so that none duplicates another: the progress rail owns phases, cycles and the plan's steps; the dashboard owns what is happening now; there is no third. Given up, not overlooked: the page's timed list of Interloq's own lines, with the publication times of issue #1 and the phase bands of issue #15 for this panel. `conversation.md` keeps the full record and the rail keeps each phase's duration, while the "Claude and Codex" panel keeps its times and bands. Interloq's notices that may need action (a cost warning, a dispute settled without the developer, a failed suite, uncommitted files, the halt) go to the status line like its other lines and leave the page when replaced; the line at the end of a run stays, since nothing replaces it. Nothing moved into "Claude and Codex": Claude Code's latest message and the developer's answers have regions of their own on the dashboard, so hiding that panel (issue #136) hides none of the developer's answers and none of Claude Code's narration. Every earlier answer stays reachable under a heading, closed until opened, its open state shared across tabs like the other disclosures.
  - *The indicator during a retry* (issue #26, W1-R1-4; issue #63, 7 Oct 2026). While the program waits to retry a call that lost its connection, no agent call runs, so the rail shows no indicator. Until issue #63 the activity line showed the hand-built indeterminate linear indicator; it now shows, on the dashboard's status line since issue #22, m3-svelte's determinate `LinearProgress`, labeled "Waiting to retry the connection", with the time remaining beside it, through the same component as the usage-limit wait (`Countdown.svelte`). It is not a substitute but the specified component, and it asserts what the program knows: the fraction of the backoff elapsed and the time remaining. The program knows both exactly, because it announces the wait's start and end and sleeps until that end. The bar is removed at that instant, between two ticks if need be, so it never asserts a wait that is over. It asserts nothing about whether the retry will succeed. The attempt count beside it counts the attempts made, which is a fact, not an estimate.
  - *The indicator during a usage-limit wait* (issue #68, 7 Oct 2026). While the program waits for a Claude Code usage limit whose reset the agent's service stated, the activity line (the dashboard's status line since issue #22) shows m3-svelte's own determinate `LinearProgress` in place of the indeterminate indicator, labeled "Waiting for the usage limit to lift", with `aria-valuenow` set, and the time remaining beside it ("2:30:00 left"); the line names the limit and the instant it lifts in UTC. It is not a substitute: it is the specified component, and it asserts only what the program knows, the fraction of the wait that has elapsed between its start and its scheduled end (the stated reset plus one minute), and nothing about the agent's work. Since issue #63 it shares its component, `Countdown.svelte`, with the wait before a retry, the other place the program knows when something ends; like that one, it is removed at the wait's end.
  - *The elapsed time beside it* ("running for m:ss") is an addition, not a substitute: it asserts the time measured since the publication of the current call's start event, which the program knows, and no estimate. A call nested in another (a decision inside an execution call) shows its own time, and the outer call's again when it ends.
  - *The circular indicator on a running step* (issue #50) is written by hand after M3's indeterminate circular progress indicator, which m3-svelte lacks: an SVG arc in primary on a secondary-container track, turning without end, in the mark's own 1em box, `role="progressbar"` without `aria-valuenow`, named for the step's state and the work. It asserts that an agent is working on this step and nothing about how much remains, as the specified component does. One deviation since issue #89 (8 Oct 2026): the arc turns at a fixed length instead of growing and shrinking while it turns. Growing and shrinking animated the stroke's dash pattern, geometry the browser redrew on its main thread every frame for as long as an execution call stayed open, a permission request included; the rotation alone is a transform, which the compositor runs. The fixed-length arc asserts what M3's indicator asserts, that an agent is working on this step, and nothing about how much remains or how much is done: the growing and shrinking carried no information. Whether the page uses less CPU is covered by no test; no test can assert a frame rate or a CPU figure. It appears only on a step the program knows to run: the active step of Gather Requirements while a call runs, or the plan step the latest `started` report of the running execution call named. The time beside it is the current call's; the phase's own time ("took m:ss", "m:ss so far") is measured from its PhaseBegan to its end.
  - *The marks of phases and steps* are text glyphs rather than Material Symbols, because an icon set would be another dependency: ✓ done, ● in progress, ■ stopped, ○ ahead, a muted ○ not reached, – not needed (a step whose phase ended without it: the dash asserts that the phase ended without needing the step, not that the step was done, nor that anything is left to do); for a step of the plan ✓ done, ● in progress, ◐ begun and not finished, ○ not begun; and since issue #114 for a stage of the plan, in its steps' vocabulary, ○ none of its steps begun, ◐ begun and not all finished, ✓ all done. Each asserts the state its accessible name gives, the same state an icon would, and nothing more: no count, no progress within a step. A step is marked in progress only while an execution call runs; a step the last call began and did not finish is marked as such, not as current. Since issue #110 the leading position of a row holds exactly one glyph: a row with nothing beneath it shows its mark alone, named by its state, and is not a control; on a row with something beneath it the mark is also the disclosure control, and asserts besides, through `aria-expanded` and the container the glyph sits in, whether the row is open (issue #115, below). Its state is then in the button's accessible name. Done is expressed by the on-surface-variant color and not reached by that color made translucent (it shares ahead's hollow glyph), never by an opacity on the row (issue #109): an opacity below 1 dims the whole subtree as one group, which drew a done step's tooltip at 80 %.
  - *The marks of the live panel's processes* (issue #221) are text glyphs like the rail's, in the same vocabulary where they overlap: ● running, ✓ ended with success, ✕ ended in failure (a nonzero exit, a signal, a time limit, a failure to start), ■ stopped, ? ended in a way its source does not say. Each is an image named in words (the process's name and that it runs, with its time where known; or the line that says how it ended), and asserts that state alone.
  - *The rich tooltip of a plan step* is written by hand after M3's rich tooltip, which m3-svelte lacks (`StepTooltip.svelte`): the surface container role, elevation level 2, the medium shape, a size limit with its own scrolling, placed inside the viewport, opened by hover and by keyboard focus, kept open by a click or tap, closed by Escape or leaving. Opened by hover, it stays open while the pointer moves from the step into it (a grace delay of 150 ms, W1-R1-1), so that a long text can be scrolled with the mouse. It asserts what the specified component asserts: supplementary text about the step it describes (the step's full text from the plan, rendered from Markdown and sanitized). It has no actions, so it claims no control the rich tooltip would offer.
  - *The disclosures of the progress rail* (issue #63, 7 Oct 2026) are written by hand after the disclosure of a decision's entry (issue #87): each phase, step of Gather Requirements and stage of the plan that has something beneath it is a native button holding its mark (in place of the chevron, issue #110) and its label, `aria-expanded` and `aria-controls`, the same state layer and focus ring, and, since issue #115 (8 Oct 2026), the mark in the container of M3's outlined toggle icon button, which m3-svelte lacks: a 1 px outline ring while closed, the selected toggle's filled container (inverse surface, the glyph in inverse on-surface) while open, and while held open a flat on-surface container at 12 % with no ring and no state layer; none of the motion under reduced motion. The ring asserts that the row can be opened, the filled container that it is open and can be closed, the flat one that it is open and cannot be closed now; none asserts anything about what the row holds. One deviation from M3's disabled toggle: the held glyph keeps its full state color, not 38 %, because it states the row's status and issue #109 forbids dimming by opacity. The row keeps one glyph, issue #110's decision. Whether the ring is seen and read as a control is covered by no test. Issue #116: a stage's steps are drawn 1rem deeper than the stage, mark and label, so nesting is read from position, not numbering; less than a full level (1.5rem), for the width of the 14rem column; a row with nothing beneath it is no control, and becomes one when its first child arrives. Everything is collapsed at the start; the run opens a phase when it begins (and never closes it when it ends), a step when it begins, and a stage when one of its steps is reported. The user's choice wins over that opening for every node he has touched, except that a node is held open while something inside it needs him: a prompt, or a halt, which holds the stage of the step the run was at even after the execution call that worked on it has ended. A halt holds the phase the run was in even when that phase had already ended, as it has while the question after an execution call waits. A held row is `aria-disabled` and says why. Each row's button always names its container through `aria-controls`: the children when the row is open, the collapsed summary when it is closed. A collapsed row asserts, in its glyphs and in its accessible name, three things. First, that an agent works on a step inside it, with the circular indicator and that step's label. Second, the branch's condition in one word: not started, partially completed, completed, given since issue #110 by a stage's glyph and in the row's accessible name, not as a line of its own. Third, once a step is complete, how many of its steps are complete, as m3-svelte's determinate `LinearProgress` with one equal division per step; at zero the bar is not shown, since it would repeat the glyph. Its accessible name and value text count steps, never time, and it asserts no estimate of when the branch ends. A collapsed row hides the cycle lines. A phase's own time stays on its row, open or closed. Which nodes are open is shared by every tab of the run, held by the server for as long as it runs.
  - *The disclosure of a decision's entry* (issue #87, 6 Oct 2026) is written by hand after M3's list item with an expand affordance, which m3-svelte lacks: a native button holding a chevron, the entry's label and its whole title (wrapped, never cut), a state layer of the on-surface color on hover (8 %), focus and press (10 %), a focus ring, and the standard easing for the chevron's turn and the body's appearance, none of it under reduced motion. It asserts that the entry is open or closed, through `aria-expanded` and the chevron, and nothing more. The warning mark beside an entry, in the error color and named "Contains an argument against this entry", asserts only that a text inside the entry argues the other side; it does not say how strong that text is. Which entries are open is shared by every tab of the run, held by the server for as long as it runs. Each column scrolls on its own, and the answers and the row of headings do not move when entries open. Issue #133 replaced the regions that took the room the columns' strip left (issues #79 and #81) with collapsed headings; see "The decision page" under the layout.
  - *The answer fields* are m3-svelte's outlined text fields with persistent labels, not substitutes; the deviation is their key behaviour: Enter sends, Shift+Enter adds a line in a message, and a filled Send button sits beside them. The fields assert what an outlined text field asserts, a place to type an answer; the hint under them states the keys, so the behaviour is not left to be guessed.
  - *The type family* (issue #73, 6 Oct 2026) is Liberation Sans for text and Liberation Mono for code, not M3's Roboto Flex (nor m3-svelte's default, Google Sans Flex). `web/src/theme.css` names them through `--m3-font` and `--m3-font-mono`, which m3-svelte's components read, with Arial and Courier New, metric-compatible with them, as the fallbacks; code keeps the size it had under the bare `monospace` family, 13/16 of its parent's. What it asserts: the typography recorded is the typography that renders, the same faces and metrics in the developer's browser, the CI runner and the development container, with bold and italic as real faces, because Liberation Sans, Mono and Serif are installed in all three in Regular, Bold, Italic and Bold Italic; end-to-end test L28 reads the faces the renderer used. What it does not assert: M3's type family. The reason: the page served no font, so naming Roboto Flex, which it did not ship, left the M3 claim untrue in every environment, each of which fell through to a different face. Serving Roboto Flex as a webfont remains the open option of issue #73.
  - *A tab's item list* (issue #125, 13 Oct 2026) is laid out by hand after M3's list item instead of m3-svelte's `ListItem`, because that component fixes a row's height from its line count, and a title that wrapped had its text drawn over the next row. The row keeps M3's list item metrics (the padding, the gap, the trailing action, the headline's and the supporting text's type and colors, the list's surface and shape) and takes M3's one-line and two-line heights as its minimum. It asserts what an M3 list item asserts, a headline, supporting text and a trailing action, and nothing more; its height, which varies with the window's width and the length of the text, asserts nothing. The headline is a link to the item's page in its tracker, opening in a new tab; it keeps the headline's color, with an underline on hover and focus and the page's focus ring.

## Layout across window sizes (finding 7 of `docs/gui-review.md`, 26 Sep 2026)

The page was a fixed grid of a 14rem rail and two equal panels (since issue #204 the default, which the developer can change in the wide layout). At 390 px each panel was 59 px wide and the page
overflowed sideways; at a 200 % zoom of a desktop window (a 640 × 400 CSS viewport) the panels were 184 px wide. The
layout now follows M3's window size classes (`web/src/layout.ts`, `App.svelte`, `TopBar.svelte`):

- **Expanded (840 px and wider)**: unchanged, the rail and both panels side by side.
- **Below 840 px**: the rail becomes a one-line disclosure ("Progress: Planning 1, round 2 of 5") that opens the whole
  rail [visibility of system status: the current phase stays in view; aesthetic and minimalist design: the detail
  is one tap away]. One panel is shown at a time, chosen in an M3 segmented group labelled with the panels' own titles
  [consistency and standards: the same names as the wide page; recognition rather than recall]. The hidden panel's
  button counts its new messages ("· 3 new") [visibility of system status], and a new prompt selects "You and
  Interloq", where it is answered; otherwise only the user changes the panel [user control and freedom]. Below
  that height the page scrolls vertically, and a panel keeps at least 12.5rem.
- **The top bar** wraps: the title, the connection and Stop stay on the first line (the title at M3's 22 px below
  600 px), and the project and the task move to a second line.
- **The answer field** has the full width in every window, with the hint and Send on the row beneath it.
- **Corrections after work review 2** (W2-R1-1 to W2-R1-3): both panels stay mounted and CSS alone hides one, so a
  switch or a resize across 840 px keeps each panel's reading position [user control and freedom]; a panel that was
  hidden goes to its end when shown again if it was following, and otherwise keeps the user's place with the chip
  counting what arrived; the latest notice stands above the panels in a compact window, so the server's end or a
  withdrawn draft is seen whichever panel is shown [visibility of system status]; a new prompt is recognised by its
  full identity, so a new run's first prompt selects "You and Interloq" after a reconnection too.
- **The decision page** (issue #133, the developer's instruction of 11 Oct 2026 and his decision of 12 Oct 2026). It
  supersedes the analysis that yielded its columns, then its recommendation, then its context so that the question and
  its first answer stayed in view (the task of L21), and the heading kept on one line with an ellipsis.
  - *The order.* Top to bottom: the question as the heading, after "Your Choice:", in title-medium and wrapped, never
    cut; the choices, side by side; the columns of advantages and disadvantages; then the collapsed headings. When the
    page appears, the reader has already read the context, the history and the reason on the question page, so the
    arguments are the one new thing and take the page [aesthetic and minimalist design], and what he has read is one
    click away [recognition rather than recall]. The heading names his decision rather than Interloq's numbering of it
    [match between the system and the real world].
  - *Every control stays, and the run area scrolls.* The fixed choices, the answer field and Send stay under the option
    cards, so he answers with no extra click [flexibility and efficiency of use]. Where the window cannot hold the
    answers and the columns, the run area scrolls, and nothing is clipped. The columns are never lower than 15rem, ten
    lines (`COLUMNS_FLOOR_REM`, `floorPx` in `web/src/layout.ts`). The developer chose this on 12 Oct 2026 over hiding
    controls or shrinking the top bar. The columns are the tallest region at 1280 × 800, where the page does not
    scroll; in lower windows they keep the floor, which the answers may exceed. The question
    and its option cards are at the top of the page when it appears [visibility of system status].
  - *The headings.* Technical Context, History, the question's attached material under its own heading (for an agreed
    question "Why You're Being Asked This", for a permission its request), and Recommendation, each present only with
    its text. Each is `Disclosure`, the control issue #137 settled for the question page, sized to its content, in one
    row that wraps onto as few rows as fit [consistency and standards: one control for opening and closing]. One is open
    at a time, and which one is shared by every tab of the run, like the entries. A heading asserts only that its text
    is open or closed.
  - *An opened text.* Where the window has room, it takes at most half the height it shares with the columns, never
    the columns' floor, so the page does not scroll (`allotWithFloor`); in a lower window it keeps at least five lines,
    half the floor, and the run scrolls. It scrolls inside itself beyond its height. Its text is set in columns 16rem
    wide, two or three at the tested widths and more as the window widens, and one below 600 px, M3's compact window
    class, so a line stays short enough to read in a wide window [aesthetic and minimalist design].
  - *The equivalence symbol* (`*`, `†`, ...) is a link that moves the focus to the entry it names, whose name says
    which entry it is (`equivalenceLinkName`), so the correspondence it marks can be followed rather than searched for
    [recognition rather than recall].
  - *No "Help me decide"* beside the question's own analysis: the question asked again after the analysis carries no
    offer, since the page is the decision's help [aesthetic and minimalist design; error prevention: no second analysis
    of the same question by mistake].

`e2e/layout.spec.ts` checks, at 390 × 844 and at 640 × 400, that nothing overflows sideways, that the shown panel is
at least 300 px wide (and 400 or 200 px high) and the answer field at least 280 px wide, the panel switch, the badge
and the selection by a prompt; and at 1280 × 800 that the rail and both panels stand side by side.

## The agents' options as cards (issue #12, 27 Sep 2026)

An interview turn's numbered answers and a relayed question's options were m3-svelte `Button`s in the row of the
fixed choices, the first filled. An option can run to a paragraph, and a button's fixed 40 dp height cannot hold one:
the label spilled out of every button, over its neighbours in a wide window and below it in a narrow one. The
developer's decisions of the interview:

- **Cards with the full text** (Q1): each option is an outlined M3 `Card` rendered as a native button, one per row in
  a group named "Proposed answers", above the fixed choices. The user reads the whole option where it is chosen
  [error prevention; recognition rather than recall]; the repetition of the text of the message above is accepted for
  that. The card sends only the number, as the button did, and is operated by keyboard like any button.
- **The transcript keeps the full line** (Q2): the user's message is the chosen option's whole line.
- **No implied default** (Q3): every option has the same variant, because the agent's first option is not
  necessarily its default [consistency and standards]; the fixed prompts keep their filled primary action.
- **Both kinds of agent option** (Q4): the interview's and a relayed question's.

Several paragraphs scroll within their group (at most a quarter of the window's height), so that the answer field,
Send and the fixed choices stay in a phone's window. `e2e/layout.spec.ts` (L9) checks, at 390 × 844 and at
1280 × 800, that each of three paragraph options fits its card, that nothing overflows sideways, that the field,
Send and End interview are in the window, and that a card chosen with the keyboard sends its number and leaves its
full line in the transcript. The terminal is unchanged: it never rendered these choices.

## The confirmation before a run ends (issue #25, 29 Sep 2026)

End the run, Stop task and Stop at the cycle limit ended the run on one click or one typed answer, although a run
cannot be resumed. Every submission that ends the run now opens an M3 `Dialog` first, whether it is a click on the
button, `q` or `/quit` typed with Enter or Send, or at the cycle limit any answer that stops it (`0`, an empty answer,
anything that is neither `p` nor a count). The page and the terminal decide by one predicate, `endingOf` in
`src/input.ts` [consistency and standards]. The dialog says what ends, that the records in `plan-review/` remain, and
the exit code: 130 for End the run and Stop task, which are interruptions, and 1 for Stop at the cycle limit, which is
a halt [visibility of system status; error prevention]. Only its confirming button sends the answer or the stop.
Cancel closes it, keeps the typed text in the field and returns focus to the control [user control and freedom]. The
run-ending buttons (End the run in the question pane, Stop task in the top bar) and the confirming button use M3's
error color role, the role of a destructive action. End the run stands apart at the end of the row of choices. Ctrl+C in
the server's terminal is unchanged and asks nothing.

A confirmation is bound to what it was opened for (W2-R1-1, P3-R1-1, 30 Sep 2026): Stop task to the server's
incarnation and the run, End the run to the prompt's full key (incarnation, run, prompt). If another tab answers the
prompt, the run ends, or another run or server start takes its place while the dialog is open, the dialog closes
without acting, so confirming can never stop another run or answer another prompt [error prevention].

## The question pane and the explanations of terms (issues #46, #59, #36, #20; 29 Sep 2026)

**One presentation for every question.** Every question the user is asked, whatever produced it, is presented the
same way in the terminal and in the page: its number in the run, where it came from in ordinary words, a context
paragraph, what it is about (a pause's facts as prose, the summary to confirm, a permission's input), its terms and
their explanations, the question itself, and its options with the answer that chooses each [consistency and standards;
match between the system and the real world]. A context the program wrote is marked as such [visibility of system
status].

**The question takes the left column** (decision Q10). While a prompt is pending, `QuestionPane` replaces the
transcript in the left column. Since issue #137 (the developer's instruction of 11 Oct 2026, which superseded S27), from
top to bottom it has the heading, which is the question itself with its number; where the question came from, in small
type; the option cards, side by side where there is room; the hint, the fixed choices, the field and Send; and then the
context and what the question is about (an agreed question's reason, a permission's input, a pause's facts, the summary
to confirm) as collapsed sections, each under its heading, that expand on a click. What is new when a question appears
is the question and its choices, so they come first and largest [visibility of system status]; the context has usually
been read already, in the item the run started from or in the conversation, and it is one click away under a heading
that names it [recognition rather than recall; aesthetic and minimalist design]. The sections are the disclosure of
the decision page's entries, `Disclosure.svelte`, so the page has one control for opening and closing [consistency and
standards]; which are open is the tab's own and closes for each new prompt. The pane scrolls as one region, so with the
choices directly under the question, the question and its first option stay in view together in windows 450 px high
and taller (`e2e/layout.spec.ts`, L19 and L32), and a long transcript cannot scroll the question out of view (issue
#20). The transcript is one click away ("Show the conversation") and back ("Back to the question"), and an answer gives
the column back to the transcript [user control and freedom]. The question joins the transcript with its answer once
it is answered. Beside a decision's analysis, which shows the question as its heading, the pane keeps only
the answers, side by side as elsewhere, so the question is not shown twice [aesthetic and minimalist design]; the fixed
choices, the field and Send share as few rows as fit. What the question is about is under the decision page's
collapsed headings (issue #133).

A permission request's tool input is shown literally (W3-R1-2, P4-R1-1, 30 Sep 2026): every text value is set as code,
its delimiters chosen so that no character of it is read as Markdown or HTML and no space at its edges is lost. The
empty text and a value of spaces alone, which code cannot show, read "(empty text)" and "(n spaces)". What the user is
asked to allow is exactly what Claude Code would do [visibility of system status; error prevention].

Since S48 (P5-R1-1, P5-R1-2), a value of whitespace alone is named as its runs in order ("(1 tab, then 2 spaces)"), so
that two values with the same characters in another order never look alike. A character that a code span or the browser
would change or hide (a carriage return, a control or zero-width character, a special space at an edge) is written as a
visible escape of plain ASCII characters, with a note saying what the escapes stand for. The value shown is then the
value allowed, character for character [visibility of system status; error prevention].

A line break at the start or end of a multi-line value is written as the escape `\n` too (S54, W3-R1-2 of work review 6): a
fenced block drops the last line break of its content, so "a\nb" and "a\nb\n" would otherwise look alike. The line breaks
between the lines stay real.

A field that Interloq has no plain label for shows its own name the same way, as code on one line, with every line break
and every hidden character written as its escape (S55, W6-R1-1, P7-R1-1): "**mode**" and "mode", or "a<line break>b" and
"a b", never look alike, and "<target>" is not removed. Its term is the name as displayed, so its explanation is found
where it is shown. The table of plain labels is looked up by its own entries only, so a name such as "constructor" is
shown as an unknown setting.

An empty list and an empty object in a tool's input read "(empty list)" and "(empty object)", and an input with no
settings reads "(no settings)", as plain text rather than code, so that none of them looks like an empty value or like
the others (S60, W8-R1-2 of work review 8) [error prevention].

Two names still looked alike after that: a key with a line break and the literal key `a\nb`, and a name of spaces or
tabs alone and a key spelled like its phrase ("(1 space)"). Since S57 (W6-R1-1 of work review 7, P8-R1-1), a name with a
backslash is shown with escapes too, its backslashes doubled, and a name of whitespace alone has each character written
as its escape (a space as `\u0020`); the note on escapes is shown beside every escaped name. An empty name reads "The
tool's setting with an empty name", with no term. Distinct names therefore never display alike, and each keeps a term
of its own [error prevention; visibility of system status].

The page also keeps that whitespace when it renders the value (S51, W3-R1-2 of work review 5). A code element's text
keeps every space, but the browser's default white-space collapses runs and drops the spaces at the edges, so "a b",
"a  b" and "a<tab>b" would look alike and " a " like "a". One rule in `web/src/theme.css`, shared by the question pane,
the question beside an analysis and the transcript, sets code in rendered Markdown to `white-space: break-spaces` with
a tab size of 4, inline code as an inline block so that its tab stops are measured from its own start (a tab is never
the width of one space), and code blocks to `white-space: pre`, scrolling sideways (L22 measures the widths in all
three places).

The question of a permission request names the tool and the kind of action and points at the input shown above it; it
never contains the input itself (S49, W4-R1-1). A long command therefore stays in the details, where it scrolls, and
cannot push the question's answers out of view (L21 at 390 × 844 and 640 × 400, in the pane and beside an analysis)
[visibility of system status; recognition rather than recall].

The same holds for every question the program composes (S52, W5-R1-1): no question embeds text of an agent or an SDK,
only names the program chooses (a phase's heading, a file's name, an agent). The exhaustion pause names the agent and
the call and asks whether to retry; the attempts and the last fault are in its details, the fault shown literally as
code, since it is the SDK's text and not Markdown (P6-R1-1). At an execution stop without a question, Claude Code's
description is in the details, as Markdown like all of Claude's prose. The question pane's bottom region is at least
6rem high (5rem before the option labels took a line of their own, below), so that an option card is seen whole in a
short window (L23: a fault of 2,500 characters at 390 × 844 and 640 × 400) [visibility of system status; recognition
rather than recall].

**Explanations of terms.** m3-svelte has no rich tooltip, so the one of a term is built by hand (`TermTooltip`), as
the plan step's is. It asserts only the explanation the agents wrote and Codex reviewed: plain text, nothing more, and
not the term's name, since the words themselves are its anchor. Since 30 Sep 2026 (issue #36) a question's text is a
sequence of pieces written by the agent, and a piece that refers to an explanation is a focusable word in the context,
the details, the question, the options, the answered question in the transcript and the question beside an analysis;
a plural or a capitalized word refers to the same explanation as the exact one. The analysis text carries none. The
tooltip opens on hover and on keyboard focus, closes on Escape or when the pointer or focus leaves, stays inside the
viewport, and scrolls when long [help and documentation; flexibility and efficiency of use]. The page searches for
nothing and converts nothing: each piece is rendered on its own, a plain piece as inline Markdown through its own
sanitizer that allows inline elements alone, so no markup of an agent passes into the page unsanitized and no piece
opens a block. The list of terms that the question pane showed above the question is removed: an explanation costs no
screen space until the reader asks for it [aesthetic and minimalist design]. The terminal prints the terms as a "Terms:"
block above the question, one line per explanation labeled with its term (decision Q6).

**A tool's yes-or-no settings (work review 1 of 30 Sep 2026, W1-R1-1).** In a permission request's input, a setting that is
true or false is shown as `(yes)` or `(no)`, and one without a value as `(none)`: phrases in parentheses, like the phrases
for an empty list or an empty text, so that none reads as a text the tool received. A number is shown as code, like any
other value the tool received. The parentheses mark the program's words for a value apart from the label beside them, and
they are what lets the program check that a context call which rephrased the question kept every value [error prevention;
consistency and standards].

**Option cards (issue #59).** Each option's label is in bold on a line of its own, its description below it, as separate
elements, in the question pane, beside an analysis and in the transcript, so that the options can be compared by their
labels alone [recognition rather than recall]. To keep a card of three lines as tall as one of two was, a card's
vertical padding is 12 dp in the pane and 8 dp beside an analysis, instead of the card's 16 dp; this changes only
spacing and asserts nothing the card does not. The question pane's bottom region is at least 6rem high, so that such a
card is seen whole in a short window (L23), and beside an analysis the answers take their own height under the question (issue #133).

The answered question in the transcript keeps the exact text of its plain fields (S62, W9-R1-1 of work review 9): the
question, the options and the terms are plain text in the pane, and they are encoded so that no character of them is
read as Markdown or HTML there either. "<cache>" is not removed, a bare web address does not become a link, and a blank
line does not split the question [consistency and standards; visibility of system status].

Since 30 Sep 2026 (W2-R1-3, W2-R1-5, P3-R1-2, P3-R1-3):
- A term inside a link is marked too, but without a focus stop of its own, so that no interactive element is nested in
  another. Hovering the mark explains that term; focusing the link opens one tooltip that explains every term the link
  contains, in order.
- The tooltip is rendered after the whole text, so the natural tab order would pass it by. Focus is therefore routed
  as for a disclosure. Tab on a term (or link) whose tooltip is open moves into the tooltip, where the arrow and Page
  keys scroll a long explanation. The next Tab moves to what follows the term, never back into the tooltip. Shift+Tab
  and Escape there close it and return to the term [user control and freedom; flexibility and efficiency of use].
- The tooltip is attached to the document's body, not placed inside the text it explains (W3-R1-1, 30 Sep 2026), so it
  is never inside an option's card or a link, and a click in it answers nothing [error prevention]. The text of an
  option's card sits above the card's state layer, so that a term in it is reached by the pointer, not only by the
  keyboard.

## Announcing a pause and a run's end (issue #16, 8 Oct 2026)

A run spends minutes at a time needing no input, so its tab is usually in the background when it pauses for the user,
and the pause can go unnoticed while the run waits [visibility of system status, for a user who is not looking at the
page]. Every prompt the page waits on is announced alike, by one rule over the pending prompt's full key (incarnation,
run, prompt), so a reconnecting tab's replay announces nothing again; the end of a run the page watched is announced
too, with its own words.

- The tab's title carries a marker in front of the project's name (● while a prompt waits, ✓ after an unseen end), so
  two waiting windows are still told apart, and the page's icon carries a dot in the scheme's error color (waiting) or
  tertiary color (ended), resolved for the scheme the page is shown in, dark or light, and drawn again when it changes.
  Since issue #139 the title also carries ◌ while a run works and ‖ while it waits out a usage limit, the icon's dot
  is the secondary color with that glyph for both, and a halted end's dot (✕) is in the error color, a finished end's
  (✓) in the tertiary color: the title and the icon show the mark the mode tabs show. They assert that a prompt is pending, or that a watched run ended while the tab was hidden
  and has not been seen since, and nothing more. They need no permission, are always on, and are not a preference.
- A desktop notification asserts the same, once per prompt and once per end. It is opt-in, from the "Desktop alerts"
  switch in the top bar, whose click alone asks the browser's permission; turning the switch off stops it at once
  [user control and freedom]. Where the browser blocks notifications, or has none, a note beside the switch says so and
  how to allow them, and the title and the icon still mark the pause [help users recognize, diagnose, and recover from
  errors]. A click on the notification brings the page's window forward.
- A sound, a short chime, is a separate opt-in, off by default.
- Neither the notification nor the sound fires at a visible tab showing the prompt, and every tab of a run fires, since
  the user may be looking at neither; several tabs' notifications carry one tag, so the system shows one.

Clearing. The marker of a pending prompt is a state, not an acknowledgment: it stays while the prompt is pending, in
every tab, and goes when the prompt is answered (in any tab), the run is stopped or another run is shown. It does not
go when the tab becomes visible: the title and the icon then always say whether the run waits, and a user who glances
at the tab and leaves without answering still sees in the tab strip that it waits, which is the delay this issue
removes [visibility of system status]. The end of a run asks nothing of the user beyond being seen. Since issue #209 an
end is seen only when its run is on screen in a visible page: the run shown in the selected primary tab's second row,
with the page visible. An end that happens there marks nothing; any other end raises its notification and sound once,
whatever the page's visibility, and its marker stays until the run is shown, or until a newer run takes its place.

## Two tabs, a run in each (issue #120, 9 Oct 2026)

By the developer's decision of 8 Oct 2026 in issue #120, the page's top level is two tabs, Refinement and
Implementation, and the tab is the mode. The start form, its directory browser (the `Dialog` above) and the remembered
project path are removed, so the entries of the table above that name them (heuristics 5, 6, 9 and 10) describe the
page before this change: both tabs take their project from the server's directory (the developer's answer to question
Q1 in the interview of 9 Oct 2026).

- **The control.** M3's primary tabs (m3-svelte's `Tabs`), under the top app bar, where M3 places them. The two modes
  are destinations of equal rank within one project, each with content of its own, which M3 specifies primary tabs
  for; a segmented button would choose a setting of one view, and a navigation rail or bar would claim destinations of
  the whole application. Both modes stay in view [recognition rather than recall]. A tab asserts which mode's content
  is shown, and nothing about the other mode's state.
- **The waiting mark.** A tab whose run waits for an answer carries the waiting mark (●) in its name, drawn in the
  label in place of M3's badge, which m3-svelte's `Tabs` does not take. Under the substitution rule: it asserts that
  the run of that tab waits for an answer, and nothing more; it is not a count and does not claim how long the run has
  waited, which a badge with a number would. The browser tab's title and icon carry the same mark when either run
  waits [visibility of system status]. Since issue #139 it is one of five marks a primary tab carries (see "The state
  of each mode's run in its tab" below).
- **The list's start button.** Each item of a tab's list is laid out by hand after an M3 list item (issue #125; see the deviations above), its id and title as the headline, a link to the item's page in its tracker, and its
  excerpt as supporting text, with a trailing text button ("Refine", "Implement") that starts the tab's run. Selecting
  or scrolling through the list starts nothing; only the button does [error prevention without a confirmation, which
  behavior 1 excludes]. The buttons are disabled while the tab's run is in progress or the page is offline.
- **The unavailable notice.** A tracker that cannot be reached, or one not configured, is an alert in the tab with the
  server's notice and Try again, not a failure of the page: the other tab and a run in progress stay usable [help users
  recognize, diagnose, and recover from errors].
- **The per-tab refusal and the global notice.** A refusal of a mode's action (a second run of that mode, an item no
  longer in the tab's state) is an alert in that tab only. A notice of no tab (an unreadable frame, the server's end, a
  withdrawn draft) is shown in the list view at every width and after Back to the list (W2-R1-2 of work review 2), and
  above the run while a run is shown, once in either case.
- **The 450 px limit.** The tab bar takes 48 px. By the developer's decision of 9 Oct 2026, at the stop of execution
  phase 1, the question a run waits on and its first answer stay in view without the run area scrolling in windows 450
  pixels high and taller; below that, the run area scrolls to the first answer (`IN_VIEW_MIN_HEIGHT` in `web/src/layout.ts`). Since issue
  #133 the decision page holds its question and option cards at its top, so they are in view when it appears, and the
  run area scrolls to what lies below them in a low window (his decision of 12 Oct 2026).


### Several refinement runs: a second row of tabs (issue #191, 29 Oct 2026)

Any number of refinement runs may be in progress at once, each of a different item (requirements Q2: no limit), and the
Refinement tab holds a second row of tabs: the items first, then one tab per run in the order the runs started
(requirements Q1).

- **The control.** M3's secondary tabs, under the primary tabs. The runs and the items are peer destinations within the
  Refinement destination, which M3 specifies secondary tabs for. The row is shown only while the tab holds a run, so a
  Refinement tab with none looks as before. Since issue #202 (its requirements Q1) the row is M3's scrollable secondary
  tabs, written by hand in `ScrollableTabs.svelte`, in place of m3-svelte's `Tabs` with `secondary`.
- **The scrollable row (issue #202, 30 Oct 2026).** What the substitute asserts: when its tabs are wider than the window
  the row scrolls sideways inside itself, each tab keeping its whole name (cut at 32 characters as before) on one line
  48 px high, and the page never scrolls sideways; the selected tab is scrolled into view when it is selected; the
  indicator is the selected tab's underline, for any tab. It asserts nothing M3's scrollable tabs do not: no fade and no
  arrows mark the tabs past the edge. It is written by hand because m3-svelte's `Tabs` cannot shrink or scroll, so a row
  of long run names overflowed a 640-pixel window, and its `VariableTabs` scrolls but, like `Tabs`, draws the indicator
  only for the first five tabs. A waiting run whose tab is scrolled out of view is still announced by the Refinement
  tab's own waiting mark [visibility of system status].
- **The waiting mark on a run's tab.** A run's tab is named by its item (`runTabName`, cut to 32 characters, since the
  dashboard shows the whole headline) and carries the waiting mark (●) while that run waits for an answer. It asserts
  that that run waits, and nothing more. The primary Refinement tab carries the mark while any of its runs waits, so
  every run's mark is visible from anywhere in the tab [visibility of system status].
- **The end marks on a run's tab (issue #209).** An ended run's tab in the second row of either primary tab carries ✓
  (`TITLE_ENDED_MARK`) if the run finished (exit 0), or ✕ (`TITLE_UNFINISHED_MARK`) if it ended without doing its
  work (halted, abandoned or stopped), until the developer shows that run; Close this run removes the tab. ✓ asserts
  that the run finished and its end has not been seen since; ✕ asserts that it ended without doing its work and its
  end has not been seen since; neither asserts anything more. The same mark (`endMarkOf`) stands in front of the
  browser title and in the icon's badge while no run waits. Since issue #139 the primary tabs carry it too, with the
  other states of their run (see "The state of each mode's run in its tab" below) [visibility of system status].
- **No switch away.** Moving between two runs, or between a run and the items, takes one click, and a prompt arriving in
  another run never changes the run shown [user control and freedom]. Before the user has chosen, the page shows a
  waiting run.
- **An item being refined.** The list marks it "being refined" and disables its start; every other item's start stays
  enabled [error prevention without a confirmation].
- **An ended run's tab.** It stays until the developer closes it in that page ("Close this run") or the server restarts;
  "Back to the list" shows the items and keeps the tab.

## The state of each mode's run in its tab (issue #139, 3 Nov 2026)

By the developer's instruction of 11 Oct 2026, a tab whose run is in progress shows it, visibly from the other tab,
and says which of five states its run is in [visibility of system status].

- **The five states and their marks.** Working: ◌, drawn as the circular indeterminate indicator
  (`CircularIndeterminate`, the rail's, whose glyph shows under reduced motion). Paused for a usage limit: ‖ with when
  the pause ends. Waiting for an answer: ●. Finished (exit 0): ✓. Halted (any other end: halted, abandoned, stopped):
  ✕ in the scheme's error color and bold.
- **The precedence.** A tab answering for several runs (the Refinement tab), the browser title and the icon show one
  mark, by one order: waiting, then halted, then finished, then paused, then working. Waiting comes first because it
  is the only state whose meaning expires: in a chain a question counts down and an unanswered one abandons the run
  (issue #185), while a halt is final and its mark stays until the run is seen (issue #209), so being outranked delays
  it and loses nothing. Halted outranks every report because it says something went wrong and the developer has to
  look; finished outranks the two states in progress because it is news that clears once seen; a pause outranks
  working because a paused run is the one that looks like a hang. Within one run only waiting and a pending limit
  coexist, and waiting wins.
- **One mark for the tab, the title and the icon.** All three take their mark from one decision per run (`decide`,
  `markOf` and `combinedMark` of `web/src/notify.ts`) and their glyph from one function (`markGlyph`), so they never
  disagree.
- **The substitution.** The primary tabs are written by hand (`ModeTabs.svelte`) after M3's primary tabs and
  m3-svelte's own, because m3-svelte's `Tabs` takes a name and an icon alone, no badge or indicator. Each label keeps
  the glyph, the name and the pause's time on one row of the 48 px bar, only the time shrinking where the row is
  narrow; the radio's accessible name carries the state in words.
- **What each asserts.** The running indicator asserts that work is under way, and not how much is left or how long it
  will take. The pause asserts that the run waits out a usage limit and will go on by itself; it asserts its end only
  where the reset was stated ("until 23:11 UTC"), and otherwise only the next try ("next try 10:05 UTC"). The end marks
  assert an end not yet seen, cleared when the run is shown (issue #209). Halted is the one alert, told apart from the
  four reports by its color and its glyph.
- Whether any of it is seen is covered by no test.

## The chain's control (issue #147, 20 Oct 2026)

The Implementation tab carries the control of the mode that starts the next refined item when an implementation run
ends (behavior 15 of CLAUDE.md).

- **The control.** M3's switch (m3-svelte's `Switch`) for the mode, which is a setting that takes effect at once, what M3
  specifies a switch for; two M3 outlined text fields (m3-svelte's `TextFieldOutlined`) for the optional limits, a number
  of runs and a time, both empty by default, each with its supporting text below it, written by hand since the
  component takes none. Nothing asks a confirmation (behavior 1), and turning the switch on never refuses an empty form.
- **Visibility of system status.** One status line asserts that the mode is on or off, that a chain is going with the
  count of its runs (and its limit where one is set), or why the last chain ended, and nothing more; it names no cost.
  Under the cutoff field, once set, the moment it resolved to is shown in the browser's time, so a cutoff set on an
  earlier day is never the unexplained reason the machine is idle. The chain's runs are listed, a halted one naming the
  branch its work is on.
- **Error prevention.** A number of runs that is not a positive whole number is the field's error (M3's error state and
  its supporting text in the error color) and is not sent; the server refuses such a frame too.
- **User control and freedom.** Turning the mode off takes effect at once, never interrupts the run in progress, and the
  status says which it did: that the run goes on to its end and nothing starts after it, or that no run was in progress.
- **Placement.** Above the item list, as the Refinement tab's choice of terms stands, and during a run at the top of the
  progress rail's column in both layouts. The rail's column holds no question, so the question page and the decision
  page keep their room and the question with its first answer stays in view at 450 pixels (CLAUDE.md, User interface).

## A question's countdown, and the button that holds it (issue #185)

While the chain is on, a question of the implementation run it is running waits a configured time (two minutes by
default) for an answer, after which the run stops waiting for it.

- **Visibility of system status.** Beside the answer controls, the existing `Countdown` (m3-svelte's determinate
  `LinearProgress` with the time remaining) shows the wait, which the server times and sends with the question, so it
  asserts the time remaining of a wait whose end is known and nothing more, as it does for a usage-limit wait. Its label
  says what the end of the wait does: the run stops waiting, moves its work to the item's branch, sets the item's label
  to `refined` and the chain starts the next item; at a review's limit, the review goes on with more cycles.
- **User control and freedom.** An M3 text button, "I'm working on this question", stops the countdown for good, and so
  does the first text typed into the answer field; after either, the question waits as long as it takes. Stop task
  remains for a press the developer forgets.
- **Error prevention.** A question whose wait ran out is replaced by a notice saying it expired, with no answer field, and
  an answer the server receives after the deadline is refused with a notice; a draft of it is withdrawn, its text quoted
  in the notice. The run's end reads "abandoned".
- **Recognition rather than recall.** The Implementation tab marks an item whose run in the current chain stopped
  waiting for an answer, so an item back in the refined list does not look untouched; the mark asserts that alone.

## The control that ends a wait (issue #215, 1 Nov 2026)

- **User control and freedom.** A wait whose end the program knows (a usage limit, the backoff before a retry, the wait
  for the network, a tracker repeat's wait) can be ended by the developer with the text button "Try again now" beside
  its countdown, so credits added during a usage-limit wait no longer leave the run sleeping until the stated reset. No
  confirmation is asked (behavior 1): a request refused again only waits again.
- **Visibility of system status.** The button asserts only that the wait ends and the request is made again; it says
  nothing about whether the limit has lifted or the connection is back. It is shown only while the countdown runs, in
  the full and the compact status line, and is disabled once pressed for that wait. Every tab of the run sees the
  countdown go when the wait ends, and the line naming the developer is said on the page and written to
  `conversation.md`.
- **Material Design 3.** The button is m3-svelte's text button, as the answer countdown's "I'm working on this question"
  is; in the compact line it does not shrink, and the status beside it stays one ellipsized line.

## The live panel as a terminal (issue #221, 2 Nov 2026)

- **Visibility of system status.** The panel's bottom edge is its column's bottom in the full and the compact dashboard,
  the content above it scrolling as one region, so the panel never moves as that content changes. It keeps the last
  1,000 lines and scrolls through them, following new output while at its end and staying where the developer scrolled
  otherwise. Each process's state is an icon named in words, never a sentence.
- **User control and freedom.** The full panel's upper edge is a separator the developer drags or moves with the arrow
  keys, Home and End (`role="separator"` with its value in lines), its height remembered per browser; the compact panel
  has no handle, so it never contends with the compact dashboard's limit under a question.
- **Recognition rather than recall.** Nothing is cut: a process's whole name stands on the line that begins it and in
  the list of processes running, its later lines carry a short tag (`#n`), and a long line wraps.
- **Material Design 3, a deviation.** The panel is black with green text, not M3's color roles, and shows the colors a
  process's output carries (SGR sequences: 16 colors chosen to read on black, 256 colors, truecolor). The look asserts
  that the text is a process's, not Interloq's: it is the one such surface on the page, and replaced the note that said
  so (`LIVE_OUTPUT_NOTE`). Only color is kept; every other escape is removed and the text is never markup.

## The run's column widths (issue #204, 2 Nov 2026)

- **User control and freedom.** In the wide layout the boundary between the rail's column and "You and Interloq", and
  the boundary between the two panels, are separators the developer drags; the rail goes from 14rem to 28rem and the
  split from an even one toward either panel, each width remembered per browser.
- **Flexibility and efficiency of use.** Each separator is focusable and moved by ArrowLeft and ArrowRight one rem or one
  percent at a time, and by Home and End to its bounds, so the mouse is never required.
- **Error prevention.** The bounds keep every column usable: the rail never narrower than the width its rows and the
  chain's control are laid out for, neither panel narrower than 20rem, so the question page's and the decision page's
  promises hold at the widest rail (L39, L40). A remembered width is shown clamped to the window and never rewritten by a
  resize, so a window that narrows and widens again shows the developer's width again, and none leaves a panel unusable.
- **Consistency and standards.** The separators follow the live panel's handle (issue #221): the same role, the same
  keys turned vertical, a drag committed on release.
- **Material Design 3, a deviation.** M3 has no splitter component, so the separator follows WAI-ARIA's window splitter by
  hand with M3's color roles: a thin line in `outline-variant` in a track as wide as the old column gap, and a focus
  ring in `primary`. It asserts the boundary's position and nothing more.

## The chain's queue (issue #196, 2 Nov 2026)

- **Recognition rather than recall.** The chain's control offers the two sources by name, "Every refined item" and
  "Only the queue, in its order", as M3's connected buttons. The choice is explicit and never inferred from whether the
  queue is empty, so an exhausted queue ends the chain instead of carrying on through the backlog.
- **Visibility of system status.** A queued row of the Implementation list shows its place in the queue in place of
  "Add to queue"; the rail's control shows the queue read-only during a run; the editor marks an entry the loaded listing
  no longer holds, which the chain will skip; the chain's history records every skipped entry with its reason.
- **User control and freedom; flexibility and efficiency of use.** The queue is edited while a run goes on and never
  disturbs it. Each row's Move up, Move down and Remove buttons make reordering operable by keyboard, beside a drag
  handle for the pointer that previews the drop with a line, sends one move on release, and is cancelled by Escape.
- **Material Design 3, two deviations.** The editor's rows are laid out by hand after M3's list item, as `ItemList`'s
  are (issue #125): M3's padding, gap, one-line minimum height and body-large headline, the whole title wrapped. They
  assert what M3's list item asserts and nothing more. M3 has no reorderable list, so the drag is built by hand with
  pointer events: the handle (⠿) asserts only that the row can be dragged, and the drop line in `primary` only where it
  would go. The handle is out of the tab order, since the buttons cover the keyboard.

## The parts of an argument in a decision's analysis (issue #41, 3 Nov 2026)

- **Match between the system and the real world; recognition rather than recall.** An entry's elements show their parts
  by layout, as the developer judged on a rendered example twice: the comparative condition in italic; the chain of
  causes as one ordered list, the starting cause with a bullet and the intermediate steps and the effect on persons with
  a rightward arrow (➔) in one column; the threshold bold and inset, with no arrow; the reason the effect matters with a
  black diamond (◆); the extent's four statements as one group in the larger body size.
- **What the marks assert.** An arrow asserts a causal link in the chain the agent wrote, and nothing about its
  certainty. The diamond asserts that the statement says why the effect matters, and not that it follows by proof; the
  developer rejected ∴ because it may read as a proved conclusion. The italic, the bold and the size assert which part a
  statement is, and nothing more. A counterargument under any element keeps its own plain style, so no style claims it.
- **Accessibility (WCAG 2.1, 1.3.1).** No mark or style is the only means of conveying the relation: the chain and the
  extent are lists named for assistive technology, and each element's part is named to assistive technology alone, not
  shown on screen (the developer's decision Q1 of the refinement).

## The enlarged picture of a choice (issue #247, 4 Nov 2026)

- **Flexibility and efficiency of use; user control and freedom.** A choice's picture is its own control: hovering it,
  or a click, tap, Enter or Space on it, shows it at the largest size the window allows, and nothing done with the
  picture or its enlarged view chooses the option. The rest of the card chooses, and one outline around the card and
  its picture keeps the choice one card.
- **Material Design 3, one deviation.** The view is hand-built after M3 (surface container high, elevation level 3,
  extra-large shape, a visible focus ring) rather than m3-svelte's `Dialog`, because a view opened by hover must not be
  modal, trap focus or draw a scrim. It asserts the picture and its alt text, which names it, and nothing more.

## The phase bands' colors (issue #23, 6 Nov 2026)

- **Visibility of system status; consistency and standards.** Each kind of phase in the "Claude and Codex" panel has a
  band color of its own, an M3 role mixed in OKLab from `web/src/theme.css`, told apart from every other kind's, from the
  panel behind it and from Claude's and Codex's bubbles on it, in the light and the dark scheme (layout test L49). A
  band's color asserts the kind of phase its messages belong to, and nothing about the phase's progress or outcome.
- **Accessibility (WCAG 2.1, 1.4.1 and 1.4.3).** Color is not the only signal: the band's label names the phase and the
  time it began ("Begin Planning 1 · 06:33:39 PM"), and keeps a contrast of at least 4.5 on its band.
- **Material Design 3, one deviation.** M3's container roles are meant to sit behind content at full strength; six kinds
  of phase, two bubble colors and the panel left too few of them distinct in a tonal-spot scheme, so most bands are a
  role mixed with the panel's surface rather than a container role as it stands. The mix asserts nothing a container
  color does not. Under the vibrant scheme (issue #256, 14 Dec 2026) the mixes were checked again by L49: the questions
  band moved to 80 % of the surface, the work band to 52 % mixed with tertiary, and the update and execution bands'
  labels to the on-role each needs on its band.
- **The error color and the countdown (issue #256).** Layout test L52 guards, in both schemes, the contrast of the error
  color that marks halts and opposing arguments on the surface and its containers, of the error-container pair, of the
  on-error text of ConfirmEndDialog's confirming button on the error color, of the answer countdown's text, and of its indicator against its track and background, each at its WCAG threshold (4.5 for
  text, 3 for the indicator); no pair is held to a floor below it.
- **The running-commands note (issue #256).** The note under the implementer's message naming the commands still running
  changed from `on-surface-variant` to 90 % of the message's text color (`on-secondary-container`) mixed with 10 % of its surface color (`secondary-container`), because
  its contrast fell to 4.45 under the vibrant scheme; layout test L46 now measures it in both schemes (4.98 light, 5.22 dark).

## The settings menu (issue #290, 14 Dec 2026)

The top app bar's settings button opens the page's display and alert settings: the color scheme, light or dark, the
two alert switches of issue #16 and, during a run, Stop task. Two deviations from M3, each asserting nothing an M3 menu
does not:

- The popup uses M3's menu container (m3-svelte's `Menu`: the surface container, elevation 2, the menu shape) but the
  ARIA disclosure pattern, a button with `aria-expanded` controlling a group, not `role="menu"`. An ARIA menu admits
  only menu items, so the switches and the radio groups would lose their roles; as a disclosure each keeps its own role
  and keyboard behavior. It asserts only that the panel is open or closed.
- The 48 px standard icon button is written by hand, with its state layer, and its gear is an inline SVG of Material
  Symbols' `settings` glyph, since no icon package is a dependency. It asserts only that it opens the settings.

The schemes are offered as m3-svelte defines them (the developer's decision Q1), so the phase bands' distinctness
(L49) is measured under the default scheme alone; the error and countdown pairs (L52) hold their thresholds under all
ten schemes in light and dark.
