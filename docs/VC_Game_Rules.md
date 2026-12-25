# Tiến Lên Rules (Miền Nam / Southern variant)

Authoritative rules for the engine in `src/engine`. Variant-specific decisions (chop table, instant wins, opening card) live in `src/engine/rules.ts`, so another variant can be added later without touching the rest of the engine.

## 1. Deck & Dealing

- 52-card deck, no jokers. 4 seats, 13 cards each. Up to four humans play online, with bots in any open seats.
- Dealing is a seeded shuffle, so a seed fully reproduces a deal.

## 2. Card Hierarchy

- Rank, low to high: `3 4 5 6 7 8 9 10 J Q K A 2`.
- Suit, low to high: ♠ < ♣ < ♦ < ♥.
- A card's strength is `rank * 4 + suit`. Combinations of the same kind and size are compared by their highest card, so a pair of 5♥ 5♠ beats a pair of 5♦ 5♣ (the ♥ is the higher top card).

## 3. Combinations

| Kind | Definition |
| --- | --- |
| Single | One card |
| Pair | Two cards of the same rank |
| Triple | Three cards of the same rank |
| Run | 3+ cards of consecutive rank. No 2s and no wrap-around (J-Q-K-A-2 and Q-K-A-2-3 are invalid) |
| Four of a kind | Four cards of the same rank (a bomb) |
| Pair run | 3+ consecutive pairs, no 2s (a bomb) |

## 4. Chops (bombs against 2s and bombs)

Bomb order (weakest to strongest): 3-pair run < four of a kind < 4-pair run < 5-pair run, and so on.

- A single 2 can be chopped by any bomb.
- A pair of 2s needs four of a kind or a 4+ pair run.
- A triple of 2s needs a 4+ pair run.
- A bomb beats a weaker bomb. Bombs of the same kind and size compare by top card.
- A bomb can only be played on a 2 or another bomb, or led as an ordinary combination.
- Bombs are played in turn. There is no out-of-turn play.
- Chopping carries no scoring or payment.

### House rule: bombs beat anything

Settings → **Bombs beat → Anything** (`RuleOptions.bombsBeatAnything` defaults to `false` in `src/engine`, and is `true` by default for online rooms created from the UI). When on:

- A bomb can be played on any play, including 2s of any size.
- A bomb played on another bomb must end in a higher card (rank, then suit), whatever the kinds of the two bombs. So four 7s can be beaten by a run of pairs ending in 8♥, and a 3-pair run cannot beat four 7s unless it ends higher.
- A non-bomb still can never beat a bomb.

In online rooms, the host can change this setting between games, and it carries into later deals.

## 5. Game flow

- **First game:** the holder of 3♠ leads, and the opening play must contain the 3♠ (as a single, in a pair, triple, run, and so on).
- **Later games:** the previous winner leads and may open with anything.
- **Following:** play the same kind and size with a higher top card, or chop as described above.
- **Passing:** you cannot pass when leading. A player who passes is locked out until the table is cleared.
- **Clearing the table:** when every other player has passed, the last player to play wins the round, the table clears, and they lead.
- **Turn order:** seats 0 to 3, skipping players who have passed.
- **Online rooms:** the first game starts when the room is created; later games start automatically 25 seconds after the previous game ends, or sooner if the host starts one. Deals are always random: nobody can replay a deal or pick one with a deal code. See [ARCHITECTURE.md](./ARCHITECTURE.md#5-online-play-the-model) for timers, disconnects, and bots covering seats.
- **Deal code:** every deal has a short code (seed plus who leads) shown at the end of a game for reference. House rules are a separate setting and are not in the code.

## 6. Winning

- The first player to empty their hand wins and the game ends immediately. There is no ranking of the other seats.
- **Instant wins (tới trắng):** checked right after dealing, before any card is played. If several players qualify, the first in turn order starting from the leader wins.
  - Four 2s.
  - Dragon: one of every rank from 3 through A.
  - Six pairs: each rank contributes `floor(count / 2)` pairs, so four of a kind counts as two pairs.

## 7. Not implemented yet

Scoring and payments, chop-over-chop penalties, rankings beyond first place, other regional variants, daily challenge.
