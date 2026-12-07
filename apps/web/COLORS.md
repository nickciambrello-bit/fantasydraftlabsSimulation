# Color and navigation system

The look stays the same: deep ink background, the emerald-to-cyan brand, glassy
panels. What changed is that every color now has one job, with a name, and
pages use the name instead of a raw hue. Defined in `tailwind.config.ts`.

## The rules

1. **One hue, one meaning, everywhere.** Green on Draft means the same thing as
   green on Season. If two things look alike, they mean the same thing.
2. **Color is never the only signal.** About 1 in 12 men has red-green color
   blindness. Every good/bad color also has a sign, word or icon
   (`+3.2 pts`, `Sure win`, `- price`, `K`).
3. **All text passes WCAG AA** (at least 4.5 to 1 contrast against the
   background). Importance is shown with size, weight and position, not by
   fading text until it's hard to read.
4. **The brand gradient is for the one main action on a screen** (and the
   logo). It is not decoration.

## Roles

| Name | Hue | Means | Examples |
| --- | --- | --- | --- |
| `accent` | emerald | Act here / selected / yours / recommended | Buttons, links, the active tab, your team, the pick we recommend, "Best plan" panel |
| `good` | emerald | A better outcome | Positive points, win chance up, "Saved", boom odds, a good-price flag |
| `bad` | rose | A worse outcome, or something failed | Negative points, bust odds, error messages, delete |
| `warn` | amber | Check this | Injury status, "your Sleeper lineup doesn't match", caution notes, a bad-price flag |
| `info` | sky | A neutral fact or mode | Replay mode on Draft day, notes |
| `keeper` | violet | A keeper | `K` markers, kept players on the board, saved keepers |
| `fg` | white | Main text (about 16:1) | Names, numbers |
| `fg-muted` | white 72% | Secondary text (about 9.5:1) | Descriptions, table cells |
| `fg-subtle` | white 55% | Labels and footnotes (about 6:1, the lowest we go) | Column headers, captions |

`accent` and `good` share the brand green on purpose: green already reads as
"good" in the brand, and rule 2 keeps them apart (a good number always has a
sign or a word).

Before this pass, emerald meant five different things, errors were sometimes
red and sometimes rose, warnings were sometimes yellow and sometimes amber,
keepers were amber on Draft day but violet on Pick your slot, and about 135 bits of
text were faded below the readable contrast level (white at 25% to 45%).

## Navigation

- The top bar (Leagues, Rankings, Claude) shows on phones too.
- Inside a league there are at most two rows, both stuck to the top:
  the sections (Draft, Season, Playoffs), then every tool in that section.
  No third row. Any tool is one click away within its section, two from
  anywhere in the league.
  - Draft: Prep, Keepers, Draft plan, Pick your slot, Mock draft, Draft day.
    Saved plans open from Draft plan.
  - Season: Lineup, Waivers, Playoff plan, Trades, Compare.
  - Playoffs: the playoff tracker (unchanged).
- A team you pick on one Season tab stays picked on the others.
- League cards on the dashboard open straight to Draft, Season or Playoffs.
- Explanations behind small tags (tiers, boom/bust, price flags, "Past
  seasons") open on tap as well as hover, since phones can't hover.
- Every clickable thing shows an accent focus ring when you use the keyboard.

The tabs are defined in `lib/leagueNav.ts` and tested in `test/leagueNav.test.ts`.
